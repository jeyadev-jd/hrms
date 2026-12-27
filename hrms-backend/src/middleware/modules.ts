import type { NextFunction, Request, Response } from 'express';
import { getSetting } from '../lib/settings';
import { AppError } from '../lib/errors';
import { PACKS } from '../packs/registry';

/**
 * FR-MOD-001 / CR-19: optional modules a client can switch off in Settings (platform.modules) without a code
 * change. A switched-off module answers 404 MODULE_DISABLED; its data stays in the database untouched.
 * Core modules (people, attendance, leave, approvals, payroll, privacy, audit) cannot be switched off.
 */
export type ModuleKey = 'claims' | 'overtime' | 'documents' | 'announcements' | 'imports' | 'reports' | 'assets' | 'training' | 'performance' | 'recruitment';
// Claim-tax helper routes are named after each pack's tax kind (e.g. /<kind>/validate), so they are read from
// the packs rather than written here (FR-JUR-004: core names no statutory scheme).
const claimKinds = [...new Set(Object.values(PACKS).map((p) => p.claimTax?.kind).filter((k): k is string => !!k && /^[a-z]+$/.test(k)))];
export const MODULE_ROUTES: Record<ModuleKey, RegExp> = {
  claims: new RegExp(`^/(${['reimbursements', ...claimKinds].join('|')})(/|$)`),
  overtime: /^\/(overtime-requests|comp-off-requests)(\/|$)/,
  documents: /^\/(documents|letter-templates)(\/|$)|^\/employees\/[^/]+\/(documents|document-types|letters)(\/|$)/,
  announcements: /^\/(announcements|policies)(\/|$)/,
  imports: /^\/imports(\/|$)/,
  reports: /^\/reports(\/|$)/,
  assets: /^\/(assets|me\/assets)(\/|$)|^\/employees\/[^/]+\/assets(\/|$)/,
  training: /^\/(training-programs|training-enrollments|me\/training)(\/|$)/,
  performance: /^\/(performance-cycles|performance-reviews)(\/|$)/,
  recruitment: /^\/(job-openings|applications|interviews|offers|me\/interviews)(\/|$)/,
};

let cache: { at: number; value: Record<ModuleKey, boolean> } | null = null;
export async function enabledModules(): Promise<Record<ModuleKey, boolean>> {
  if (cache && Date.now() - cache.at < 15_000) return cache.value;
  const value = await getSetting<Record<ModuleKey, boolean>>('platform.modules');
  cache = { at: Date.now(), value };
  return value;
}
/** Settings writes call this so a switch takes effect at once on this instance (others within 15 s). */
export function resetModuleCache() { cache = null; }

export async function moduleGate(req: Request, _res: Response, next: NextFunction) {
  const hit = (Object.keys(MODULE_ROUTES) as ModuleKey[]).find((k) => MODULE_ROUTES[k].test(req.path));
  if (hit && !(await enabledModules())[hit]) throw new AppError(404, 'MODULE_DISABLED', `The ${hit} module is switched off`);
  next();
}
