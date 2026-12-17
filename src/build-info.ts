import { readFileSync } from 'node:fs';

function readVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      version?: string;
    };
    return pkg.version ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

export const BUILD_INFO = {
  version: readVersion(),
  commit: (process.env.RENDER_GIT_COMMIT ?? process.env.GIT_COMMIT ?? 'unknown').slice(0, 12),
} as const;

/** Number of global commands confirmed with Discord in this process (null until synchronised). */
export const runtimeStatus: { commands: number | null } = { commands: null };
