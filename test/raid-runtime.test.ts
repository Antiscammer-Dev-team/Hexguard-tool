import { describe, expect, it, vi } from 'vitest';
import { ChannelType, PermissionFlagsBits } from 'discord.js';

vi.mock('../src/raid-store.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/raid-store.js')>();
  return { ...actual, getRaidSettings: vi.fn(async () => ({ logChannelId: 'log' })) };
});
import {
  formatLockdownAlreadyActive,
  LockdownStaleError,
  buildLockdownPlan,
  formatLockdownActorOnly,
  formatLockdownApplyFailure,
  formatLockdownApplied,
  formatLockdownCancelled,
  formatLockdownPermissionDenied,
  formatLockdownPreviewStale,
  formatLockdownExpired,
  formatLockdownPreview,
  formatLockdownUndo,
  formatLockdownUndoFailure,
  formatLockdownWrongActor,
  lockdownButtonLabels,
} from '../src/raid-runtime.js';

const plan = {
  snapshots: [
    { channelId: '100', existed: false, allow: '0', deny: '0' },
    { channelId: '101', existed: true, allow: '1024', deny: '0' },
  ],
  skipped: [
    { channelId: '200', reason: 'already-blocked' as const },
    { channelId: '201', reason: 'missing-manage-roles' as const },
    { channelId: '201', reason: 'missing-manage-channels' as const },
    { channelId: '202', reason: 'unsupported-type' as const },
  ],
};

describe('manual lockdown preview wording', () => {
  it('summarizes blocked channels and grouped skip reasons in English and Spanish', () => {
    const en = formatLockdownPreview(plan, false);
    const es = formatLockdownPreview(plan, true);
    expect(en).toContain('Will block: 2 channel(s).');
    expect(en).toContain('Will skip: 3 channel(s).');
    expect(en).toContain('Already blocked (1): <#200>');
    expect(en).toContain('Missing Manage Roles (1): <#201>');
    expect(en).toContain('Missing Manage Channels (1): <#201>');
    expect(en).toContain('Unsupported channel type (1): <#202>');
    expect(en).toContain('Confirm within 60 seconds. Nothing has been changed yet.');
    expect(es).toContain('Se bloquearán: 2 canal(es).');
    expect(es).toContain('Se omitirán: 3 canal(es).');
    expect(es).toContain('Ya bloqueado (1): <#200>');
    expect(es).toContain('Falta Gestionar roles (1): <#201>');
    expect(es).toContain('Falta Gestionar canales (1): <#201>');
    expect(es).toContain('Tipo de canal no compatible (1): <#202>');
    expect(es).toContain('Confirma en un máximo de 60 segundos. Todavía no se ha cambiado nada.');
  });

  it('uses explicit expiry and cancellation messages in both locales', () => {
    expect(formatLockdownExpired(false)).toBe('Expired, nothing changed.');
    expect(formatLockdownExpired(true)).toBe('La vista previa ha caducado; no se ha cambiado nada.');
    expect(formatLockdownCancelled(false)).toBe('Lockdown cancelled. Nothing was changed.');
    expect(formatLockdownCancelled(true)).toBe('Bloqueo cancelado. No se ha cambiado nada.');
  });

  it('reports the final blocked and skipped totals and grouped reasons in both locales', () => {
    const en = formatLockdownApplied(2, plan.skipped, 30 * 60_000, null, false, false);
    const es = formatLockdownApplied(2, plan.skipped, 30 * 60_000, null, false, true);
    expect(en).toContain('Lockdown enabled for 30 minutes. Blocked: 2 channel(s).');
    expect(en).toContain('Skipped: 3 channel(s).');
    expect(en).toContain('Already blocked (1)');
    expect(en).toContain('Missing Manage Roles (1)');
    expect(en).toContain('Invites are paused until the lockdown ends.');
    expect(es).toContain('Lockdown activado durante 30 minutos. Bloqueados: 2 canal(es).');
    expect(es).toContain('Omitidos: 3 canal(es).');
    expect(es).toContain('Ya bloqueado (1)');
    expect(es).toContain('Falta Gestionar roles (1)');
    expect(es).toContain('Las invitaciones están pausadas hasta que termine el bloqueo.');
  });

  it('localizes every preview action and revalidation message in both languages', () => {
    expect(lockdownButtonLabels(false)).toEqual({ confirm: 'Confirm lockdown', cancel: 'Cancel', undo: 'Undo' });
    expect(lockdownButtonLabels(true)).toEqual({ confirm: 'Confirmar bloqueo', cancel: 'Cancelar', undo: 'Deshacer' });
    expect(formatLockdownAlreadyActive(false)).toBe('A lockdown is already active in this server.');
    expect(formatLockdownAlreadyActive(true)).toBe('Ya hay un lockdown activo en este servidor.');
    expect(formatLockdownActorOnly(false)).toContain('Only the moderator');
    expect(formatLockdownActorOnly(true)).toContain('Solo quien activó');
    expect(formatLockdownWrongActor(false)).toContain('belongs to another moderator');
    expect(formatLockdownWrongActor(true)).toContain('pertenece a otro moderador');
    expect(formatLockdownPermissionDenied(false)).toContain('Manage Server is required');
    expect(formatLockdownPermissionDenied(true)).toContain('Necesitas Gestionar servidor');
    expect(formatLockdownPreviewStale(false)).toContain('Channel permissions changed after the preview');
    expect(formatLockdownPreviewStale(true)).toContain('Los permisos de los canales han cambiado');
    expect(formatLockdownApplyFailure(new Error('failed'), false)).toContain('Could not apply the lockdown: failed');
    expect(formatLockdownApplyFailure(new Error('falló'), true)).toContain('No se pudo aplicar el bloqueo: falló');
    expect(formatLockdownUndoFailure(new Error('failed'), false)).toContain('Could not undo the lockdown: failed');
    expect(formatLockdownUndoFailure(new Error('falló'), true)).toContain('No se pudo deshacer el bloqueo: falló');
  });

  it('localizes the Undo result in both languages', () => {
    expect(formatLockdownUndo(true, false)).toContain('previous overwrites');
    expect(formatLockdownUndo(true, true)).toContain('se restauraron los overwrites');
    expect(formatLockdownUndo(false, false)).toBe('There is no active lockdown.');
    expect(formatLockdownUndo(false, true)).toBe('No hay ningún lockdown activo.');
  });
});


