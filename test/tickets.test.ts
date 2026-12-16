import { afterEach, describe, expect, it, vi } from 'vitest';
import { PermissionFlagsBits } from 'discord.js';
import {
  getTicketSetupPermissionErrorMessage,
  handleTicketFaqMenu,
  isTicketStaff,
  setupTicketPanels,
} from '../src/tickets-interactions.js';
import {
  getTicketSchemaErrorMessage,
  getTicketSetupErrorMessage,
  getTicketStatusErrorMessage,
  runTicketHandlerSafely,
} from '../src/ticket-safety.js';
import {
  buildTicketPanel,
  buildTicketFaqMenu,
  buildTicketFaqAnswer,
  buildTicketStaffControls,
  buildTicketSummary,
  buildPublicTicketDecisionEmbed,
  buildTicketDepartmentStatusEmbed,
  getTicketCooldownRemaining,
  hasManageServer,
  isMissingTicketsSchemaError,
  ticketDepartments,
  type TicketCase,
} from '../src/tickets.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const ticket: TicketCase = {
  id: 7,
  case_number: 'HG-00007',
  guild_id: 'guild-1',
  department_key: 'appeal',
  user_id: 'user-1',
  username: 'ExampleUser',
  subject: 'Review my ban',
  details: 'I would like the moderation action reviewed.',
  status: 'open',
  thread_id: 'thread-1',
  assigned_staff_id: null,
  decision_reason: null,
  closed_at: null,
};

describe('ticket setup permissions', () => {
  it('reports only the missing Manage Permissions permission in the affected channel', async () => {
    const editReply = vi.fn();
    const botMember = { id: 'bot-1' };
    const channel = {
      id: 'channel-1',
      name: 'appeals',
      type: 0,
      permissionsFor: () => ({
        has: (permission: bigint) => permission !== PermissionFlagsBits.ManageRoles,
      }),
    };
    const interaction = {
      guild: {
        id: 'guild-1',
        members: { me: botMember },
      },
      memberPermissions: { has: () => true },
      locale: 'en-US',
      options: {
        getChannel: (name: string) => (name === 'decisions_channel' ? null : channel),
      },
      editReply,
    } as never;

    await setupTicketPanels(interaction);

    expect(editReply).toHaveBeenCalledTimes(1);
    expect(editReply).toHaveBeenCalledWith(
      'The bot is missing permissions in #appeals: Manage Permissions.',
    );
    expect(editReply.mock.calls[0][0]).not.toContain('Manage Channels');
    expect(editReply.mock.calls[0][0]).not.toContain('Send Messages');
  });

  it.each([
    [50013, 'Missing Permissions'],
    [50001, 'Missing Access'],
  ])('maps Discord error %s to a localized channel-specific explanation', (code) => {
    const error = Object.assign(new Error('Discord API error'), {
      code,
      channelName: 'appeals',
    });
    const english = getTicketSetupPermissionErrorMessage(error, 'en-US');
    const spanish = getTicketSetupPermissionErrorMessage(error, 'es-ES');

    expect(english).toContain('#appeals');
    expect(english).toContain('Manage Permissions');
    expect(english).toContain('above the other roles');
    expect(spanish).toContain('#appeals');
    expect(spanish).toContain('Gestionar permisos');
    expect(spanish).toContain('por encima de los demás roles');
  });

  it('keeps unrelated setup errors on the generic fallback path', () => {
    expect(
      getTicketSetupPermissionErrorMessage(
        Object.assign(new Error('other'), { code: 500 }),
        'en-US',
      ),
    ).toBeNull();
  });
});

