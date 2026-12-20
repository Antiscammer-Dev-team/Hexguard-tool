import { ActionRowBuilder, EmbedBuilder, StringSelectMenuBuilder } from 'discord.js';
import { buttonEmoji, emoji, type EmojiKey } from './emojis.js';
import { fullInviteHint } from './invite-permissions.js';

type CommandLike = { toJSON: () => any };

export type HelpCategory = 'overview' | 'protection' | 'recovery' | 'setup' | 'audit' | 'tickets';

export const HELP_MENU_ID = 'help:menu';
const SUPPORT_URL = 'https://discord.gg/MTAwtMN7Fz';
const MAX_DESCRIPTION = 4000;

const CATEGORY_INFO: Record<
  Exclude<HelpCategory, 'overview'>,
  { en: string; es: string; emoji: EmojiKey; commands: string[] }
> = {
  protection: {
    en: 'Protection',
    es: 'Protección',
    emoji: 'shieldOk',
    commands: [
      'antinuke',
      'raid',
      'raidmode',
      'lockdown',
      'panic',
      'drill',
      'botscreening',
      'banevasion',
      'joingate',
      'automod-phishing',
      'ghost-pings',
      'automod-pack',
      'ban',
      'kick',
      'timeout',
      'unban',
      'case',
      'modroles',
    ],
  },
  recovery: {
    en: 'Recovery',
    es: 'Recuperación',
    emoji: 'restore',
    commands: ['snapshot', 'playbook', 'fix'],
  },
  setup: {
    en: 'Setup',
    es: 'Configuración',
    emoji: 'key',
    commands: ['setup', 'settings', 'soc-queue', 'founding-claim', 'help'],
  },
  audit: {
    en: 'Audit',
    es: 'Auditoría',
    emoji: 'audit',
    commands: [
      'audit',
      'check',
      'score',
      'report',
      'whocan',
      'botcheck',
      'check-link',
      'check-invite',
      'invites',
      'history',
      'webhooks',
      'staff-2fa',
      'scam-tips',
    ],
  },
  tickets: {
    en: 'Tickets',
    es: 'Tickets',
    emoji: 'info',
    commands: ['tickets'],
  },
};

const CATEGORY_ORDER = Object.keys(CATEGORY_INFO) as Exclude<HelpCategory, 'overview'>[];

export function isHelpCategory(value: string): value is HelpCategory {
  return value === 'overview' || value in CATEGORY_INFO;
}

/** Category a command belongs to; unknown (new) commands fall back to Setup so none is lost. */
export function helpCategoryOf(commandName: string): Exclude<HelpCategory, 'overview'> {
  return CATEGORY_ORDER.find((c) => CATEGORY_INFO[c].commands.includes(commandName)) ?? 'setup';
}

function localized(item: any, key: 'name' | 'description', spanish: boolean): string {
  return spanish ? (item[key + '_localizations']?.['es-ES'] ?? item[key]) : item[key];
}

function commandBlock(command: CommandLike, spanish: boolean): string {
  const item = command.toJSON() as any;
  const name = localized(item, 'name', spanish);
  // Only subcommands (1) and groups (2) are listed; plain options belong to their command.
  const subs = (item.options ?? [])
    .filter((option: any) => option.type === 1 || option.type === 2)
    .map(
      (option: any) =>
        '  • /' +
        name +
        ' ' +
        localized(option, 'name', spanish) +
        ' — ' +
        localized(option, 'description', spanish),
    );
  return ['**/' + name + '** — ' + localized(item, 'description', spanish), ...subs].join('\n');
}

/** Joins blocks without ever cutting one in half; overflow is noted instead. */
function fit(blocks: string[], spanish: boolean): string {
  const out: string[] = [];
  let length = 0;
  for (const block of blocks) {
    const extra = (out.length ? 2 : 0) + block.length;
    if (length + extra > MAX_DESCRIPTION - 80) {
      out.push(spanish ? '…y más en la web de comandos.' : '…and more on the commands page.');
      break;
    }
    out.push(block);
    length += extra;
  }
  return out.join('\n\n');
}

export function buildHelpEmbed(
  commands: CommandLike[],
  spanish = false,
  category: HelpCategory = 'overview',
  showFullInvite = false,
): EmbedBuilder {
  const embed = new EmbedBuilder().setColor(0x172b3a).setFooter({
    text: spanish ? 'Soporte: ' + SUPPORT_URL : 'Support: ' + SUPPORT_URL,
  });
  if (category === 'overview') {
    const lines = CATEGORY_ORDER.map((c) => {
      const info = CATEGORY_INFO[c];
      const names = commands
        .filter((command) => helpCategoryOf(command.toJSON().name) === c)
        .map((command) => '`/' + localized(command.toJSON(), 'name', spanish) + '`');
      return (
        emoji(info.emoji) +
        ' **' +
        (spanish ? info.es : info.en) +
        '**\n' +
        (names.length ? names.join(' · ') : '—')
      );
    });
    return embed
      .setTitle(spanish ? 'Hexguard · ayuda' : 'Hexguard · command help')
      .setDescription(
        fit(
          [
            spanish
              ? 'Elige una categoría en el menú para ver cada comando y sus subcomandos.'
              : 'Pick a category in the menu to see every command and its subcommands.',
            ...lines,
            ...(showFullInvite ? [fullInviteHint(spanish)] : []),
          ],
          spanish,
        ),
      );
  }
  const info = CATEGORY_INFO[category];
  const blocks = commands
    .filter((command) => helpCategoryOf(command.toJSON().name) === category)
    .map((command) => commandBlock(command, spanish));
  return embed
    .setTitle(emoji(info.emoji) + ' Hexguard · ' + (spanish ? info.es : info.en))
    .setDescription(
      fit(
        [...(blocks.length ? blocks : ['—']), ...(showFullInvite ? [fullInviteHint(spanish)] : [])],
        spanish,
      ),
    );
}

export function buildHelpMenu(
  spanish = false,
  selected: HelpCategory = 'overview',
): ActionRowBuilder<StringSelectMenuBuilder> {
  const options = [
    {
      label: spanish ? 'Resumen' : 'Overview',
      value: 'overview',
      emoji: { name: '📋' },
      default: selected === 'overview',
    },
    ...CATEGORY_ORDER.map((c) => ({
      label: spanish ? CATEGORY_INFO[c].es : CATEGORY_INFO[c].en,
      value: c,
      emoji: buttonEmoji(CATEGORY_INFO[c].emoji),
      default: selected === c,
    })),
  ];
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(HELP_MENU_ID)
      .setPlaceholder(spanish ? 'Elige una categoría' : 'Choose a category')
      .addOptions(options),
  );
}
