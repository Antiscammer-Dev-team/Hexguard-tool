# Message, mention, invite and webhook spam protection

Raid message protection is enabled by default with a six-message/five-second user burst threshold, four identical messages in ten seconds, and a ten-minute timeout when the member is moderatable. Trusted owners, users and roles are excluded. Bot-authored messages are ignored.

Webhook bursts are detected independently. The default action removes the offending webhook after deleting its recent messages; set `webhookSpamAction` to `alert_only` to retain it. A webhook using @everyone is treated as an immediate event. The monitor stores only bounded in-memory message metadata and does not persist message content.

Native Discord AutoMod rules are managed separately and require Manage Server. Mention spam is enabled by default and uses a configurable total mention limit of five; invite links are blocked while the server's own vanity and active invite codes are allow-listed where Discord permits fetching them. Discord performs native content evaluation; Hexguard does not read message content for AutoMod.

Apply `supabase/raid-message-protection.sql` manually to persist non-default values. The bot falls back to legacy Raid settings and safe defaults when the additive columns are not yet available.

Enable the Discord Message Content privileged intent in the Developer Portal so repeated-content detection can inspect message text. Message content is kept only in the bounded in-memory detector window and is not written to persistent storage.
