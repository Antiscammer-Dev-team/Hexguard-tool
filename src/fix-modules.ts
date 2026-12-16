import type { FixAction } from './fix.js';
import type { AuditModules } from './audit.js';

export function fixActionModule(action: Pick<FixAction, 'kind'>): keyof AuditModules {
  return action.kind === 'guild-setting' ? 'settings' : 'roles';
}

export function isFixActionModuleEnabled(
  action: Pick<FixAction, 'kind'>,
  modules: AuditModules,
): boolean {
  return modules[fixActionModule(action)];
}
