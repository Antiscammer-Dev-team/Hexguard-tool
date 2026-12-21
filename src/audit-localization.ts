import type { Finding } from './types.js';

type AuditLocale = 'es' | 'en';

const permissionLabels: Record<string, string> = {
  Administrator: 'Administrador',
  'Manage Server': 'Gestionar servidor',
  'Manage Roles': 'Gestionar roles',
  'Manage Channels': 'Gestionar canales',
  'Ban Members': 'Banear miembros',
  'Kick Members': 'Expulsar miembros',
  'Moderate Members': 'Moderar miembros',
  'Manage Messages': 'Gestionar mensajes',
  'Manage Webhooks': 'Gestionar webhooks',
  'Manage Threads': 'Gestionar hilos',
  'Manage Nicknames': 'Gestionar apodos',
  'Mute Members': 'Silenciar miembros',
  'Deafen Members': 'Ensordecer miembros',
  'Move Members': 'Mover miembros',
  ManageGuild: 'Gestionar servidor',
  ManageRoles: 'Gestionar roles',
  ManageChannels: 'Gestionar canales',
  BanMembers: 'Banear miembros',
  KickMembers: 'Expulsar miembros',
  ModerateMembers: 'Moderar miembros',
  ManageMessages: 'Gestionar mensajes',
  ManageWebhooks: 'Gestionar webhooks',
  ManageThreads: 'Gestionar hilos',
  ManageNicknames: 'Gestionar apodos',
  MuteMembers: 'Silenciar miembros',
  DeafenMembers: 'Ensordecer miembros',
  MoveMembers: 'Mover miembros',
};

const permissionNames: Record<string, string> = {
  Administrador: 'Administrator',
  'Gestionar servidor': 'Manage Server',
  'Gestionar roles': 'Manage Roles',
  'Gestionar canales': 'Manage Channels',
  'Banear miembros': 'Ban Members',
  'Expulsar miembros': 'Kick Members',
  'Moderar miembros': 'Moderate Members',
  'Gestionar mensajes': 'Manage Messages',
  'Gestionar webhooks': 'Manage Webhooks',
  'Gestionar hilos': 'Manage Threads',
  'Gestionar apodos': 'Manage Nicknames',
  'Silenciar miembros': 'Mute Members',
  'Ensordecer miembros': 'Deafen Members',
  'Mover miembros': 'Move Members',
};

const categoryNames: Record<string, { es: string; en: string }> = {
  roles: { es: 'Roles', en: 'Roles' },
  channels: { es: 'Canales', en: 'Channels' },
  settings: { es: 'Ajustes', en: 'Settings' },
  bots: { es: 'Bots', en: 'Bots' },
  webhooks: { es: 'Webhooks', en: 'Webhooks' },
};

const purposeNames: Record<string, { es: string; en: string }> = {
  'moderación/automod': { es: 'moderación/AutoMod', en: 'moderation/AutoMod' },
  niveles: { es: 'niveles', en: 'leveling' },
  tickets: { es: 'tickets', en: 'tickets' },
  'verificación Roblox': { es: 'verificación de Roblox', en: 'Roblox verification' },
  música: { es: 'música', en: 'music' },
};

function chooseBilingual(value: string, locale: AuditLocale) {
  const parts = value.split(' / ');
  return parts.length > 1 ? (locale === 'es' ? parts[0] : parts.slice(1).join(' / ')) : value;
}

function localizePermissionPairs(value: string, locale: AuditLocale) {
  let result = value;
  for (const [english, spanish] of Object.entries(permissionLabels)) {
    result = result.replaceAll(spanish + ' / ' + english, locale === 'es' ? spanish : english);
  }
  return result;
}

function localizeRuleName(value: string, locale: AuditLocale) {
  const names: Record<string, { es: string; en: string }> = {
    'Demasiados bots / bots que hacen lo mismo': {
      es: 'Demasiados bots / bots que hacen lo mismo',
      en: 'Too many bots / overlapping bot functions',
    },
    'Bots offline': { es: 'Bots sin conexión', en: 'Offline bots' },
    'Nivel de verificación': { es: 'Nivel de verificación', en: 'Verification level' },
    'Cobertura de configuración': {
      es: 'Cobertura de configuración',
      en: 'Configuration coverage',
    },
    'Permisos combinados peligrosos / Dangerous permission combinations': {
      es: 'Combinaciones peligrosas de permisos',
      en: 'Dangerous permission combinations',
    },
  };
  const match = names[value];
  return match ? match[locale] : chooseBilingual(value, locale);
}