describe('lockdown stale-preview classification', () => {
  it('uses a dedicated error type instead of matching message text', () => {
    expect(new LockdownStaleError()).toBeInstanceOf(Error);
    expect(new LockdownStaleError().name).toBe('LockdownStaleError');
    expect(new LockdownStaleError('stale').message).toBe('stale');
  });
});


describe('buildLockdownPlan', () => {
  const makeChannel = (id: string, options: {
    type?: number;
    deny?: bigint;
    allowed?: boolean;
  } = {}) => ({
    id,
    type: options.type ?? ChannelType.GuildText,
    permissionOverwrites: {
      cache: {
        get: () => options.deny
          ? {
              allow: { bitfield: 0n },
              deny: {
                bitfield: options.deny,
                has: (permission: bigint) => (options.deny! & permission) !== 0n,
              },
            }
          : undefined,
      },
    },
    permissionsFor: () => ({
      has: (permission: bigint) => options.allowed !== false,
    }),
  });

  const guild = (channels: unknown[]) => ({
    id: 'guild',
    systemChannelId: 'system',
    roles: { everyone: { id: 'everyone' } },
    channels: { fetch: vi.fn(async () => new Map(channels.map((channel: any) => [channel.id, channel]))) },
  });

  it('keeps only the configured log channel open and does not skip channels hidden from @everyone', async () => {
    const log = makeChannel('log');
    const system = makeChannel('system');
    const hidden = makeChannel('hidden', { deny: PermissionFlagsBits.ViewChannel });
    const plan = await buildLockdownPlan(guild([log, system, hidden]) as never, {} as never);
    expect(plan.skipped).toEqual([{ channelId: 'log', reason: 'log-or-staff' }]);
    expect(plan.snapshots.map((snapshot) => snapshot.channelId)).toEqual(['system', 'hidden']);
  });

  it('reports already-blocked channels and skips unsupported channel types without inflating omissions', async () => {
    const blocked = makeChannel('blocked', { deny: PermissionFlagsBits.SendMessages });
    const category = makeChannel('category', { type: ChannelType.GuildCategory });
    const plan = await buildLockdownPlan(guild([blocked, category]) as never, {} as never);
    expect(plan.skipped).toEqual([{ channelId: 'blocked', reason: 'already-blocked' }]);
  });

  it('reports missing permissions in a stable reason when the bot cannot manage a channel', async () => {
    const denied = makeChannel('denied', { allowed: false });
    const plan = await buildLockdownPlan(guild([denied]) as never, {} as never);
    expect(plan.snapshots).toHaveLength(0);
    expect(plan.skipped).toEqual([
      { channelId: 'denied', reason: 'missing-view' },
      { channelId: 'denied', reason: 'missing-manage-channels' },
      { channelId: 'denied', reason: 'missing-manage-roles' },
      { channelId: 'denied', reason: 'missing-send-messages' },
    ]);
  });
});