describe('security ticket panels', () => {
  it('defines all three departments in Spanish and English', () => {
    expect(ticketDepartments.map((department) => department.key)).toEqual([
      'appeal',
      'report',
      'support',
    ]);
    for (const department of ticketDepartments) {
      expect(department.title.en.length).toBeGreaterThan(0);
      expect(department.title.es.length).toBeGreaterThan(0);
      expect(department.requirements.en.length).toBeGreaterThan(0);
      expect(department.requirements.es.length).toBeGreaterThan(0);
    }
  });

  it('renders localized read-only panel copy and the open button', () => {
    const spanish = buildTicketPanel(ticketDepartments[0], true);
    const english = buildTicketPanel(ticketDepartments[0], false);
    expect(spanish.embeds[0].toJSON().title).toContain('Apelación de baneo');
    expect(english.embeds[0].toJSON().title).toContain('Ban appeal');
    expect(spanish.components[0].toJSON().components[0]).toMatchObject({
      custom_id: 'tickets:open:appeal',
      label: 'Abrir solicitud',
    });
    expect(english.components[0].toJSON().components[0]).toMatchObject({
      custom_id: 'tickets:open:appeal',
      label: 'Open a ticket',
    });
  });

  it('adds a localized FAQ select menu to new department panels without changing the open button', () => {
    const spanish = buildTicketPanel(ticketDepartments[0], true);
    const english = buildTicketPanel(ticketDepartments[0], false);
    expect(spanish.components).toHaveLength(2);
    expect(spanish.components[0].toJSON().components[0]).toMatchObject({
      custom_id: 'tickets:open:appeal',
      label: 'Abrir solicitud',
    });
    expect(spanish.components[1].toJSON().components[0]).toMatchObject({
      custom_id: 'tickets:faq:appeal',
      placeholder: 'Preguntas frecuentes',
    });
    expect(english.components[1].toJSON().components[0]).toMatchObject({
      custom_id: 'tickets:faq:appeal',
      placeholder: 'Frequently asked questions',
    });
    const appealOptions = buildTicketFaqMenu('appeal', true).toJSON().components[0].options;
    const reportOptions = buildTicketFaqMenu('report', true).toJSON().components[0].options;
    const supportOptions = buildTicketFaqMenu('support', true).toJSON().components[0].options;
    expect(appealOptions.map((option) => option.value)).toContain('appeal_cooldown');
    expect(reportOptions.map((option) => option.value)).not.toContain('appeal_cooldown');
    expect(supportOptions.map((option) => option.value)).not.toContain('appeal_cooldown');
    expect(reportOptions.map((option) => option.value)).toContain('after_submit');
    expect(supportOptions.map((option) => option.value)).toContain('after_submit');
  });

  it('reads the real appeal cooldown from tickets_settings when selected on the appeal panel', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://db.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-secret');
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify([{ cooldowns: { appeal: 90000 } }]), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const reply = vi.fn();
    const interaction = {
      guild: { id: 'guild-1' },
      customId: 'tickets:faq:appeal',
      values: ['appeal_cooldown'],
      locale: 'es-ES',
      reply,
    } as never;
    await handleTicketFaqMenu(interaction);
    expect(String(fetchMock.mock.calls[0][0])).toContain('tickets_settings?guild_id=eq.guild-1');
    expect(reply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining('1 día 1 hora'),
      }),
    );
  });

  it('answers the after-submit FAQ in Spanish and English without mentions', () => {
    const spanish = buildTicketFaqAnswer('report', 'after_submit', 0, true);
    const english = buildTicketFaqAnswer('support', 'after_submit', 0, false);
    expect(spanish).toContain('Después de enviar tu caso');
    expect(english).toContain('After you submit your case');
    expect(spanish).not.toContain('<@');
    expect(english).not.toContain('<@');
  });

  it('rejects appeal cooldown selections outside the appeal department', async () => {
    const reply = vi.fn();
    const interaction = {
      guild: { id: 'guild-1' },
      customId: 'tickets:faq:report',
      values: ['appeal_cooldown'],
      locale: 'en-US',
      reply,
    } as never;
    await handleTicketFaqMenu(interaction);
    expect(reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'This FAQ selection is invalid.' }),
    );
  });

  it('answers the report after-submit FAQ through the ephemeral menu handler', async () => {
    const reply = vi.fn();
    const interaction = {
      guild: { id: 'guild-1' },
      customId: 'tickets:faq:report',
      values: ['after_submit'],
      locale: 'en-US',
      reply,
    } as never;
    await handleTicketFaqMenu(interaction);
    expect(reply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining('After you submit your case'),
        flags: 64,
      }),
    );
  });

  it('answers FAQs in Spanish and English and uses the configured appeal cooldown', () => {
    const spanish = buildTicketFaqAnswer('appeal', 'appeal_cooldown', 90000, true);
    const english = buildTicketFaqAnswer('appeal', 'appeal_cooldown', 90000, false);
    expect(spanish).toContain('1 día 1 hora');
    expect(english).toContain('1 day 1 hour');
    expect(buildTicketFaqAnswer('appeal', 'appeal_cooldown', 0, true)).toContain(
      'No hay un tiempo de espera adicional configurado',
    );
    expect(buildTicketFaqAnswer('report', 'evidence', 0, false)).toContain('message links');
    expect(buildTicketFaqAnswer('support', 'compromised_account', 0, true)).toContain(
      'nunca compartas',
    );
    for (const answer of [spanish, english, buildTicketFaqAnswer('report', 'evidence', 0, true)]) {
      expect(answer).not.toContain('<@');
    }
  });

  it('keeps user identifiers out of embed fields and displays usernames', () => {
    const embed = buildTicketSummary(ticket, false).toJSON();
    const serialized = JSON.stringify(embed);
    expect(serialized).toContain('ExampleUser');
    expect(serialized).not.toContain('<@user-1>');
  });

  it('provides staff-only action identifiers with localized labels', () => {
    const spanish = buildTicketStaffControls(7, true)[0].toJSON().components;
    const english = buildTicketStaffControls(7, false)[0].toJSON().components;
    expect(spanish.map((component) => component.custom_id)).toEqual([
      'tickets:claim:7',
      'tickets:close:7',
      'tickets:approve:7',
      'tickets:deny:7',
    ]);
    expect(spanish.map((component) => component.label)).toEqual([
      'Reclamar',
      'Cerrar',
      'Aprobar',
      'Denegar',
    ]);
    expect(english.map((component) => component.label)).toEqual([
      'Claim',
      'Close',
      'Approve',
      'Deny',
    ]);
  });

  it('reflects a claimed case in its summary', () => {
    const embed = buildTicketSummary({ ...ticket, status: 'claimed' }, true).toJSON();
    expect(JSON.stringify(embed)).toContain('Reclamado');
  });
});

