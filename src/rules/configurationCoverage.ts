import { INVITE_LINKS } from '../invites.js';
import type { Rule, Finding, AuditCategory, GuildSnapshot } from '../types.js';
import { isBroadHumanRole } from './util.js';
import checkCatalog from '../data/check-catalog.json' with { type: 'json' };
const ok = (rule: string, title: string, category: AuditCategory): Finding => ({
  rule,
  severity: 'ok',
  title,
  detail: 'No se detecta una configuración problemática.',
  category,
});
const MODERATION_PERMISSIONS: Record<string, { es: string; en: string }> = {
  Administrator: { es: 'Administrador', en: 'Administrator' },
  ManageGuild: { es: 'Gestionar servidor', en: 'Manage Server' },
  ManageRoles: { es: 'Gestionar roles', en: 'Manage Roles' },
  ManageChannels: { es: 'Gestionar canales', en: 'Manage Channels' },
  BanMembers: { es: 'Banear miembros', en: 'Ban Members' },
  KickMembers: { es: 'Expulsar miembros', en: 'Kick Members' },
  ModerateMembers: { es: 'Moderar miembros', en: 'Moderate Members' },
  ManageMessages: { es: 'Gestionar mensajes', en: 'Manage Messages' },
  ManageWebhooks: { es: 'Gestionar webhooks', en: 'Manage Webhooks' },
  ManageThreads: { es: 'Gestionar hilos', en: 'Manage Threads' },
  ManageNicknames: { es: 'Gestionar apodos', en: 'Manage Nicknames' },
  MuteMembers: { es: 'Silenciar miembros', en: 'Mute Members' },
  DeafenMembers: { es: 'Ensordecer miembros', en: 'Deafen Members' },
  MoveMembers: { es: 'Mover miembros', en: 'Move Members' },
};
const bilingual = (spanish: string, english: string) => spanish + ' / ' + english;
const permissionChecks = checkCatalog.filter((check) => check.id.startsWith('role-permission-'));
const permissions = permissionChecks.map((check) => check.id.slice('role-permission-'.length));
const labels: Record<string, string> = Object.fromEntries(
  permissionChecks.map((check) => [
    check.id.slice('role-permission-'.length),
    check.en.replace(/ permission on a role$/, ''),
  ]),
);
type WebhookSnap = NonNullable<GuildSnapshot['webhooks']>[number];
const RECENT_WEBHOOK_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * Owner-made and Hexguard-made webhooks are trusted regardless of destination channel.
 * Verified bots retain the stricter rule: @everyone must not be able to post there.
 */
