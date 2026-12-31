import { z } from 'zod';
import { Prisma } from '@prisma/client';
import type { Tx } from '../lib/prisma';
import { audit } from '../lib/audit';
import { enqueue } from '../lib/jobs';
import { randomToken } from '../lib/crypto';
import { settingSchema, SETTING_BY_KEY } from '../lib/settings';
import { getPack, PACKS } from '../packs/registry';
import { hashPassword } from '../modules/auth/passwords';
import { createPasswordLink } from '../modules/auth/auth.service';
import { setupCore } from './setup';

const text = (max: number) => z.string().trim().min(1).max(max);
const code = text(20).regex(/^[A-Z0-9-]+$/, 'capital letters, digits and hyphens');
const timeZone = text(60).refine((v) => { try { return !!new Intl.DateTimeFormat('en', { timeZone: v }); } catch { return false; } }, 'unknown time zone');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');
const unique = <T>(key: (x: T) => string) => (rows: T[]) => new Set(rows.map(key)).size === rows.length;

export const clientConfig = z.object({
  company: z.object({ name: text(200), timeZone, financialYearStartMonth: z.number().int().min(1).max(12) }).strict(),
  entity: z.object({ code, name: text(200), pack: z.enum(Object.keys(PACKS) as [string, ...string[]]), registrations: z.record(z.string().max(60)).default({}) }).strict(),
  employeeCode: z.object({ prefix: z.string().regex(/^[A-Z]{1,6}$/), width: z.number().int().min(3).max(8) }).strict(),
  admin: z.object({ email: z.string().trim().toLowerCase().email().max(254) }).strict(),
  locations: z.array(z.object({ name: text(120), state: text(60).optional(), zone: text(40).optional(), timeZone: timeZone.optional() }).strict()).min(1).max(200).refine(unique((x) => x.name), 'names must differ'),
  departments: z.array(z.object({ code, name: text(120) }).strict()).max(200).default([]).refine(unique((x) => x.code), 'codes must differ'),
  designations: z.array(z.object({ code, name: text(120), grade: text(20).optional() }).strict()).max(500).default([]).refine(unique((x) => x.code), 'codes must differ'),
  shifts: z.array(z.object({ name: text(60), startTime: hhmm, endTime: hhmm, breakMinutes: z.number().int().min(0).max(240).default(0), graceMinutes: z.number().int().min(0).max(120).default(0) }).strict()).max(50).default([]).refine(unique((x) => x.name), 'names must differ'),
  leaveTypes: z.array(z.object({ code, name: text(60), annualQuota: z.number().min(0).max(365), carryForwardLimit: z.number().min(0).max(365).default(0), accrual: z.enum(['yearly', 'monthly']).default('yearly'), encashable: z.boolean().default(false) }).strict()).max(50).default([]).refine(unique((x) => x.code), 'codes must differ'),
}).strict();
export type ClientConfig = z.infer<typeof clientConfig>;

export class BootstrapError extends Error {}

/**
 * Sets up a new client in one transaction: shared setup, company, legal entity, locations and the first Super Admin,
 * who gets a one-time link to choose a password. No password is ever created, printed or stored.
 *
 * Run again with the same file, it adds what is missing and changes nothing else. It refuses a database that belongs
 * to another company or that has demo data. A new link is sent only while the admin has not set a password.
 */