describe('ticket persistence', () => {
  it('uses the service role and stores setup in the tickets tables', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://db.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-secret');
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const { saveTicketSetup } = await import('../src/tickets.js');
    await saveTicketSetup(
      'guild-1',
      ['staff-1'],
      [
        { key: 'appeal', channelId: 'channel-1' },
        { key: 'report', channelId: 'channel-2' },
        { key: 'support', channelId: 'channel-3' },
      ],
      'decisions-1',
    );
    expect(fetchMock).toHaveBeenCalledTimes(4);
    const calls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(calls[0]).toContain('/rest/v1/tickets_settings?on_conflict=guild_id');
    expect(calls.slice(1).every((url) => url.includes('/rest/v1/tickets_departments?'))).toBe(true);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
      decisions_channel_id: 'decisions-1',
    });
    for (const [, init] of fetchMock.mock.calls) {
      expect((init as RequestInit).headers).toMatchObject({
        apikey: 'service-secret',
        Authorization: 'Bearer service-secret',
      });
    }
  });
});

describe('ticket safety guards', () => {
  it('requires Manage Server permission for setup', () => {
    expect(hasManageServer({ has: (permission) => permission === 32n })).toBe(true);
    expect(hasManageServer({ has: () => false })).toBe(false);
    expect(hasManageServer(null)).toBe(false);
  });

  it('calculates the remaining per-department cooldown from closure time', () => {
    const now = Date.parse('2026-12-16T12:00:00.000Z');
    const closedAt = '2026-12-16T11:30:00.000Z';
    expect(getTicketCooldownRemaining(closedAt, 3600, now)).toBe(1800);
    expect(getTicketCooldownRemaining(closedAt, 1800, now)).toBe(0);
    expect(getTicketCooldownRemaining(null, 3600, now)).toBe(0);
  });

  it('recognizes a missing tickets schema for a safe localized reply', () => {
    expect(
      isMissingTicketsSchemaError(
        new Error('Tickets database request failed (404): PGRST205 tickets_settings not found'),
      ),
    ).toBe(true);
    expect(isMissingTicketsSchemaError(new Error('Network timeout'))).toBe(false);
  });

  it('queries active cases before allowing another submission', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://db.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-secret');
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL) =>
        new Response(JSON.stringify([{ id: 12 }]), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { getActiveTicketCase } = await import('../src/tickets.js');
    const active = await getActiveTicketCase('guild-1', 'user-1', 'appeal');
    expect(active).toMatchObject({ id: 12 });
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      'status=in.(open,claimed)&select=id&limit=1',
    );
  });

  it('converts a missing Supabase ticket table into a handled module-disabled error', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://db.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-secret');
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL) =>
        new Response(
          JSON.stringify({ code: 'PGRST205', message: 'Could not find table tickets_settings' }),
          { status: 404 },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { getTicketSettings, TicketsNotEnabledError } = await import('../src/tickets.js');
    await expect(getTicketSettings('guild-1')).rejects.toBeInstanceOf(TicketsNotEnabledError);
  });
});