export function truncateAuditText(value: string, maxLength: number): string {
  if (maxLength <= 0) return '';
  if (value.length <= maxLength) return value;
  const limit = maxLength - 1;
  const previousBoundary = value.lastIndexOf(' ', limit);
  if (previousBoundary > 0) return value.slice(0, previousBoundary).trimEnd() + '…';
  return value.slice(0, limit) + '…';
}

export function truncateAuditItem(item: string, maxLength: number): string {
  if (item.length <= maxLength) return item;
  const reasonStart = item.indexOf(' (');
  const base = reasonStart >= 0 ? item.slice(0, reasonStart) : item;
  const reason = reasonStart >= 0 ? item.slice(reasonStart) : '';
  if (reason.length + 1 > maxLength) return truncateAuditText(item, maxLength);
  const available = maxLength - reason.length - 1;
  return truncateAuditText(base, available) + reason;
}

function localizeFinding(finding: Finding, locale: AuditLocale): Finding {
  const result = { ...finding };
  if (result.rule.startsWith('module-disabled-')) {
    const category = result.rule.slice('module-disabled-'.length);
    const label = categoryNames[category]?.[locale] ?? category;
    result.title =
      locale === 'es'
        ? 'Módulo desactivado en el panel: ' + label
        : 'Module disabled in the dashboard: ' + label;
    result.detail =
      locale === 'es'
        ? 'Se han omitido las comprobaciones de ' +
          label +
          ' porque el módulo está desactivado en el panel.'
        : label + ' checks were skipped because this module is disabled in the dashboard.';
    return result;
  }

  if (
    result.title.startsWith('No comprobado: ') &&
    result.rule !== 'invite-hygiene' &&
    result.rule !== 'integrations'
  ) {
    const name = localizeRuleName(result.title.slice('No comprobado: '.length), locale);
    result.title = locale === 'es' ? 'No comprobado: ' + name : 'Not checked: ' + name;
    result.detail =
      locale === 'es'
        ? 'La comprobación no se pudo ejecutar. Revisa los permisos del bot y activa Revisión completa para ampliar la cobertura.'
        : "This check could not run. Review the bot's permissions and enable Full Review to expand coverage.";
    return result;
  }

  switch (result.rule) {
    case 'bot-bloat': {
      const pair = result.title.match(/^(\d+) bots para (\d+) humanos$/);
      const purpose = result.title.match(/^(\d+) bots de (.+)$/);
      if (pair)
        result.title =
          locale === 'es'
            ? pair[1] + ' bots para ' + pair[2] + ' personas'
            : pair[1] + ' bots for ' + pair[2] + ' people';
      else if (purpose) {
        const label = purposeNames[purpose[2]]?.[locale] ?? purpose[2];
        result.title =
          locale === 'es' ? purpose[1] + ' bots para ' + label : purpose[1] + ' bots for ' + label;
      } else {
        result.title = locale === 'es' ? 'Número de bots razonable' : 'Reasonable number of bots';
      }
      result.detail =
        result.detail && pair
          ? locale === 'es'
            ? 'Cada bot es una cuenta adicional con permisos y un token que podría filtrarse.'
            : 'Every bot is another account with permissions and a token that could be exposed.'
          : result.detail;
      if (result.fixHint)
        result.fixHint = purpose
          ? locale === 'es'
            ? 'Quédate con uno y desactiva esas funciones en los demás.'
            : 'Keep one and disable those features on the others.'
          : locale === 'es'
            ? 'Expulsa los bots que no hayas utilizado durante el último mes.'
            : 'Remove bots that have not been used in the last month.';
      break;
    }
    case 'offline-bots': {
      const count = result.title.match(/^(\d+) bot\(s\) offline$/)?.[1];
      result.title = count
        ? locale === 'es'
          ? count + ' bot(s) sin conexión'
          : count + ' bot(s) offline'
        : locale === 'es'
          ? 'Todos los bots están conectados'
          : 'All bots are online';
      if (result.fixHint)
        result.fixHint =
          locale === 'es'
            ? 'Si está fuera de servicio, repáralo; si ya no lo utilizas, expúlsalo: conserva sus permisos.'
            : 'Repair it if it is down; otherwise remove it if unused, because it still retains its permissions.';
      break;
    }
    case 'verification-level': {
      const level = result.title.replace('Verificación ', '');
      const levels: Record<string, { es: string; en: string }> = {
        ninguna: { es: 'ninguna', en: 'None' },
        baja: { es: 'baja', en: 'Low' },
        media: { es: 'media', en: 'Medium' },
        alta: { es: 'alta', en: 'High' },
        'muy alta': { es: 'muy alta', en: 'Very high' },
      };
      result.title =
        (locale === 'es' ? 'Verificación ' : 'Verification ') + (levels[level]?.[locale] ?? level);
      result.detail =
        result.severity === 'ok'
          ? locale === 'es'
            ? 'Las cuentas nuevas deben cumplir el nivel de verificación antes de escribir.'
            : 'New accounts must meet the verification level before they can write.'
          : locale === 'es'
            ? 'Las cuentas recién creadas podrían escribir nada más entrar, lo que facilita raids y spam.'
            : 'Newly created accounts may be able to write immediately after joining, which can enable raids and spam.';
      if (result.fixHint)
        result.fixHint =
          locale === 'es'
            ? 'Ajustes del servidor > Seguridad: selecciona Media (cuentas de más de 5 minutos) o Alta.'
            : 'Server Settings > Safety Setup: choose Medium (accounts older than 5 minutes) or High.';
      break;
    }
    case 'role-permissions': {
      const role = result.title.match(/^El rol (.+) tiene permisos sensibles$/)?.[1] ?? '—';
      const match = result.detail.match(/^Permisos: (.*)\. Miembros asignados: (\d+)\. (.*)$/);
      result.title =
        locale === 'es'
          ? 'El rol ' + role + ' tiene permisos sensibles'
          : 'Role ' + role + ' has sensitive permissions';
      if (match) {
        const names = match[1].split(', ').map((name) => permissionLabels[name] ?? name);
        const permissions =
          locale === 'es'
            ? names.map((name) => permissionLabels[name] ?? name)
            : match[1].split(', ').map((name) => permissionNames[name] ?? name);
        result.detail =
          (locale === 'es' ? 'Permisos: ' : 'Permissions: ') +
          permissions.join(', ') +
          (locale === 'es' ? '. Miembros asignados: ' : '. Assigned members: ') +
          match[2] +
          '. ' +
          (match[3].startsWith('Rol gestionado de una integración')
            ? locale === 'es'
              ? 'Rol gestionado de una integración: se revisa en las comprobaciones de bots, no como rol humano.'
              : 'Managed integration role: reviewed by the bot checks, not as a human role.'
            : match[3].startsWith('Este rol tiene un alcance amplio')
              ? locale === 'es'
                ? 'Este rol tiene un alcance amplio o está gestionado automáticamente.'
                : 'This role has broad reach or is managed automatically.'
              : locale === 'es'
                ? 'Su alcance actual es reducido; por eso se muestra como información y no como riesgo crítico.'
                : 'Its current reach is limited, so it is informational rather than a critical risk.');
      }
      if (result.fixHint)
        result.fixHint =
          locale === 'es'
            ? 'Comprueba que cada permiso sea necesario para el alcance real del rol.'
            : 'Verify that every permission is necessary for the role’s actual scope.';
      break;
    }
    case 'webhooks': {
      const count = result.title.match(/^(\d+) webhook\(s\) configurados$/)?.[1];
      if (result.title.startsWith('No comprobado')) {
        result.title = locale === 'es' ? 'No comprobado: webhooks' : 'Not checked: webhooks';
        result.detail =
          locale === 'es'
            ? 'Se necesita Gestionar webhooks para enumerarlos. Invita a Hexguard con Revisión completa para ampliar la cobertura.'
            : 'Manage Webhooks is required to enumerate them. Invite Hexguard with Full Review permissions to expand coverage.';
      } else if (/^\d+ webhook\(s\) de confianza$/.test(result.title)) {
        const n = result.title.split(' ')[0];
        result.title = locale === 'es' ? n + ' webhook(s) de confianza' : n + ' trusted webhook(s)';
        result.detail =
          locale === 'es'
            ? 'Los webhooks del propietario y Hexguard son de confianza; los bots verificados requieren un canal donde @everyone no pueda publicar.'
            : 'Owner- and Hexguard-created webhooks are trusted; verified bots require a channel where @everyone cannot post.';
      } else if (/^\d+ webhook\(s\) sin verificar$/.test(result.title)) {
        const n = result.title.split(' ')[0];
        result.title =
          locale === 'es' ? n + ' webhook(s) sin verificar' : n + ' unverified webhook(s)';
        result.detail =
          locale === 'es'
            ? 'El motivo de cada elemento aparece entre paréntesis.'
            : 'The reason for each item appears in parentheses.';
        result.fixHint =
          locale === 'es'
            ? 'Elimina los webhooks desconocidos o que ya no se utilicen.'
            : 'Remove unknown or unused webhooks.';
      } else if (count) {
        result.title =
          locale === 'es' ? count + ' webhook(s) configurados' : count + ' configured webhook(s)';
        result.detail =
          locale === 'es'
            ? 'Revisa sus destinos, creadores y usos. Un webhook desconocido puede publicar en nombre de una integración.'
            : 'Review their destinations, creators and usage. An unknown webhook can publish as an integration.';
        result.fixHint =
          locale === 'es'
            ? 'Elimina los webhooks desconocidos o que ya no se utilicen.'
            : 'Remove unknown or unused webhooks.';
      } else {
        result.title = locale === 'es' ? 'No hay webhooks configurados' : 'No webhooks configured';
        result.detail = locale === 'es' ? 'No se detectan webhooks.' : 'No webhooks were detected.';
      }
      break;
    }
    case 'webhook-public-owner-note':
      result.title =
        locale === 'es'
          ? 'Webhook del propietario en un canal público'
          : 'Owner webhook in a public channel';
      result.detail =
        locale === 'es'
          ? 'Cualquier persona con Gestionar webhooks puede leer su URL.'
          : 'Anyone with Manage Webhooks can read its URL.';
      break;
    case 'moderator-2fa': {
      const summaryMatch =
        result.detail.match(/Roles con permisos sensibles: ([\s\S]*?)\. \/ /)?.[1] ??
        result.detail.match(/Roles that should be protected: ([\s\S]*)\.$/)?.[1] ??
        '';
      const summary = localizePermissionPairs(summaryMatch, locale);
      if (result.title.includes('No se pudo comprobar')) {
        result.title =
          locale === 'es'
            ? 'No se pudo comprobar el requisito de 2FA'
            : 'Could not verify the 2FA requirement';
        result.detail =
          locale === 'es'
            ? 'El nivel de autenticación no está disponible. Roles con permisos sensibles: ' +
              summary +
              '.'
            : 'The authentication level is unavailable. Roles with sensitive permissions: ' +
              summary +
              '.';
      } else if (result.title.includes('2FA no es obligatorio')) {
        result.title =
          locale === 'es'
            ? '2FA no es obligatorio para moderación'
            : '2FA is not required for moderation';
        result.detail =
          locale === 'es'
            ? 'El servidor no exige autenticación en dos factores para acciones administrativas. Roles que deberían estar protegidos: ' +
              summary +
              '.'
            : 'The server does not require two-factor authentication for administrative actions. Roles that should be protected: ' +
              summary +
              '.';
        result.fixHint =
          locale === 'es'
            ? 'Activa el requisito de 2FA para moderación en Seguridad del servidor.'
            : 'Enable the 2FA requirement for moderation in Server Security.';
      } else {
        result.title =
          locale === 'es' ? '2FA exigido para moderación' : '2FA required for moderation';
        result.detail =
          locale === 'es'
            ? 'El servidor exige autenticación en dos factores para las acciones administrativas.'
            : 'The server requires two-factor authentication for administrative actions.';
      }
      break;
    }
    case 'explicit-filter':
      result.title = result.title.includes('no disponible')
        ? locale === 'es'
          ? 'Filtro explícito no disponible'
          : 'Explicit-content filter unavailable'
        : result.title.includes('por debajo')
          ? locale === 'es'
            ? 'Filtro de contenido explícito por debajo del máximo'
            : 'Explicit-content filter below maximum'
          : locale === 'es'
            ? 'Filtro de contenido explícito en nivel máximo'
            : 'Explicit-content filter at maximum';
      result.detail =
        locale === 'es'
          ? result.detail.includes('no se pudo leer')
            ? 'No se pudo leer el ajuste.'
            : 'Valora el nivel adecuado para la comunidad.'
          : result.detail.includes('no se pudo leer')
            ? 'The setting could not be read.'
            : 'Review the level that is appropriate for the community.';
      if (result.severity === 'ok' && !result.detail.includes('no se pudo leer'))
        result.detail =
          locale === 'es'
            ? 'El filtro analiza el contenido multimedia de todos los miembros.'
            : 'Media from all members is scanned.';
      if (result.fixHint)
        result.fixHint =
          locale === 'es'
            ? 'Revisa Ajustes del servidor > Seguridad > Filtro de contenido explícito.'
            : 'Review Server Settings > Safety Setup > Explicit Media Content Filter.';
      break;
    case 'default-notifications':
      result.title = result.title.includes('Recomendación')
        ? locale === 'es'
          ? 'Recomendación: limitar notificaciones predeterminadas'
          : 'Recommendation: limit default notifications'
        : locale === 'es'
          ? 'Notificaciones predeterminadas limitadas'
          : 'Default notifications limited';
      result.detail =
        locale === 'es'
          ? 'La configuración de notificaciones es una preferencia de experiencia, no un riesgo de seguridad.'
          : 'Notification settings are an experience preference, not a security risk.';
      break;
    case 'automod': {
      const count = result.title.match(/AutoMod tiene (\d+) regla\(s\)/)?.[1];
      if (result.title.startsWith('No comprobado')) {
        result.title = locale === 'es' ? 'No comprobado: AutoMod' : 'Not checked: AutoMod';
        result.detail =
          locale === 'es'
            ? 'Se necesita Gestionar servidor para consultar AutoMod. Invita a Hexguard con Revisión completa para ampliar la cobertura.'
            : 'Manage Server is required to inspect AutoMod. Invite Hexguard with Full Review permissions to expand coverage.';
      } else if (result.title.includes('no tiene reglas')) {
        result.title =
          locale === 'es'
            ? 'AutoMod no tiene reglas configuradas'
            : 'AutoMod has no rules configured';
        result.detail =
          locale === 'es'
            ? 'No se detectan reglas automáticas contra spam o menciones masivas.'
            : 'No automatic rules against spam or mass mentions were detected.';
        result.fixHint =
          locale === 'es'
            ? 'Configura reglas de AutoMod adaptadas a la comunidad.'
            : 'Configure AutoMod rules appropriate for the community.';
      } else {
        result.title =
          locale === 'es'
            ? 'AutoMod tiene ' + count + ' regla(s)'
            : 'AutoMod has ' + count + ' rule(s)';
        result.detail =
          locale === 'es' ? 'Hay reglas de AutoMod configuradas.' : 'AutoMod rules are configured.';
      }
      break;
    }
    case 'vanity-invite':
      result.title =
        locale === 'es'
          ? result.title.includes('Recomendación')
            ? 'Recomendación: invitación personalizada'
            : 'Invitación personalizada configurada'
          : result.title.includes('Recomendación')
            ? 'Recommendation: custom invite'
            : 'Custom invite configured';
      result.detail =
        locale === 'es'
          ? 'No disponer de una vanity URL no constituye un riesgo de seguridad.'
          : 'Not having a vanity URL is not a security risk.';
      break;
    case 'invite-hygiene': {
      const count = result.title.match(/^(\d+) invitación\(es\) sin caducidad o límite$/)?.[1];
      if (result.title.startsWith('No comprobado')) {
        const needsManageServer = /Gestionar servidor|Manage Server/i.test(result.detail);
        result.title = needsManageServer
          ? locale === 'es'
            ? 'No comprobado: invitaciones (requiere Gestionar servidor)'
            : 'Not checked: invites (needs Manage Server)'
          : locale === 'es'
            ? 'No comprobado: invitaciones'
            : 'Not checked: invites';
        result.detail =
          locale === 'es'
            ? 'Se necesita Gestionar servidor para confirmar que no hay invitaciones permanentes. Invita a Hexguard con Revisión completa para inspeccionarlas.'
            : 'Manage Server is required to verify that no permanent invites exist. Invite Hexguard with Full Review permissions to inspect invites.';
      } else if (count) {
        result.title =
          locale === 'es'
            ? count + ' invitación(es) sin caducidad o límite'
            : count + ' invite(s) without expiry or use limit';
        result.detail =
          locale === 'es'
            ? 'Las invitaciones permanentes pueden seguir circulando.'
            : 'Permanent invites may continue circulating.';
        result.fixHint =
          locale === 'es'
            ? 'Revoca invitaciones antiguas y limita su duración y número de usos, o aprueba en el panel las que quieras conservar.'
            : 'Revoke old invites and limit their duration and number of uses, or approve the ones you want to keep in the dashboard.';
      } else {
        const official = result.title.match(/^(\d+) invitación\(es\) oficiales permanentes$/)?.[1];
        if (official) {
          result.title =
            locale === 'es'
              ? official + ' invitación(es) oficiales permanentes'
              : official + ' official permanent invite(s)';
          result.detail =
            locale === 'es'
              ? 'Creadas por el propietario o por un bot de listados, o aprobadas en el panel; se consideran enlaces oficiales.'
              : 'Created by the owner or a listing bot, or approved in the dashboard, so they are treated as official links.';
          break;
        }
        result.title =
          locale === 'es'
            ? 'No se detectan invitaciones permanentes'
            : 'No permanent invites detected';
        result.detail =
          locale === 'es'
            ? 'No se detectan invitaciones sin límites.'
            : 'No unlimited invites were detected.';
      }
      break;
    }
    case 'role-hierarchy-gaps': {
      const count = result.title.match(
        /^(\d+) rol\(es\) de integración por encima del staff$/,
      )?.[1];
      result.title = count
        ? locale === 'es'
          ? count + ' rol(es) de integración por encima del equipo'
          : count + ' integration role(s) above staff'
        : locale === 'es'
          ? 'No se detectan roles de bots por encima del equipo'
          : 'No bot roles above staff detected';
      if (!count)
        result.detail =
          locale === 'es'
            ? 'No se detectan roles de bots por encima del equipo.'
            : 'No bot roles above staff were detected.';
      if (result.fixHint)
        result.fixHint =
          locale === 'es'
            ? 'Revisa la jerarquía y coloca los roles de bots por debajo del equipo cuando sea posible.'
            : 'Review the hierarchy and place bot roles below staff where possible.';
      break;
    }
    case 'integrations': {
      const count = result.title.match(/Recomendación: revisar (\d+) integración\(es\)/)?.[1];
      if (result.title.startsWith('No comprobado')) {
        result.title =
          locale === 'es' ? 'No comprobado: integraciones' : 'Not checked: integrations';
        result.detail =
          locale === 'es'
            ? 'Se necesita Ver registro de auditoría o Gestionar servidor para consultar integraciones. Invita a Hexguard con Revisión completa.'
            : 'View Audit Log or Manage Server is required to inspect integrations. Invite Hexguard with Full Review permissions.';
      } else if (count) {
        result.title =
          locale === 'es'
            ? 'Recomendación: revisar ' + count + ' integración(es)'
            : 'Recommendation: review ' + count + ' integration(s)';
        result.detail =
          locale === 'es'
            ? result.detail.replace(
                '. La presencia de integraciones no es un riesgo por sí sola.',
                '. La presencia de integraciones no es un riesgo por sí sola.',
              )
            : result.detail.replace(
                '. La presencia de integraciones no es un riesgo por sí sola.',
                '. The presence of integrations is not a risk by itself.',
              );
      } else {
        result.title =
          locale === 'es'
            ? 'No se detectan integraciones externas'
            : 'No external integrations detected';
        result.detail =
          locale === 'es'
            ? 'No hay integraciones externas.'
            : 'No external integrations were detected.';
      }
      break;
    }
    case 'staff-overwrites': {
      if (result.severity === 'ok') {
        result.title =
          locale === 'es' ? 'Canales internos protegidos' : 'Internal channels protected';
        result.detail =
          locale === 'es'
            ? 'No se detectan canales internos expuestos a @everyone.'
            : 'No internal channels are exposed to @everyone.';
        delete result.fixHint;
        break;
      }
      const channel = result.title.replace('Canal interno expuesto: #', '');
      result.title =
        locale === 'es'
          ? 'Canal interno expuesto: #' + channel
          : 'Exposed internal channel: #' + channel;
      result.detail =
        locale === 'es'
          ? '@everyone puede ver y enviar mensajes en este canal.'
          : '@everyone can view and send messages in this channel.';
      result.fixHint =
        locale === 'es'
          ? 'Revisa los permisos del canal y concede Ver canal y Enviar mensajes solo a roles autorizados.'
          : 'Review channel overwrites and grant View Channel and Send Messages only to authorised roles.';
      break;
    }
    case 'community-settings': {
      const recommendation = result.title.includes('Recomendación');
      result.title = recommendation
        ? locale === 'es'
          ? 'Recomendación: valorar las funciones de Comunidad'
          : 'Recommendation: consider Community features'
        : locale === 'es'
          ? 'Funciones de Comunidad activadas'
          : 'Community features enabled';
      result.detail = recommendation
        ? locale === 'es'
          ? 'La Comunidad es opcional; no activarla no constituye un riesgo de seguridad.'
          : 'Community features are optional; not enabling them is not a security risk.'
        : locale === 'es'
          ? 'Las funciones de Comunidad están activadas.'
          : 'Community features are enabled.';
      break;
    }
    case 'rules-channel': {
      const recommendation = result.title.includes('Recomendación');
      result.title = recommendation
        ? locale === 'es'
          ? 'Recomendación: configurar un canal de reglas'
          : 'Recommendation: configure a rules channel'
        : locale === 'es'
          ? 'Canal de reglas configurado'
          : 'Rules channel configured';
      result.detail = recommendation
        ? locale === 'es'
          ? 'Un canal de reglas orienta a los miembros; su ausencia no es un riesgo técnico.'
          : 'A rules channel helps guide members; its absence is not a technical risk.'
        : locale === 'es'
          ? 'Hay un canal de reglas configurado.'
          : 'A rules channel is configured.';
      break;
    }
    case 'updates-channel': {
      const recommendation = result.title.includes('Recomendación');
      result.title = recommendation
        ? locale === 'es'
          ? 'Recomendación: configurar un canal de novedades'
          : 'Recommendation: configure an updates channel'
        : locale === 'es'
          ? 'Canal de actualizaciones configurado'
          : 'Updates channel configured';
      result.detail = recommendation
        ? locale === 'es'
          ? 'El canal de novedades es opcional; su ausencia no es un riesgo de seguridad.'
          : 'An updates channel is optional; its absence is not a security risk.'
        : locale === 'es'
          ? 'Hay un canal de actualizaciones configurado.'
          : 'An updates channel is configured.';
      break;
    }
    case 'system-channel': {
      const recommendation = result.title.includes('Recomendación');
      result.title = recommendation
        ? locale === 'es'
          ? 'Recomendación: configurar un canal del sistema'
          : 'Recommendation: configure a system channel'
        : locale === 'es'
          ? 'Canal del sistema configurado'
          : 'System channel configured';
      result.detail = recommendation
        ? locale === 'es'
          ? 'El canal del sistema es opcional; su ausencia no es un riesgo de seguridad.'
          : 'A system channel is optional; its absence is not a security risk.'
        : locale === 'es'
          ? 'Hay un canal del sistema configurado.'
          : 'A system channel is configured.';
      break;
    }
    case 'afk-timeout': {
      const recommendation = result.title.includes('Recomendación');
      result.title = recommendation
        ? locale === 'es'
          ? 'Recomendación: revisar el tiempo AFK'
          : 'Recommendation: review the AFK timeout'
        : locale === 'es'
          ? 'Tiempo AFK razonable'
          : 'Reasonable AFK timeout';
      result.detail =
        locale === 'es'
          ? 'El tiempo AFK es una preferencia operativa, no un riesgo de seguridad.'
          : 'The AFK timeout is an operational preference, not a security risk.';
      break;
    }
    case 'bot-inventory': {
      const count = result.title.match(/^(\d+) bots instalados e inventariados$/)?.[1] ?? '0';
      result.title =
        locale === 'es'
          ? count + ' bots instalados e inventariados'
          : count + ' bots installed and inventoried';
      result.detail =
        locale === 'es'
          ? result.detail
              .replace('No hay bots adicionales.', 'No hay bots adicionales.')
              .replace(
                /Administrator|Manage Server|Manage Roles|Manage Channels|Ban Members|Kick Members|Moderate Members|Manage Messages|Manage Webhooks|Manage Threads|Manage Nicknames|Mute Members|Deafen Members|Move Members|ManageGuild|ManageRoles|ManageChannels|BanMembers|KickMembers|ModerateMembers|ManageMessages|ManageWebhooks|ManageThreads|ManageNicknames|MuteMembers|DeafenMembers|MoveMembers/g,
                (permission) => permissionLabels[permission] ?? permission,
              )
              .replace('no permissions', 'sin permisos')
          : result.detail
              .replace('sin permisos de rol', 'no role permissions')
              .replace('No hay bots adicionales.', 'No additional bots.');
      break;
    }
    case 'toxic-permission-combos':
      result.title = chooseBilingual(result.title, locale);
      result.detail = chooseBilingual(result.detail, locale);
      if (result.fixHint) result.fixHint = chooseBilingual(result.fixHint, locale);
      break;
  }

  if (result.itemReasons?.length) {
    const reasonLabels: Record<string, { es: string; en: string }> = {
      'member-made': { es: 'creado por un miembro', en: 'member-made' },
      'unknown-creator': { es: 'creador desconocido', en: 'unknown creator' },
      'unverified-bot': { es: 'bot no verificado', en: 'unverified bot' },
      'bot-lacks-manage-webhooks': {
        es: 'el bot no tiene Gestionar webhooks',
        en: 'bot lacks Manage Webhooks',
      },
      'everyone-can-post': { es: '@everyone puede publicar aquí', en: '@everyone can post here' },
      'channel-unknown': { es: 'canal desconocido', en: 'channel unknown' },
    };
    result.webhookItems = result.itemReasons.map((item) => {
      const labels = item.reasons.map((reason) => reasonLabels[reason][locale]);
      if (item.ownerMade)
        labels.unshift(locale === 'es' ? 'creado por el propietario' : 'created by owner');
      const suffix = labels.length ? ' (' + labels.join('; ') + ')' : '';
      return {
        name: item.name,
        channelName: item.channelName ?? '?',
        prefix: item.trusted ? '✓ ' : '⚠ ',
        suffix,
      };
    });
    result.items = result.webhookItems.map(
      (item) => item.prefix + item.name + ' → #' + item.channelName + item.suffix,
    );
  }
  result.title = localizePermissionPairs(result.title, locale);
  result.detail = localizePermissionPairs(result.detail, locale);
  if (result.items?.length && !result.detail.includes('\n• '))
    // Keep it short enough for a Discord embed field.
    result.detail +=
      '\n• ' +
      result.items.slice(0, 8).join('\n• ') +
      (result.items.length > 8
        ? '\n• +' + (result.items.length - 8) + (locale === 'es' ? ' más' : ' more')
        : '');
  if (result.fixHint) result.fixHint = localizePermissionPairs(result.fixHint, locale);
  return result;
}

