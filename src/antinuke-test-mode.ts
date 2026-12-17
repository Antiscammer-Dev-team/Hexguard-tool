export const ANTINUKE_TEST_MODE_DURATION_MS = 15 * 60 * 1000;

export type AntiNukeTestModeSession = {
  guildId: string;
  ownerId: string;
  startedAt: number;
  expiresAt: number;
};

type ActiveSession = AntiNukeTestModeSession & {
  timer: ReturnType<typeof setTimeout>;
  onExpire: (session: AntiNukeTestModeSession) => void;
};

export class AntiNukeTestModeManager {
  private readonly sessions = new Map<string, ActiveSession>();

  start(
    guildId: string,
    ownerId: string,
    onExpire: (session: AntiNukeTestModeSession) => void,
    now = Date.now(),
  ): AntiNukeTestModeSession {
    this.stop(guildId);
    const session: AntiNukeTestModeSession = {
      guildId,
      ownerId,
      startedAt: now,
      expiresAt: now + ANTINUKE_TEST_MODE_DURATION_MS,
    };
    const timer = setTimeout(() => {
      const active = this.sessions.get(guildId);
      if (!active || active.startedAt !== session.startedAt) return;
      this.sessions.delete(guildId);
      active.onExpire(session);
    }, ANTINUKE_TEST_MODE_DURATION_MS);
    timer.unref?.();
    this.sessions.set(guildId, { ...session, timer, onExpire });
    return session;
  }

  isActive(guildId: string, now = Date.now()): boolean {
    const session = this.sessions.get(guildId);
    if (!session) return false;
    if (session.expiresAt <= now) {
      clearTimeout(session.timer);
      this.sessions.delete(guildId);
      session.onExpire({
        guildId: session.guildId,
        ownerId: session.ownerId,
        startedAt: session.startedAt,
        expiresAt: session.expiresAt,
      });
      return false;
    }
    return true;
  }

  stop(guildId: string): AntiNukeTestModeSession | null {
    const session = this.sessions.get(guildId);
    if (!session) return null;
    clearTimeout(session.timer);
    this.sessions.delete(guildId);
    return {
      guildId: session.guildId,
      ownerId: session.ownerId,
      startedAt: session.startedAt,
      expiresAt: session.expiresAt,
    };
  }
}

export type AntiNukeTestModeEvent = 'started' | 'stopped' | 'expired';

export function isAntiNukeTestModeOwner(actorId: string, ownerId: string): boolean {
  return actorId === ownerId;
}

export function buildAntiNukeTestModeLogCopy(event: AntiNukeTestModeEvent, locale: 'en' | 'es') {
  const copy = {
    started: {
      en: {
        title: '[TEST] Anti-nuke test mode started',
        description:
          'The server owner is included in monitoring. Dry-run is forced; no moderation action can be applied. This test mode expires automatically after 15 minutes.',
      },
      es: {
        title: '[TEST] Modo de prueba Anti-nuke iniciado',
        description:
          'El propietario del servidor queda incluido en la vigilancia. Dry-run está forzado; no se aplicará ninguna acción de moderación. Este modo caduca automáticamente tras 15 minutos.',
      },
    },
    stopped: {
      en: {
        title: '[TEST] Anti-nuke test mode stopped',
        description:
          'The server owner has stopped the test mode early. Dry-run test monitoring is no longer active.',
      },
      es: {
        title: '[TEST] Modo de prueba Anti-nuke detenido',
        description:
          'El propietario del servidor ha detenido el modo de prueba antes de tiempo. La vigilancia de prueba en dry-run ya no está activa.',
      },
    },
    expired: {
      en: {
        title: '[TEST] Anti-nuke test mode expired',
        description:
          'The 15-minute test window ended automatically. Normal owner exemption and the saved Anti-nuke dry-run setting are restored.',
      },
      es: {
        title: '[TEST] Modo de prueba Anti-nuke caducado',
        description:
          'La ventana de prueba de 15 minutos ha terminado automáticamente. Se restablecen la exención normal del propietario y el ajuste dry-run guardado de Anti-nuke.',
      },
    },
  };
  return copy[event][locale];
}