describe('ticket PR2 public decisions and department status', () => {
  it('builds localized green approval and red denial embeds with a rendered requester mention', () => {
    const approved = buildPublicTicketDecisionEmbed({
      caseNumber: 'HG-00007',
      requesterUsername: 'ExampleUser',
      requesterMention: '<@123456789012345678>',
      reason: 'Evidence reviewed',
      approved: true,
      nextAppealAt: '2026-12-17T12:00:00.000Z',
      appealApplicable: true,
      spanish: true,
    }).toJSON();
    const denied = buildPublicTicketDecisionEmbed({
      caseNumber: 'HG-00008',
      requesterUsername: 'ExampleUser',
      requesterMention: '<@123456789012345678>',
      reason: 'Insufficient evidence',
      approved: false,
      nextAppealAt: null,
      appealApplicable: true,
      spanish: false,
    }).toJSON();
    expect(approved.color).toBe(0x2ecc71);
    expect(approved.fields?.map((field) => field.name)).toContain('Puede volver a apelar');
    expect(approved.fields?.find((field) => field.name === 'Solicitante')?.value).toBe(
      'ExampleUser',
    );
    expect(approved.fields?.every((field) => !field.value.includes('<@'))).toBe(true);
    expect(approved.description).toContain('<@123456789012345678>');
    expect(denied.fields?.every((field) => !field.value.includes('<@'))).toBe(true);
    expect(denied.description).toContain('<@123456789012345678>');
    expect(denied.color).toBe(0xe74c3c);
    expect(JSON.stringify(denied)).toContain('Available');
  });

  it('builds OPEN and PAUSED department status embeds in both languages', () => {
    const open = buildTicketDepartmentStatusEmbed('appeal', 'open', true).toJSON();
    const paused = buildTicketDepartmentStatusEmbed('support', 'paused', false).toJSON();
    expect(open.description).toContain('ABIERTO');
    expect(paused.description).toContain('PAUSED');
    expect(open.color).toBe(0x2ecc71);
    expect(paused.color).toBe(0xe67e22);
  });

  it('stores a transcript with its case id and message count', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://db.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-secret');
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const { createTicketTranscript } = await import('../src/tickets.js');
    await createTicketTranscript(7, '[2026-12-16T12:00:00.000Z] Staff: closed', 1);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(String(fetchMock.mock.calls[0][0])).toContain('/rest/v1/tickets_transcripts');
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
      case_id: 7,
      message_count: 1,
      content: expect.stringContaining('Staff: closed'),
    });
  });

  it('persists transcripts with real newline characters, not literal backslash-n sequences', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://db.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-secret');
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const { persistThreadTranscript } = await import('../src/tickets-interactions.js');
    const message = {
      id: 'message-1',
      createdTimestamp: Date.parse('2026-12-16T12:00:00.000Z'),
      createdAt: new Date('2026-12-16T12:00:00.000Z'),
      author: { tag: 'Staff#0001' },
      content: 'First line',
      attachments: new Map(),
      embeds: [{ title: 'Decision', description: 'Second line' }],
    };
    const batch = {
      size: 1,
      values: () => [message],
      last: () => ({ id: 'message-1' }),
    };
    const thread = {
      messages: { fetch: vi.fn(async () => batch) },
    } as never;
    await persistThreadTranscript(thread, 7);
    const saved = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(saved.content).toContain('First line');
    expect(saved.content).toContain('\n');
    expect(saved.content).not.toContain('\\n');
  });

  it('blocks /tickets status without Manage Server in Spanish and English', async () => {
    const { updateTicketDepartmentStatusCommand } = await import('../src/tickets-interactions.js');
    for (const [locale, expected] of [
      ['es-ES', 'Necesitas el permiso Gestionar servidor'],
      ['en-US', 'You need the Manage Server permission'],
    ]) {
      const editReply = vi.fn();
      const interaction = {
        guild: { id: 'guild-1' },
        memberPermissions: { has: () => false },
        locale,
        editReply,
      } as never;
      await updateTicketDepartmentStatusCommand(interaction);
      expect(editReply).toHaveBeenCalledWith(expect.stringContaining(expected));
    }
  });

  it('persists department status and the status message id', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://db.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-secret');
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const { updateTicketDepartmentStatus } = await import('../src/tickets.js');
    await updateTicketDepartmentStatus('guild-1', 'appeal', 'paused', 'message-1');
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      'tickets_departments?guild_id=eq.guild-1&department_key=eq.appeal',
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
      status: 'paused',
      status_message_id: 'message-1',
    });
  });
});