export function isTrustedWebhook(g: GuildSnapshot, w: WebhookSnap) {
  const ownApplication = !!w.applicationId && w.applicationId === g.auditBotId;
  const ownerMade =
    !!w.creatorId && w.creatorId === g.ownerId && (!w.applicationId || ownApplication);
  const hexguardMade =
    (!!w.creatorId && !!g.auditBotId && w.creatorId === g.auditBotId) || ownApplication;
  if (ownerMade || hexguardMade) return true;
  return (
    w.creatorIsBot === true &&
    w.creatorVerifiedBot === true &&
    w.creatorCanManageWebhooks === true &&
    w.everyoneCanSend === false
  );
}
function classifyWebhooks(g: GuildSnapshot, now = Date.now()): Finding[] {
  const list = g.webhooks ?? [];
  const describe = (w: WebhookSnap, trusted: boolean) => {
    const ownApplication = !!w.applicationId && w.applicationId === g.auditBotId;
    const ownerMade =
      !!w.creatorId && w.creatorId === g.ownerId && (!w.applicationId || ownApplication);
    const reasons: NonNullable<Finding['itemReasons']>[number]['reasons'] = [];
    if (!w.creatorId || (w.creatorId === g.ownerId && !!w.applicationId && !ownApplication))
      reasons.push('unknown-creator');
    else if (w.creatorIsBot === false && w.creatorId !== g.ownerId) reasons.push('member-made');
    else if (!ownerMade && w.creatorIsBot === undefined) reasons.push('unknown-creator');
    else if (w.creatorIsBot === true && w.creatorVerifiedBot !== true)
      reasons.push('unverified-bot');
    else if (
      w.creatorIsBot === true &&
      w.creatorVerifiedBot === true &&
      w.creatorCanManageWebhooks !== true
    )
      reasons.push('bot-lacks-manage-webhooks');
    if (w.everyoneCanSend === true) reasons.push('everyone-can-post');
    if (w.everyoneCanSend === undefined) reasons.push('channel-unknown');
    return {
      name: w.name,
      channelName: w.channelName,
      trusted,
      ownerMade,
      creatorName: w.creatorName,
      reasons,
    };
  };
  const untrusted = list.filter((w) => !isTrustedWebhook(g, w));
  const trusted = list.filter((w) => isTrustedWebhook(g, w));
  const itemReasons = [
    ...untrusted.map((w) => describe(w, false)),
    ...trusted.map((w) => describe(w, true)),
  ];
  const ownerPublic = itemReasons.some(
    (item) => item.ownerMade && item.reasons.includes('everyone-can-post'),
  );
  const publicNote =
    'Owner webhook in a public channel: anyone with Manage Webhooks can read its URL.';
  const detailBase =
    'Webhook items show the reason in parentheses: member-made, unknown creator, unverified bot, ' +
    'missing Manage Webhooks, public posting, or unknown channel.';
  const detail = ownerPublic ? detailBase + '\n' + publicNote : detailBase;
  const base = {
    rule: 'webhooks',
    category: 'webhooks' as const,
    itemReasons,
    items: itemReasons.map(
      (item) => (item.trusted ? '✓ ' : '⚠ ') + item.name + ' → #' + (item.channelName ?? '?'),
    ),
  };
  const findings: Finding[] = [];
  if (!untrusted.length)
    findings.push({
      ...base,
      severity: 'info',
      title: `${list.length} webhook(s) de confianza`,
      detail: ownerPublic
        ? detail
        : 'Los webhooks del propietario y Hexguard son de confianza; los bots verificados requieren un canal donde @everyone no pueda publicar.',
    });
  const recentByMember = untrusted.some(
    (w) =>
      !!w.creatorId &&
      w.creatorId !== g.ownerId &&
      w.creatorIsBot === false &&
      w.createdAt !== undefined &&
      now - w.createdAt < RECENT_WEBHOOK_MS,
  );
  if (untrusted.length)
    findings.push({
      ...base,
      severity: untrusted.length >= 10 || recentByMember ? 'critical' : 'warning',
      weight: Math.min(4, untrusted.length),
      title: `${untrusted.length} webhook(s) sin verificar`,
      detail,
      fixHint: 'Elimina los webhooks desconocidos o que ya no se utilicen.',
    });
  if (ownerPublic)
    findings.push({
      rule: 'webhook-public-owner-note',
      severity: 'info',
      category: 'webhooks',
      title: 'Owner webhook in a public channel',
      detail: publicNote,
    });
  return findings;
}
export const configurationCoverage: Rule = {
  id: 'configuration-coverage',
  name: 'Cobertura de configuración',
  run(g) {
    const out: Finding[] = [];
    const humanCount = g.members.filter((m) => !m.bot).length;
    for (const role of g.roles) {
      const isEveryone = role.id === g.id;
      // @everyone + Manage Webhooks is reported once, as a critical toxic combination.
      const active = permissions.filter(
        (permission) =>
          role.permissions.includes(permission) && !(isEveryone && permission === 'ManageWebhooks'),
      );
      if (!active.length) continue;
      // Bot/integration roles are judged by the bot checks, not as human roles.
      const integration = !isEveryone && role.managed;
      const broad = isEveryone || (!integration && isBroadHumanRole(role.memberCount, humanCount));
      const isEmpty = !isEveryone && role.memberCount === 0;
      const severe =
        isEveryone || active.includes('Administrator') || active.includes('ManageGuild');
      const severity = integration || isEmpty || !broad ? 'info' : severe ? 'critical' : 'warning';
      const names = active.map((permission) => labels[permission] ?? permission);
      const weight = isEveryone
        ? 4
        : integration || isEmpty || !broad
          ? 0
          : Math.min(4, Math.max(1, Math.ceil(Math.log2(role.memberCount + 1))));
      out.push({
        rule: 'role-permissions',
        severity,
        category: 'roles',
        weight,
        title: 'El rol ' + role.name + ' tiene permisos sensibles',
        detail:
          'Permisos: ' +
          names.join(', ') +
          '. Miembros asignados: ' +
          role.memberCount +
          '. ' +
          (integration
            ? 'Rol gestionado de una integración: se revisa en las comprobaciones de bots, no como rol humano.'
            : broad
              ? 'Este rol tiene un alcance amplio o está gestionado automáticamente.'
              : 'El alcance actual es reducido; se muestra como información, no como riesgo crítico.'),
        fixHint: 'Comprueba que cada permiso sea necesario para el alcance real del rol.',
        roleId: role.id,
      });
    }
    const push = (f: Finding) => out.push(f);
    out.push(
      ...(g.webhookCount === undefined
        ? [
            {
              rule: 'webhooks',
              severity: 'info' as const,
              category: 'webhooks' as const,
              title: 'No comprobado: webhooks',
              detail:
                'Necesita Gestionar webhooks. [Invita a Revisión completa](' +
                INVITE_LINKS.fullReview +
                ') para enumerarlos.',
            },
          ]
        : g.webhookCount && g.webhooks?.length
          ? classifyWebhooks(g)
          : g.webhookCount
            ? [
                {
                  rule: 'webhooks',
                  severity: g.webhookCount >= 10 ? ('critical' as const) : ('warning' as const),
                  category: 'webhooks' as const,
                  title: `${g.webhookCount} webhook(s) configurados`,
                  detail:
                    'Revisa sus destinos, creadores y usos. Un webhook desconocido puede publicar contenido en nombre de una integración.',
                  fixHint: 'Elimina webhooks desconocidos o que ya no se utilicen.',
                  items: [],
                },
              ]
            : [ok('webhooks', 'No hay webhooks configurados', 'webhooks')]),
    );
    // Bot roles are integrations: 2FA protects humans, so they are not listed here.
    const moderationRoles = g.roles
      .filter((role) => !role.managed)
      .map((role) => ({
        role,
        permissions: role.permissions.filter((permission) =>
          Object.prototype.hasOwnProperty.call(MODERATION_PERMISSIONS, permission),
        ),
      }))
      .filter((entry) => entry.permissions.length > 0);
    const moderationRoleSummary = moderationRoles.length
      ? moderationRoles
          .slice(0, 12)
          .map(
            ({ role, permissions }) =>
              role.name +
              ' (' +
              permissions
                .map(
                  (permission) =>
                    MODERATION_PERMISSIONS[permission].es +
                    ' / ' +
                    MODERATION_PERMISSIONS[permission].en,
                )
                .join(', ') +
              ')',
          )
          .join('; ')
      : bilingual(
          'No se detectan roles con permisos de moderación.',
          'No roles with moderation permissions were found.',
        );
    push(
      g.mfaLevel === undefined
        ? {
            rule: 'moderator-2fa',
            severity: 'warning',
            category: 'settings',
            title: 'No se pudo comprobar el requisito de 2FA',
            detail: bilingual(
              'Nivel de autenticación no disponible. Roles con permisos sensibles: ' +
                moderationRoleSummary +
                '.',
              'Authentication level unavailable. Roles with sensitive permissions: ' +
                moderationRoleSummary +
                '.',
            ),
          }
        : g.mfaLevel === 0
          ? {
              rule: 'moderator-2fa',
              severity: 'warning',
              category: 'settings',
              title: '2FA no es obligatorio para moderación',
              detail: bilingual(
                'El servidor no exige autenticación en dos factores para acciones administrativas. ' +
                  'Roles que deberían estar protegidos: ' +
                  moderationRoleSummary +
                  '.',
                'The server does not require two-factor authentication for administrative actions. ' +
                  'Roles that should be protected: ' +
                  moderationRoleSummary +
                  '.',
              ),
              fixHint: bilingual(
                'Activa el requisito de 2FA para moderación en Seguridad.',
                'Enable the 2FA requirement for moderation in Server Security.',
              ),
            }
          : ok('moderator-2fa', '2FA exigido para moderación', 'settings'),
    );
    push(
      g.explicitContentFilter === undefined
        ? {
            rule: 'explicit-filter',
            severity: 'warning',
            category: 'settings',
            title: 'Filtro explícito no disponible',
            detail: 'No se pudo leer el ajuste.',
          }
        : g.explicitContentFilter < 2
          ? {
              rule: 'explicit-filter',
              severity: 'warning',
              category: 'settings',
              title: 'Filtro de contenido explícito por debajo del máximo',
              detail: 'Valora el nivel adecuado para la comunidad.',
              fixHint: 'Revisa Ajustes del servidor > Seguridad > Filtro de contenido explícito.',
            }
          : ok('explicit-filter', 'Filtro de contenido explícito en nivel máximo', 'settings'),
    );
    push(
      g.defaultMessageNotifications === 0
        ? {
            rule: 'default-notifications',
            severity: 'info',
            category: 'settings',
            title: 'Recomendación: limitar notificaciones predeterminadas',
            detail:
              'La configuración de notificaciones es una preferencia de experiencia, no un riesgo de seguridad.',
          }
        : ok('default-notifications', 'Notificaciones predeterminadas limitadas', 'settings'),
    );
    push(
      g.automodRules === undefined
        ? {
            rule: 'automod',
            severity: 'info',
            category: 'settings',
            title: 'No comprobado: AutoMod',
            detail:
              'Necesita Gestionar servidor. [Invita a Revisión completa](' +
              INVITE_LINKS.fullReview +
              ') para consultar AutoMod.',
          }
        : g.automodRules === 0
          ? {
              rule: 'automod',
              severity: 'warning',
              category: 'settings',
              title: 'AutoMod no tiene reglas configuradas',
              detail: 'No se detectan reglas automáticas contra spam o menciones masivas.',
              fixHint: 'Configura reglas de AutoMod adaptadas a la comunidad.',
            }
          : ok('automod', `AutoMod tiene ${g.automodRules} regla(s)`, 'settings'),
    );
    push(
      g.vanityURLCode
        ? ok('vanity-invite', 'Invitación personalizada configurada', 'settings')
        : {
            rule: 'vanity-invite',
            severity: 'info',
            category: 'settings',
            title: 'Recomendación: invitación personalizada',
            detail: 'No disponer de una vanity URL no constituye un riesgo de seguridad.',
          },
    );
    push(
      g.auditBotCanManageServer === false || g.inviteCount === undefined
        ? {
            rule: 'invite-hygiene',
            severity: 'info',
            category: 'settings',
            title: 'No comprobado: invitaciones',
            detail:
              'Necesita Gestionar servidor o Ver registro de auditoría. [Invita a Revisión completa](' +
              INVITE_LINKS.fullReview +
              ') para consultar las invitaciones.',
          }
        : g.permanentInviteCount
          ? (() => {
              // Owner-made, listing-bot (DISBOARD, Top.gg…) and approved invites are the official links.
              const list = g.permanentInvites ?? [];
              const official = (i: (typeof list)[number]) =>
                i.approved === true || i.inviterId === g.ownerId || i.inviterIsBot === true;
              const describe = (i: (typeof list)[number]) =>
                i.code +
                ' → #' +
                (i.channelName ?? '?') +
                (i.inviterName ? ' (' + i.inviterName + ')' : '');
              const unofficial = list.length ? list.filter((i) => !official(i)) : null;
              if (unofficial && unofficial.length === 0)
                return {
                  rule: 'invite-hygiene',
                  severity: 'info' as const,
                  category: 'settings' as const,
                  title: `${list.length} invitación(es) oficiales permanentes`,
                  detail:
                    'Creadas por el propietario o por un bot de listados, o aprobadas en el panel; se consideran enlaces oficiales.',
                  items: list.slice(0, 15).map(describe),
                };
              const count = unofficial ? unofficial.length : g.permanentInviteCount;
              return {
                rule: 'invite-hygiene',
                severity: 'warning' as const,
                category: 'settings' as const,
                title: `${count} invitación(es) sin caducidad o límite`,
                detail: 'Las invitaciones permanentes pueden seguir circulando.',
                fixHint:
                  'Revoca invitaciones antiguas y limita duración y usos, o aprueba en el panel las que quieras conservar.',
                ...(unofficial ? { items: unofficial.slice(0, 15).map(describe) } : {}),
              };
            })()
          : ok('invite-hygiene', 'No se detectan invitaciones permanentes', 'settings'),
    );
    const topHuman = Math.max(
      0,
      ...g.roles.filter((r) => !r.managed && r.id !== g.id).map((r) => r.position),
    );
    // Hexguard itself is meant to sit at the top (it must outrank roles to stop a nuke).
    const above = g.roles.filter(
      (r) => r.managed && r.botId && r.botId !== g.auditBotId && r.position > topHuman,
    );
    push(
      above.length
        ? {
            rule: 'role-hierarchy-gaps',
            severity: 'critical',
            category: 'roles',
            title: `${above.length} rol(es) de integración por encima del staff`,
            detail: above.map((r) => r.name).join(', '),
            fixHint:
              'Revisa la jerarquía y coloca los roles de bots debajo del staff cuando sea posible.',
          }
        : ok('role-hierarchy-gaps', 'No se detectan roles de bots por encima del staff', 'roles'),
    );
    push(
      g.integrationNames === undefined
        ? {
            rule: 'integrations',
            severity: 'info',
            category: 'bots',
            title: 'No comprobado: integraciones',
            detail:
              'Necesita Ver registro de auditoría o Gestionar servidor. [Invita a Revisión completa](' +
              INVITE_LINKS.fullReview +
              ') para consultar integraciones.',
          }
        : g.integrationNames.length
          ? {
              rule: 'integrations',
              severity: 'info',
              category: 'bots',
              title: `Recomendación: revisar ${g.integrationNames.length} integración(es)`,
              detail:
                g.integrationNames.slice(0, 15).join(', ') +
                '. La presencia de integraciones no es un riesgo por sí sola.',
            }
          : ok('integrations', 'No se detectan integraciones externas', 'bots'),
    );
    const staff = /\b(staff|admin|mod|mods|moderation|mod-logs|audit-log)\b/i;
    const excluded = /\b(changelog|blog|catalog|dialog)\b/i;
    const everyone = g.roles.find((r) => r.id === g.id);
    const exposed = g.channels
      .filter(
        (channel) =>
          staff.test(channel.name + ' ' + (channel.parentName ?? '')) &&
          !excluded.test(channel.name + ' ' + (channel.parentName ?? '')),
      )
      .filter((channel) => {
        const overwrite = channel.overwrites.find((o) => o.targetId === g.id);
        if (overwrite?.deny.includes('ViewChannel') || overwrite?.deny.includes('SendMessages'))
          return false;
        const visible =
          // An overwrite that does not mention the permission inherits it from the @everyone role.
          overwrite?.allow.includes('ViewChannel') ||
          (everyone?.permissions.includes('ViewChannel') ?? true);
        const writable =
          overwrite?.allow.includes('SendMessages') ||
          (everyone?.permissions.includes('SendMessages') ?? false);
        return visible && writable;
      });
    if (exposed.length) {
      for (const channel of exposed)
        push({
          rule: 'staff-overwrites',
          severity: 'critical',
          category: 'channels',
          channelId: channel.id,
          title: 'Canal interno expuesto: #' + channel.name,
          detail: '@everyone puede ver y enviar mensajes en este canal.',
          fixHint:
            'Revisa los overwrites y concede ViewChannel y SendMessages solo a roles autorizados.',
        });
    } else
      push(
        ok(
          'staff-overwrites',
          'No se detectan canales de staff expuestos por overwrites',
          'channels',
        ),
      );
    push(
      g.communityEnabled
        ? ok('community-settings', 'Funciones de Comunidad activadas', 'settings')
        : {
            rule: 'community-settings',
            severity: 'info',
            category: 'settings',
            title: 'Recomendación: valorar funciones de Comunidad',
            detail: 'La Comunidad es opcional y no activarla no constituye un riesgo de seguridad.',
          },
    );
    push(
      g.rulesChannelId
        ? ok('rules-channel', 'Canal de reglas configurado', 'settings')
        : {
            rule: 'rules-channel',
            severity: 'info',
            category: 'settings',
            title: 'Recomendación: configurar canal de reglas',
            detail:
              'Un canal de reglas ayuda a orientar a los miembros; su ausencia no es un riesgo técnico.',
          },
    );
    push(
      g.publicUpdatesChannelId
        ? ok('updates-channel', 'Canal de actualizaciones configurado', 'settings')
        : {
            rule: 'updates-channel',
            severity: 'info',
            category: 'settings',
            title: 'Recomendación: configurar canal de novedades',
            detail: 'El canal de novedades es opcional; su ausencia no es un riesgo de seguridad.',
          },
    );
    push(
      g.systemChannelId
        ? ok('system-channel', 'Canal del sistema configurado', 'settings')
        : {
            rule: 'system-channel',
            severity: 'info',
            category: 'settings',
            title: 'Recomendación: configurar canal del sistema',
            detail: 'El canal del sistema es opcional; su ausencia no es un riesgo de seguridad.',
          },
    );
    push(
      g.afkTimeout !== undefined && g.afkTimeout >= 900
        ? ok('afk-timeout', 'Tiempo AFK razonable', 'settings')
        : {
            rule: 'afk-timeout',
            severity: 'info',
            category: 'settings',
            title: 'Recomendación: revisar tiempo AFK',
            detail: 'El tiempo AFK es una preferencia operativa, no un riesgo de seguridad.',
          },
    );
    const bots = g.members.filter((m) => m.bot && m.id !== g.auditBotId);
    const inventory = bots.map((b) => {
      const roles = b.roleIds.map((id) => g.roles.find((r) => r.id === id)).filter(Boolean);
      const perms = [...new Set(roles.flatMap((r) => r!.permissions))];
      return `${b.name}: ${perms.join(', ') || 'sin permisos de rol'}`;
    });
    push({
      rule: 'bot-inventory',
      severity: 'ok',
      category: 'bots',
      title: `${bots.length} bots instalados e inventariados`,
      detail: inventory.slice(0, 20).join('\n') || 'No hay bots adicionales.',
    });
    return out;
  },
};
