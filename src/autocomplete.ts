import type { AutocompleteInteraction } from 'discord.js';
import { listGuildSnapshots } from './dashboard-api.js';
import { listUndoablePlaybookRuns } from './playbooks.js';

type Choice = { name: string; value: string | number };

const PLAYBOOK_NAMES: Record<string, { en: string; es: string }> = {
  'contain-nuke': { en: 'Contain nuke', es: 'Contener nuke' },
  'contain-raid': { en: 'Contain raid', es: 'Contener raid' },
  'suspicious-bot': { en: 'Suspicious bot', es: 'Bot sospechoso' },
};

/** "18 Dec 2026, 14:05 UTC" style label that stays short and timezone-honest. */
export function shortDate(iso: string, spanish: boolean): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 16);
  return (
    date.toLocaleString(spanish ? 'es-ES' : 'en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC',
    }) + ' UTC'
  );
}

export function snapshotChoices(
  snapshots: { created_at: string; origin?: string | null }[],
  spanish: boolean,
  typed: string,
): Choice[] {
  return snapshots
    .slice(0, 7)
    .map((snapshot, index) => {
      const tag =
        snapshot.origin === 'incident'
          ? spanish
            ? ' · incidente (estado dañado)'
            : ' · incident (damaged state)'
          : index === 0
            ? spanish
              ? ' · el más reciente'
              : ' · latest'
            : '';
      return {
        name: ('#' + (index + 1) + ' · ' + shortDate(snapshot.created_at, spanish) + tag).slice(
          0,
          100,
        ),
        value: index + 1,
      };
    })
    .filter((choice) => !typed || choice.name.toLowerCase().includes(typed.toLowerCase()));
}

export function playbookRunChoices(
  runs: { id: string; playbook_key: string; created_at: string }[],
  spanish: boolean,
  typed: string,
): Choice[] {
  return runs
    .map((run) => {
      const label = PLAYBOOK_NAMES[run.playbook_key] ?? {
        en: run.playbook_key,
        es: run.playbook_key,
      };
      return {
        name: (
          (spanish ? label.es : label.en) +
          ' · ' +
          shortDate(run.created_at, spanish) +
          ' · ' +
          run.id.slice(0, 8)
        ).slice(0, 100),
        value: run.id,
      };
    })
    .filter((choice) => !typed || choice.name.toLowerCase().includes(typed.toLowerCase()))
    .slice(0, 25);
}

/** Answers autocomplete for /snapshot restore and /playbook undo; always scoped to this guild. */
export async function handleAutocomplete(i: AutocompleteInteraction): Promise<void> {
  const spanish = i.locale.toLowerCase().startsWith('es');
  const focused = i.options.getFocused(true);
  const typed = String(focused.value ?? '');
  let choices: Choice[] = [];
  try {
    if (!i.guild) choices = [];
    else if (i.commandName === 'snapshot' && focused.name === 'number')
      choices = snapshotChoices(await listGuildSnapshots(i.guild.id), spanish, typed);
    else if (i.commandName === 'playbook' && focused.name === 'run_id')
      choices = playbookRunChoices(await listUndoablePlaybookRuns(i.guild.id), spanish, typed);
  } catch (error) {
    console.warn('Autocomplete failed:', error);
    choices = [];
  }
  await i.respond(choices).catch(() => undefined);
}