describe('ticket staff authorization', () => {
  it('always treats the guild owner as ticket staff without fetching membership', async () => {
    const fetch = vi.fn();
    const guild = { ownerId: 'owner-1', members: { fetch } } as never;
    await expect(isTicketStaff(guild, 'owner-1', [])).resolves.toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('treats an Administrator as ticket staff without a configured staff role', async () => {
    const member = {
      permissions: {
        has: (permission: bigint) => permission === PermissionFlagsBits.Administrator,
      },
      roles: { cache: new Map() },
    };
    const guild = {
      ownerId: 'owner-1',
      members: { fetch: vi.fn().mockResolvedValue(member) },
    } as never;
    await expect(isTicketStaff(guild, 'admin-1', [])).resolves.toBe(true);
  });

  it('does not treat a regular member without a configured role as staff', async () => {
    const member = {
      permissions: { has: () => false },
      roles: { cache: new Map() },
    };
    const guild = {
      ownerId: 'owner-1',
      members: { fetch: vi.fn().mockResolvedValue(member) },
    } as never;
    await expect(isTicketStaff(guild, 'member-1', ['staff-role'])).resolves.toBe(false);
  });

  it('treats a failed member fetch as not staff', async () => {
    const guild = {
      ownerId: 'owner-1',
      members: { fetch: vi.fn().mockRejectedValue(new Error('Unknown Member')) },
    } as never;
    await expect(isTicketStaff(guild, 'missing-1', ['staff-role'])).resolves.toBe(false);
  });
});

describe('ticket interaction error boundary', () => {
  it('catches a throwing handler, replies ephemerally in Spanish and never rejects', async () => {
    const interaction = {
      locale: 'es-ES',
      deferred: false,
      replied: false,
      reply: vi.fn().mockResolvedValue(undefined),
      followUp: vi.fn().mockResolvedValue(undefined),
      editReply: vi.fn().mockResolvedValue(undefined),
    };
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(
      runTicketHandlerSafely(interaction, 'Ticket button failed', async () => {
        throw new Error('simulated handler failure');
      }),
    ).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledOnce();
    expect(interaction.reply).toHaveBeenCalledWith({
      content: 'No se pudo completar la acción de tickets. Inténtalo de nuevo más tarde.',
      flags: 64,
    });
    expect(interaction.followUp).not.toHaveBeenCalled();
  });

  it('maps setup permission error 50013 to the channel-specific permissions guidance', async () => {
    const interaction = {
      locale: 'es-ES',
      deferred: false,
      replied: false,
      reply: vi.fn().mockResolvedValue(undefined),
      followUp: vi.fn().mockResolvedValue(undefined),
      editReply: vi.fn().mockResolvedValue(undefined),
    };
    const error = Object.assign(new Error('Missing Permissions'), {
      code: 50013,
      channelName: 'appeals',
    });
    await runTicketHandlerSafely(
      interaction,
      'Ticket setup failed',
      async () => {
        throw error;
      },
      getTicketSetupErrorMessage,
    );
    expect(interaction.reply).toHaveBeenCalledWith({
      content: expect.stringContaining('#appeals'),
      flags: 64,
    });
    expect(interaction.reply.mock.calls[0][0].content).toContain('Gestionar permisos');
  });

  it('maps missing ticket schema to the setup migration path', async () => {
    const interaction = {
      locale: 'en-US',
      deferred: false,
      replied: false,
      reply: vi.fn().mockResolvedValue(undefined),
      followUp: vi.fn().mockResolvedValue(undefined),
      editReply: vi.fn().mockResolvedValue(undefined),
    };
    await runTicketHandlerSafely(
      interaction,
      'Ticket setup failed',
      async () => {
        throw new Error('PGRST205: Could not find the table tickets_settings');
      },
      getTicketSetupErrorMessage,
    );
    expect(interaction.reply.mock.calls[0][0].content).toContain('supabase/tickets.sql');
    expect(
      getTicketStatusErrorMessage(
        new Error('PGRST205: Could not find the table tickets_departments'),
        'en-US',
      ),
    ).toContain('supabase/tickets-pr2.sql');
    expect(getTicketSchemaErrorMessage(new Error('Network timeout'), 'en-US')).toBeNull();
  });

  it('uses an ephemeral follow-up when the interaction was already replied', async () => {
    const interaction = {
      locale: 'en-US',
      deferred: true,
      replied: true,
      reply: vi.fn().mockResolvedValue(undefined),
      followUp: vi.fn().mockResolvedValue(undefined),
      editReply: vi.fn().mockResolvedValue(undefined),
    };
    await runTicketHandlerSafely(interaction, 'Ticket button failed', async () => {
      throw new Error('simulated handler failure');
    });
    expect(interaction.reply).not.toHaveBeenCalled();
    expect(interaction.editReply).not.toHaveBeenCalled();
    expect(interaction.followUp).toHaveBeenCalledWith({
      content: 'The ticket action could not be completed. Please try again later.',
      flags: 64,
    });
  });

  it('edits the deferred ephemeral response after a handler failure', async () => {
    const interaction = {
      locale: 'en-US',
      deferred: true,
      replied: false,
      reply: vi.fn().mockResolvedValue(undefined),
      followUp: vi.fn().mockResolvedValue(undefined),
      editReply: vi.fn().mockResolvedValue(undefined),
    };
    const error = new Error('simulated modal failure');
    const mapError = vi.fn((_caught: unknown, locale: string) =>
      locale === 'en-US' ? 'Mapped deferred error.' : null,
    );
    await expect(
      runTicketHandlerSafely(
        interaction,
        'Ticket modal failed',
        async () => {
          throw error;
        },
        mapError,
      ),
    ).resolves.toBeUndefined();
    expect(mapError).toHaveBeenCalledWith(error, 'en-US');
    expect(interaction.reply).not.toHaveBeenCalled();
    expect(interaction.editReply).toHaveBeenCalledWith('Mapped deferred error.');
    expect(interaction.followUp).not.toHaveBeenCalled();
  });
});