export function localizeAuditFindings(findings: Finding[], locale: AuditLocale): Finding[] {
  return findings.map((finding) => {
    const localized = localizeFinding(finding, locale);
    // Passing checks carry no recommendation.
    if (localized.severity === 'ok') {
      delete localized.fixHint;
      if (!localized.detail || !localized.detail.trim() || localized.detail.trim() === '—')
        localized.detail = locale === 'es' ? 'Comprobación superada.' : 'Check passed.';
    }
    return localized;
  });
}

export function formatScoreSummary(
  score: number,
  findings: Pick<Finding, 'severity'>[],
  locale: AuditLocale,
): string {
  const critical = findings.filter((finding) => finding.severity === 'critical').length;
  const warnings = findings.filter((finding) => finding.severity === 'warning').length;
  const ok = findings.filter((finding) => finding.severity === 'ok').length;
  return locale === 'es'
    ? '**Puntuación de auditoría de seguridad del servidor: ' +
        score +
        '/100**\n' +
        critical +
        ' críticos · ' +
        warnings +
        ' avisos · ' +
        ok +
        ' correctos.\nPonderación según severidad y alcance de roles. Esta puntuación mide los hallazgos de seguridad del servidor; es distinta de la puntuación de configuración de protección de /security status.'
    : '**Server security audit score: ' +
        score +
        '/100**\n' +
        critical +
        ' critical · ' +
        warnings +
        ' warnings · ' +
        ok +
        ' OK.\nWeighted by severity and role reach. This measures server security findings; it differs from the protection setup score in /security status.';
}
