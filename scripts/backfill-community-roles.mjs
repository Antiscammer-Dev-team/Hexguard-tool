import 'dotenv/config';
import { Client, GatewayIntentBits } from 'discord.js';

const token = process.env.DISCORD_TOKEN;
const guildId = process.env.COMMUNITY_GUILD_ID;
const roleId = process.env.EARLY_SUPPORTER_ROLE_ID;
const base = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!token || !guildId || !roleId || !base || !serviceKey) {
  throw new Error(
    'Set DISCORD_TOKEN, COMMUNITY_GUILD_ID, EARLY_SUPPORTER_ROLE_ID, SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
  );
}

async function claimSlot(userId) {
  const endpoint =
    (base.endsWith('/') ? base.slice(0, -1) : base) + '/rest/v1/rpc/claim_early_supporter_slot';
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: 'Bearer ' + serviceKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_user_id: userId }),
  });
  if (!response.ok) {
    throw new Error(
      'Slot claim failed (' + response.status + '): ' + (await response.text()).slice(0, 300),
    );
  }
  const result = await response.json();
  if (typeof result !== 'boolean') {
    throw new Error('Unexpected slot claim response.');
  }
  return result;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

client.once('ready', async () => {
  try {
    const guild = await client.guilds.fetch(guildId);
    const role = await guild.roles.fetch(roleId);
    if (!role) {
      throw new Error('EARLY_SUPPORTER_ROLE_ID does not exist in COMMUNITY_GUILD_ID.');
    }
    const members = await guild.members.fetch();
    const humans = [...members.values()]
      .filter((member) => !member.user.bot)
      .sort((a, b) => (a.joinedTimestamp ?? 0) - (b.joinedTimestamp ?? 0));

    let assigned = 0;
    let skipped = 0;
    for (const member of humans) {
      const eligible = await claimSlot(member.id);
      if (!eligible) {
        skipped++;
        continue;
      }
      if (!member.roles.cache.has(roleId)) {
        await member.roles.add(
          roleId,
          'Early Supporter backfill: first 1,500 human community members',
        );
        assigned++;
        await wait(1100);
      }
    }
    console.log(
      'Backfill complete. Human members: ' +
        humans.length +
        '; roles assigned: ' +
        assigned +
        '; over-cap skipped: ' +
        skipped +
        '.',
    );
  } catch (error) {
    console.error('Community role backfill failed:', error);
    process.exitCode = 1;
  } finally {
    client.destroy();
  }
});

await client.login(token);
