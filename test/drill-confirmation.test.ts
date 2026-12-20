import { describe, expect, it, vi } from 'vitest';
import { drillConfirmationButtons, handleDrillCommand, markDrillCompleted } from '../src/drill.js';

describe('/drill confirmation', () => {
  it('provides localized confirm and cancel controls scoped to the interaction', () => {
    const en = drillConfirmationButtons('guild-1', 'interaction-1', false).toJSON();
    const es = drillConfirmationButtons('guild-1', 'interaction-2', true).toJSON();

    expect(en.components.map((button) => button.label)).toEqual(['Confirm drill', 'Cancel']);
    expect(en.components.map((button) => button.custom_id)).toEqual([
      'drill-confirm:guild-1:interaction-1:confirm',
      'drill-confirm:guild-1:interaction-1:cancel',
    ]);
    expect(es.components.map((button) => button.label)).toEqual(['Confirmar simulacro', 'Cancelar']);
  });

  it('clears the pending guild lock when the confirmation reply fails', async () => {
    const collector = { on: vi.fn() };
    const message = { createMessageComponentCollector: vi.fn(() => collector) };
    const i = {
      commandName: 'drill',
      id: 'interaction-failure',
      guild: {
        id: 'guild-reply-failure',
        ownerId: 'owner-1',
        members: { me: { permissions: { has: () => true } } },
      },
      user: { id: 'owner-1' },
      locale: 'en-US',
      editReply: vi.fn().mockRejectedValueOnce(new Error('reply failed')).mockResolvedValueOnce(message),
    };

    await expect(handleDrillCommand(i as never)).rejects.toThrow('reply failed');
    await expect(handleDrillCommand(i as never)).resolves.toBe(true);
    expect(i.editReply).toHaveBeenCalledTimes(2);
    expect(message.createMessageComponentCollector).toHaveBeenCalledWith({ time: 60_000 });
  });

  it('restricts responses to the owner and handles cancel and timeout', async () => {
    const handlers: Record<string, (...args: any[]) => unknown> = {};
    const collector = {
      on: vi.fn((event: string, handler: (...args: any[]) => unknown) => {
        handlers[event] = handler;
      }),
      stop: vi.fn(),
    };
    const message = {
      createMessageComponentCollector: vi.fn(() => collector),
      edit: vi.fn(async () => undefined),
    };
    const i = {
      commandName: 'drill',
      id: 'interaction-cancel',
      guild: {
        id: 'guild-cancel-owner',
        ownerId: 'owner-1',
        members: { me: { permissions: { has: () => true } } },
      },
      user: { id: 'owner-1' },
      locale: 'en-US',
      editReply: vi.fn(async () => message),
    };

    await expect(handleDrillCommand(i as never)).resolves.toBe(true);
    const outsider = {
      user: { id: 'outsider' },
      customId: 'drill-confirm:guild-cancel-owner:interaction-cancel:cancel',
      reply: vi.fn(),
      update: vi.fn(),
    };
    await handlers.collect(outsider);
    expect(outsider.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'Only the server owner can confirm the drill.' }),
    );
    expect(outsider.update).not.toHaveBeenCalled();

    const cancel = {
      user: { id: 'owner-1' },
      customId: 'drill-confirm:guild-cancel-owner:interaction-cancel:cancel',
      update: vi.fn(),
    };
    await handlers.collect(cancel);
    expect(cancel.update).toHaveBeenCalledWith(
      expect.objectContaining({ content: '[DRILL] Drill cancelled. No channel was created or changed.' }),
    );
    expect(collector.stop).toHaveBeenCalledWith('cancelled');

    const timeoutHandlers: Record<string, (...args: any[]) => unknown> = {};
    const timeoutCollector = {
      on: vi.fn((event: string, handler: (...args: any[]) => unknown) => {
        timeoutHandlers[event] = handler;
      }),
      stop: vi.fn(),
    };
    const timeoutMessage = {
      createMessageComponentCollector: vi.fn(() => timeoutCollector),
      edit: vi.fn(async () => undefined),
    };
    const timeoutInteraction = {
      ...i,
      id: 'interaction-timeout',
      guild: {
        id: 'guild-timeout',
        ownerId: 'owner-1',
        members: { me: { permissions: { has: () => true } } },
      },
      editReply: vi.fn(async () => timeoutMessage),
    };
    await expect(handleDrillCommand(timeoutInteraction as never)).resolves.toBe(true);
    await timeoutHandlers.end([], 'time');
    await Promise.resolve();
    expect(timeoutMessage.edit).toHaveBeenCalledWith(
      expect.objectContaining({ content: '[DRILL] Confirmation expired. No channel was changed.' }),
    );
  });

  it('rechecks cooldown when the owner confirms a pending drill', async () => {
    const handlers: Record<string, (...args: any[]) => unknown> = {};
    const collector = {
      on: vi.fn((event: string, handler: (...args: any[]) => unknown) => {
        handlers[event] = handler;
      }),
      stop: vi.fn(),
    };
    const message = { createMessageComponentCollector: vi.fn(() => collector) };
    const guildId = 'guild-cooldown-recheck';
    const i = {
      commandName: 'drill',
      id: 'interaction-cooldown',
      guild: {
        id: guildId,
        ownerId: 'owner-1',
        members: { me: { permissions: { has: () => true } } },
      },
      user: { id: 'owner-1' },
      locale: 'en-US',
      editReply: vi.fn(async () => message),
    };

    await expect(handleDrillCommand(i as never)).resolves.toBe(true);
    markDrillCompleted(guildId, 'owner-1');
    const confirm = {
      user: { id: 'owner-1' },
      customId: 'drill-confirm:' + guildId + ':interaction-cooldown:confirm',
      update: vi.fn(),
      deferUpdate: vi.fn(),
    };
    await handlers.collect(confirm);
    expect(confirm.update).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'The drill cooldown is still active.' }),
    );
    expect(confirm.deferUpdate).not.toHaveBeenCalled();
    expect(collector.stop).toHaveBeenCalledWith('unavailable');
  });

  it('disables both controls after the confirmation expires', () => {
    const row = drillConfirmationButtons('guild-1', 'interaction-1', false, true).toJSON();
    expect(row.components.every((button) => button.disabled)).toBe(true);
  });
});