export async function bootstrapClient(tx: Tx, c: ClientConfig, opts: { printLink: boolean }) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hrms-bootstrap'))`;
  const pack = getPack(c.entity.pack);
  const created: Record<string, number> = {};
  const count = (k: string, isNew: boolean) => { created[k] = (created[k] ?? 0) + (isNew ? 1 : 0); };

  const entities = await tx.legalEntity.findMany({ orderBy: { id: 'asc' } });
  const placeholder = entities.length === 1 && entities[0].code === 'DEFAULT' ? entities[0] : null;
  const existing = entities.find((e) => e.code === c.entity.code);
  if (!existing && !placeholder && entities.length) throw new BootstrapError(`this database already belongs to ${entities.map((e) => e.code).join(', ')}`);
  if (existing && existing.packCode !== c.entity.pack) throw new BootstrapError(`${existing.code} already uses pack ${existing.packCode}; change it in Settings, not here`);
  if (!existing && (await tx.employee.count() || await tx.user.count())) throw new BootstrapError('this database already has people in it (demo data?); use an empty one');

  const superAdmins = await tx.user.findMany({ where: { roles: { some: { role: { name: 'Super Admin' } } } }, select: { email: true } });
  if (superAdmins.length && !superAdmins.some((u) => u.email === c.admin.email)) throw new BootstrapError('a different Super Admin already exists; add further admins in the app');

  await setupCore(tx, pack);

  const entityId = existing?.id ?? (await (() => {
    const data = {
      code: c.entity.code, name: c.entity.name, country: pack.country, packCode: pack.code, currency: pack.currency, locale: pack.locale,
      timeZone: c.company.timeZone, weekendDays: pack.defaultWeekend, registrations: c.entity.registrations,
    };
    return placeholder ? tx.legalEntity.update({ where: { id: placeholder.id }, data }) : tx.legalEntity.create({ data });
  })()).id;
  count('entity', !existing);

  const settings: Record<string, Record<string, unknown>> = {
    'company.profile': { ...c.company },
    'employee.codePattern': { ...c.employeeCode },
  };
  for (const [key, value] of Object.entries(settings)) {
    const row = await tx.setting.findUnique({ where: { key } });
    if (!row) await tx.setting.create({ data: { key, value: settingSchema(SETTING_BY_KEY.get(key)!).parse(value) as Prisma.InputJsonValue } });
    count('settings', !row);
  }
  for (const l of c.locations) {
    const row = await tx.location.findUnique({ where: { name: l.name } });
    if (!row) await tx.location.create({ data: { ...l, timeZone: l.timeZone ?? c.company.timeZone, legalEntityId: entityId } });
    count('locations', !row);
  }
  for (const d of c.departments) { const row = await tx.department.findUnique({ where: { code: d.code } }); if (!row) await tx.department.create({ data: d }); count('departments', !row); }
  for (const d of c.designations) { const row = await tx.designation.findUnique({ where: { code: d.code } }); if (!row) await tx.designation.create({ data: d }); count('designations', !row); }
  for (const s of c.shifts) { const row = await tx.shift.findUnique({ where: { name: s.name } }); if (!row) await tx.shift.create({ data: { ...s, crossesMidnight: s.endTime <= s.startTime } }); count('shifts', !row); }
  for (const t of c.leaveTypes) { const row = await tx.leaveType.findUnique({ where: { code: t.code } }); if (!row) await tx.leaveType.create({ data: t }); count('leaveTypes', !row); }

  let admin = await tx.user.findUnique({ where: { email: c.admin.email } });
  if (admin && !superAdmins.length) throw new BootstrapError('the admin address already has a login without the Super Admin role');
  count('admin', !admin);
  if (!admin) {
    const role = await tx.role.findUniqueOrThrow({ where: { name: 'Super Admin' } });
    admin = await tx.user.create({ data: { email: c.admin.email, passwordHash: await hashPassword(randomToken()), mustChangePassword: true, roles: { create: { roleId: role.id } } } });
  }
  let link: string | null = null;
  const invited = admin.isActive && admin.mustChangePassword;
  if (invited) {
    await tx.passwordResetToken.updateMany({ where: { userId: admin.id, usedAt: null }, data: { usedAt: new Date() } });
    if (opts.printLink) link = (await createPasswordLink(tx, admin.id, 'invite')).url;
    else await enqueue(tx, 'auth.link', { userId: admin.id.toString(), kind: 'invite' });
  }
  await audit(tx, null, null, { action: 'bootstrap', module: 'provisioning', entityId: c.entity.code, newValue: { pack: pack.code, created, invited } });
  return { created, invited, link };
}
