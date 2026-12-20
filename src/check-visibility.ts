const spanishPermissionNames: Record<string, string> = {
  CreateInstantInvite: 'Crear invitaciones',
  KickMembers: 'Expulsar miembros',
  BanMembers: 'Banear miembros',
  Administrator: 'Administrador',
  ManageChannels: 'Gestionar canales',
  ManageGuild: 'Gestionar servidor',
  AddReactions: 'Añadir reacciones',
  ViewAuditLog: 'Ver registro de auditoría',
  PrioritySpeaker: 'Prioridad de voz',
  Stream: 'Transmitir vídeo',
  ViewChannel: 'Ver canal',
  SendMessages: 'Enviar mensajes',
  SendTTSMessages: 'Enviar mensajes TTS',
  ManageMessages: 'Gestionar mensajes',
  EmbedLinks: 'Insertar enlaces',
  AttachFiles: 'Adjuntar archivos',
  ReadMessageHistory: 'Leer historial de mensajes',
  MentionEveryone: 'Mencionar a @everyone',
  UseExternalEmojis: 'Usar emojis externos',
  ViewGuildInsights: 'Ver estadísticas del servidor',
  Connect: 'Conectar',
  Speak: 'Hablar',
  MuteMembers: 'Silenciar miembros',
  DeafenMembers: 'Ensordecer miembros',
  MoveMembers: 'Mover miembros',
  UseVAD: 'Usar actividad de voz',
  ChangeNickname: 'Cambiar apodo',
  ManageNicknames: 'Gestionar apodos',
  ManageRoles: 'Gestionar roles',
  ManageWebhooks: 'Gestionar webhooks',
  ManageGuildExpressions: 'Gestionar expresiones',
  ManageEmojisAndStickers: 'Gestionar emojis y stickers',
  UseApplicationCommands: 'Usar comandos de aplicaciones',
  RequestToSpeak: 'Solicitar turno de palabra',
  ManageEvents: 'Gestionar eventos',
  ManageThreads: 'Gestionar hilos',
  CreatePublicThreads: 'Crear hilos públicos',
  CreatePrivateThreads: 'Crear hilos privados',
  UseExternalStickers: 'Usar stickers externos',
  SendMessagesInThreads: 'Enviar mensajes en hilos',
  UseEmbeddedActivities: 'Usar actividades integradas',
  ModerateMembers: 'Aplicar timeout a miembros',
  ViewCreatorMonetizationAnalytics: 'Ver analíticas de creadores',
  UseSoundboard: 'Usar caja de sonidos',
  CreateGuildExpressions: 'Crear expresiones',
  CreateEvents: 'Crear eventos',
  UseExternalSounds: 'Usar sonidos externos',
  SendVoiceMessages: 'Enviar mensajes de voz',
  SendPolls: 'Crear encuestas',
  UseExternalApps: 'Usar aplicaciones externas',
  PinMessages: 'Fijar mensajes',
  BypassSlowmode: 'Omitir el modo lento',
  ManageScheduledEvents: 'Gestionar eventos programados',
};

const englishOverrides: Record<string, string> = {
  ManageGuildExpressions: 'Manage Expressions',
  ManageEmojisAndStickers: 'Manage Emojis and Stickers',
  CreateGuildExpressions: 'Create Expressions',
};

export function humanizePermissionName(name: string, spanish: boolean): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .split(' ');
  const english =
    englishOverrides[name] ??
    words
      .map((word, index) =>
        index > 0 && ['and', 'in', 'to', 'of', 'for', 'with'].includes(word.toLowerCase())
          ? word.toLowerCase()
          : word,
      )
      .join(' ');
  return spanish ? (spanishPermissionNames[name] ?? english) : english;
}

export function channelVisibilityNotice(
  overwrites: { targetId: string; type: string; deny: string[] }[],
  guildId: string,
  botCanViewChannel: boolean,
  spanish: boolean,
): string | null {
  if (!botCanViewChannel) {
    return spanish
      ? '⚠️ Hexguard no puede ver este canal; dale Ver canal para comprobarlo.'
      : "⚠️ Hexguard can't see this channel; give it View Channel to check it.";
  }
  const everyone = overwrites.find(
    (overwrite) => overwrite.type === 'role' && overwrite.targetId === guildId,
  );
  if (!everyone?.deny.includes('ViewChannel')) return null;
  return spanish
    ? '🔒 Canal privado: @everyone no puede verlo; solo los roles o miembros con acceso explícito pueden acceder.'
    : '🔒 Private channel: @everyone cannot view it; only roles or members with explicit access can see it.';
}

export function channelAccessFailureNotice(
  channelFetchFailed: boolean,
  botCanViewChannel: boolean,
  spanish: boolean,
): string | null {
  if (!channelFetchFailed && botCanViewChannel) return null;
  return channelVisibilityNotice([], '', false, spanish);
}

export function dedupePermissionNamesByBit(
  names: string[],
  bitFor: (name: string) => bigint | undefined,
): string[] {
  const seen = new Set<bigint>();
  return names.filter((name) => {
    const bit = bitFor(name);
    if (bit === undefined) return true;
    if (seen.has(bit)) return false;
    seen.add(bit);
    return true;
  });
}
