// Slash command definitions live in src/commands/*; this module keeps the public list and exports.
import { securityCommand } from './security-status.js';
import {
  auditCommand,
  checkCommand,
  scoreCommand,
  reportCommand,
  fixCommand,
  settingsCommand,
  helpCommand,
} from './commands/audit.js';
import { ticketsCommand } from './commands/tickets.js';
import {
  banCommand,
  kickCommand,
  timeoutCommand,
  unbanCommand,
  caseCommand,
  modRolesCommand,
} from './commands/moderation.js';
import {
  antiNukeCommand,
  raidModeCommand,
  banEvasionCommand,
  raidCommand,
  panicCommand,
  foundingClaimCommand,
  drillCommand,
  lockdownCommand,
  botScreeningCommand,
} from './commands/protection.js';
import {
  setupCommand,
  ghostPingsCommand,
  playbookCommand,
  joinGateCommand,
  autoModPhishingCommand,
  socQueueCommand,
  snapshotCommand,
  whoCanCommand,
} from './commands/setup.js';
import {
  checkLinkCommand,
  checkInviteCommand,
  botCheckCommand,
  invitesCommand,
  historyCommand,
  webhooksCommand,
  automodPackCommand,
  staff2faCommand,
  scamTipsCommand,
} from './commands/user-app.js';

export { securityCommand };
export * from './commands/audit.js';
export * from './commands/tickets.js';
export * from './commands/protection.js';
export * from './commands/setup.js';
export * from './commands/user-app.js';
export * from './commands/moderation.js';

export const commands = [
  joinGateCommand,
  autoModPhishingCommand,
  socQueueCommand,
  snapshotCommand,
  botScreeningCommand,
  playbookCommand,
  ghostPingsCommand,
  setupCommand,
  auditCommand,
  checkCommand,
  scoreCommand,
  reportCommand,
  fixCommand,
  settingsCommand,
  helpCommand,
  ticketsCommand,
  antiNukeCommand,
  raidCommand,
  raidModeCommand,
  banEvasionCommand,
  lockdownCommand,
  panicCommand,
  drillCommand,
  foundingClaimCommand,
  banCommand,
  kickCommand,
  timeoutCommand,
  unbanCommand,
  caseCommand,
  modRolesCommand,
  whoCanCommand,
  botCheckCommand,
  checkLinkCommand,
  checkInviteCommand,
  invitesCommand,
  historyCommand,
  webhooksCommand,
  automodPackCommand,
  staff2faCommand,
  scamTipsCommand,
  securityCommand,
];
