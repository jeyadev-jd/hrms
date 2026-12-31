import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { listPageQuery, pageArgs, pageResult } from '../../lib/pagination';
import { prisma, withTx, type Tx } from '../../lib/prisma';
import { parse, idParam, optStr, reqStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { notify, notifyOnce } from '../../lib/jobs';
import { conflict, notFound, unprocessable } from '../../lib/errors';
import { mask, decrypt } from '../../lib/crypto';
import { ymd } from '../../lib/dates';
import { removeObject } from '../../lib/storage';
import { permit } from '../../middleware/core';
import { defaultEntity, employeeEntityId } from '../org/entities';
import { getPack, PACKS } from '../../packs/registry';
import { expectVersion, versionField } from '../../lib/version';

/** FR-PRV-001..006 (DPDP Act 2023): consent, access, erasure after retention, configurable retention. */
export const privacyRouter = Router();

export const NOTICE_VERSION = '2026-01';
const PURPOSES = ['geo_location', 'birthday_display', 'photo', 'marketing'] as const;
export interface Retention { employeeRecordYears: number; geoDays: number; deletedDocumentDays: number; auditYears: number }
export const DEFAULT_RETENTION: Retention = { employeeRecordYears: 0, geoDays: 365, deletedDocumentDays: 30, auditYears: 8 };
export async function retention(): Promise<Retention> {
  return { ...DEFAULT_RETENTION, ...((await prisma.setting.findUnique({ where: { key: 'privacy.retention' } }))?.value as Partial<Retention> | undefined) };
}

/**
 * S-08: years an employee's file must be kept after exit = the longest of the pack's employee-record and payroll
 * minimums and the company setting (which can lengthen, never shorten).
 */
export async function retentionFor(db: Tx | typeof prisma, employeeId: bigint, r?: Retention) {
  const company = r ?? (await retention());
  const ent = await db.legalEntity.findUniqueOrThrow({ where: { id: await employeeEntityId(db, employeeId) }, select: { packCode: true } });
  const pr = getPack(ent.packCode).retention;
  return { pack: ent.packCode, years: Math.max(pr.employeeRecordYears, pr.payrollYears, company.employeeRecordYears), verified: pr.verified };
}
const keepUntil = (lwd: Date | null, years: number) => (lwd ? new Date(lwd.getTime() + years * 365.25 * 86_400_000) : null);

const me = (req: { auth?: { employeeId: bigint | null } }) => {
  if (!req.auth?.employeeId) throw notFound('Employee record');
  return req.auth.employeeId;
};

privacyRouter.get('/me/consents', async (req, res) => {
  const employeeId = me(req);
  const rows = await prisma.consent.findMany({ where: { employeeId }, orderBy: { createdAt: 'desc' } });
  const latest = PURPOSES.map((p) => { const r = rows.find((x) => x.purpose === p); return { purpose: p, granted: r?.granted ?? false, noticeVersion: r?.noticeVersion ?? null, at: r?.createdAt ?? null }; });
  res.json({ noticeVersion: NOTICE_VERSION, items: latest, history: rows.slice(0, 50).map((r) => ({ purpose: r.purpose, granted: r.granted, at: r.createdAt })) });
});

/** Consent changes are append-only; the employee flags that gate features follow the latest record. */
privacyRouter.post('/me/consents', async (req, res) => {
  const b = parse(z.object({ purpose: z.enum(PURPOSES), granted: z.boolean() }).strict(), req.body);
  const employeeId = me(req);
  await withTx(async (tx) => {
    await tx.consent.create({ data: { employeeId, purpose: b.purpose, granted: b.granted, noticeVersion: NOTICE_VERSION } });
    if (b.purpose === 'geo_location') await tx.employee.update({ where: { id: employeeId }, data: { geoConsent: b.granted } });
    if (b.purpose === 'birthday_display') await tx.employee.update({ where: { id: employeeId }, data: { birthdayOptIn: b.granted } });
    await audit(tx, req.auth!, meta(req), { action: b.granted ? 'consent_grant' : 'consent_withdraw', module: 'privacy', entityId: b.purpose });
  });
  res.status(204).end();
});

/** FR-PRV-002: machine-readable copy of the employee's own personal data. */
privacyRouter.get('/me/data-export', async (req, res) => {
  const employeeId = me(req);
  const e = await prisma.employee.findUniqueOrThrow({
    where: { id: employeeId },
    include: { department: true, designation: true, location: true, addresses: true, emergencyContacts: true, bankAccounts: true, history: true, consents: true, documents: { where: { deletedAt: null } } },
  });
  const since = new Date(Date.now() - 2 * 365 * 86_400_000);
  const [leave, attendance, payslips] = await Promise.all([
    prisma.leaveRequest.findMany({ where: { employeeId }, include: { leaveType: true } }),
    prisma.attendanceDay.findMany({ where: { employeeId, date: { gte: since } }, orderBy: { date: 'asc' } }),
    prisma.payslip.findMany({ where: { employeeId, run: { status: { in: ['finalised', 'paid'] } } }, include: { run: true } }),
  ]);
  const safe = (v: string | null) => { if (!v) return null; try { return decrypt(v); } catch { return null; } };
  const data = {
    generatedAt: new Date().toISOString(), noticeVersion: NOTICE_VERSION,
    profile: {
      employeeCode: e.employeeCode, firstName: e.firstName, lastName: e.lastName, workEmail: e.workEmail, phone: e.phone, gender: e.gender,
      dateOfBirth: e.dateOfBirth ? ymd(e.dateOfBirth) : null, joiningDate: ymd(e.joiningDate), department: e.department?.name, designation: e.designation?.name, location: e.location?.name,
      pan: safe(e.panNumber), aadhaar: mask(safe(e.aadhaarNumber)), uan: e.uan, esiNumber: e.esiNumber,
    },
    addresses: e.addresses.map(({ line1, line2, city, state, postalCode, country, type }) => ({ type, line1, line2, city, state, postalCode, country })),
    emergencyContacts: e.emergencyContacts.map(({ name, relation, phone }) => ({ name, relation, phone })),
    bankAccounts: e.bankAccounts.map((b) => ({ last4: b.last4, ifsc: b.ifsc, primary: b.isPrimary })),
    employmentHistory: e.history.map((h) => ({ field: h.field, from: h.oldValue, to: h.newValue, effectiveFrom: ymd(h.effectiveFrom) })),
    consents: e.consents.map((c) => ({ purpose: c.purpose, granted: c.granted, at: c.createdAt })),
    documents: e.documents.map((d) => ({ type: d.type, fileName: d.fileName, uploadedAt: d.createdAt })),
    leaveRequests: leave.map((l) => ({ type: l.leaveType.code, from: ymd(l.startDate), to: ymd(l.endDate), days: Number(l.totalDays), status: l.status })),
    attendanceLast2Years: attendance.map((a) => ({ date: ymd(a.date), status: a.status, firstIn: a.firstIn, lastOut: a.lastOut, workedMinutes: a.workedMinutes })),
    payslips: payslips.map((p) => ({ period: ymd(p.run.period).slice(0, 7), gross: Number(p.gross), deductions: Number(p.deductions), net: Number(p.net) })),
  };
  await audit(prisma, req.auth!, meta(req), { action: 'data_export', module: 'privacy', entityId: e.publicId });
  res.setHeader('Content-Disposition', `attachment; filename="my-data-${e.employeeCode}.json"`);
  res.json(data);
});

privacyRouter.post('/me/data-requests', async (req, res) => {
  const b = parse(z.object({ type: z.literal('erasure'), reason: optStr(1000) }).strict(), req.body);
  const employeeId = me(req);
  const r = await withTx(async (tx) => {
    if (await tx.dataRequest.findFirst({ where: { employeeId, status: 'pending' } })) throw conflict('A request is already open');
    const row = await tx.dataRequest.create({ data: { employeeId, type: b.type, reason: b.reason } });
    const hr = await tx.userRole.findMany({ where: { role: { name: 'HR Admin' }, user: { isActive: true } }, select: { userId: true } });
    for (const u of hr) await notify(tx, u.userId, { type: 'privacy', title: 'New data erasure request', link: '/privacy' });
    await audit(tx, req.auth!, meta(req), { action: 'request', module: 'privacy', entityId: row.publicId, newValue: b });
    return row;
  });
  res.status(201).json({ id: r.publicId, status: r.status });
});

privacyRouter.get('/me/data-requests', async (req, res) => {
  const rows = await prisma.dataRequest.findMany({ where: { employeeId: me(req) }, orderBy: { createdAt: 'desc' } });
  res.json({ items: rows.map((r) => ({ id: r.publicId, type: r.type, status: r.status, decisionNote: r.decisionNote, createdAt: r.createdAt, completedAt: r.completedAt })) });
});

privacyRouter.get('/data-requests', permit('privacy:read'), async (req, res) => {
  const q = parse(z.object({ ...listPageQuery, status: z.enum(['pending', 'approved', 'rejected']).optional() }).strict(), req.query);
  const where = { status: q.status };
  const [rows, total] = await Promise.all([prisma.dataRequest.findMany({ where, orderBy: { createdAt: 'desc' }, ...pageArgs(q), include: { employee: { select: { publicId: true, employeeCode: true, firstName: true, lastName: true, lastWorkingDate: true, status: true } } } }), prisma.dataRequest.count({ where })]);
  const r = await retention();
  const per = await Promise.all(rows.map((x) => retentionFor(prisma, x.employeeId, r)));
  res.json({
    retention: r,
    ...pageResult(rows.map((x, i) => {
      const eligibleFrom = keepUntil(x.employee.lastWorkingDate, per[i].years);
      return { retentionYears: per[i].years, pack: per[i].pack, id: x.publicId, type: x.type, status: x.status, reason: x.reason, decisionNote: x.decisionNote, createdAt: x.createdAt, employee: { id: x.employee.publicId, code: x.employee.employeeCode, name: [x.employee.firstName, x.employee.lastName].filter(Boolean).join(' '), status: x.employee.status }, eligibleFrom: eligibleFrom ? ymd(eligibleFrom) : null };
    }), total, q),
  });
});

/**
 * FR-PRV-003: approve → anonymise. Only after separation plus the statutory retention period
 * (payroll and tax records: 8 years by default). Payslips stay (locked, legally required) but carry only the code.
 */
privacyRouter.post('/data-requests/:id/decide', permit('privacy:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ approve: z.boolean(), note: reqStr(1000) }).strict(), req.body);
  const r = await retention();
  const files: string[] = [];
  await withTx(async (tx) => {
    const d = await tx.dataRequest.findUnique({ where: { publicId: id }, include: { employee: true } });
    if (!d) throw notFound('Request');
    if (d.status !== 'pending') throw conflict('Request already decided');
    if (!b.approve) {
      await tx.dataRequest.update({ where: { id: d.id }, data: { status: 'rejected', decidedBy: req.auth!.userId, decisionNote: b.note, completedAt: new Date() } });
    } else {
      const e = d.employee;
      const until = keepUntil(e.lastWorkingDate, (await retentionFor(tx, e.id, r)).years);
      if (!until || until > new Date()) throw unprocessable(`Records must be kept until ${until ? ymd(until) : 'separation + retention period'}`, 'RETENTION');
      const docs = await tx.document.findMany({ where: { employeeId: e.id }, select: { storageKey: true } });
      files.push(...docs.map((x) => x.storageKey));
      await tx.document.updateMany({ where: { employeeId: e.id }, data: { deletedAt: new Date(), fileName: 'erased' } });
      await tx.employeeAddress.deleteMany({ where: { employeeId: e.id } });
      await tx.emergencyContact.deleteMany({ where: { employeeId: e.id } });
      await tx.bankAccount.deleteMany({ where: { employeeId: e.id } });
      await tx.attendanceEvent.updateMany({ where: { employeeId: e.id }, data: { geoLat: null, geoLng: null, ip: null, deviceHash: null } });
      await tx.employee.update({
        where: { id: e.id },
        data: { firstName: 'Erased', lastName: e.employeeCode, workEmail: null, phone: null, dateOfBirth: null, gender: null, panNumber: null, aadhaarNumber: null, geoConsent: false, birthdayOptIn: false, anonymisedAt: new Date() },
      });
      if (e.userId) await tx.user.update({ where: { id: e.userId }, data: { email: `erased-${e.publicId}@invalid.local`, isActive: false, mfaSecret: null } });
      await tx.dataRequest.update({ where: { id: d.id }, data: { status: 'approved', decidedBy: req.auth!.userId, decisionNote: b.note, completedAt: new Date() } });
    }
    await audit(tx, req.auth!, meta(req), { action: b.approve ? 'erase' : 'reject', module: 'privacy', entityId: id, newValue: { note: b.note } });
  });
  for (const f of files) await removeObject(f);
  res.status(204).end();
});

/** S-08: retention minimums per country pack, plus the company setting on top. */
privacyRouter.get('/privacy/retention', permit('privacy:read'), async (_req, res) => {
  const r = await retention();
  res.json({
    company: r,
    packs: Object.values(PACKS).map((p) => ({
      pack: p.code, name: p.name, version: p.version, ...p.retention,
      effectiveEmployeeRecordYears: Math.max(p.retention.employeeRecordYears, p.retention.payrollYears, r.employeeRecordYears),
    })),
  });
});

/** FR-PRV-006: nightly retention enforcement. */
export async function enforceRetention() {
  const r = await retention();
  const geoCut = new Date(Date.now() - r.geoDays * 86_400_000);
  // AS-8: in batches, so a first run over a large punch log stays inside the statement timeout.
  let geoCleared = 0;
  for (let n = 1; n > 0; geoCleared += n)
    n = await prisma.$executeRaw`UPDATE attendance_events SET geo_lat = NULL, geo_lng = NULL, ip = NULL
      WHERE id IN (SELECT id FROM attendance_events WHERE punched_at < ${geoCut} AND (geo_lat IS NOT NULL OR ip IS NOT NULL) LIMIT 5000)`;
  const docCut = new Date(Date.now() - r.deletedDocumentDays * 86_400_000);
  const gone = await prisma.document.findMany({ where: { deletedAt: { lt: docCut }, NOT: { storageKey: { startsWith: 'purged/' } } }, select: { id: true, storageKey: true } });
  let filesPurged = 0;
  for (const d of gone) {
    // Keep the key when the file could not be deleted, so the next run tries again.
    if (!await removeObject(d.storageKey).then(() => true, () => false)) continue;
    await prisma.document.update({ where: { id: d.id }, data: { storageKey: `purged/${d.id}` } });
    filesPurged++;
  }
  return { geoCleared, filesPurged };
}

// ---------- FR-PRV-007 / CR-12: personal-data breach register ----------
// The deadline to tell the regulator comes from the entity's pack (DPDP Rules 2025: 72 hours). A pack with no
// fixed deadline (UAE mainland until its regulations issue) falls back to 72 hours and says so.
const FALLBACK_HOURS = 72;
async function breachDeadline(db: Tx | typeof prisma, legalEntityId: bigint | null, detectedAt: Date) {
  const ent = legalEntityId ? await db.legalEntity.findUnique({ where: { id: legalEntityId } }) : await defaultEntity(db);
  if (!ent) throw notFound('Legal entity');
  const h = getPack(ent.packCode).retention.breachNotifyHours;
  return { entityId: ent.id, pack: ent.packCode, hours: h ?? FALLBACK_HOURS, statutory: h !== null, due: new Date(detectedAt.getTime() + (h ?? FALLBACK_HOURS) * 3_600_000) };
}
const breachOut = (b: Prisma.BreachIncidentGetPayload<{ include: { legalEntity: true } }>) => ({
  id: b.publicId, version: b.version, title: b.title, description: b.description, severity: b.severity, affectedCount: b.affectedCount,
  entity: b.legalEntity ? { code: b.legalEntity.code, name: b.legalEntity.name, pack: b.legalEntity.packCode } : null,
  detectedAt: b.detectedAt, regulatorDueAt: b.regulatorDueAt, regulatorNotifiedAt: b.regulatorNotifiedAt,
  subjectsNotifiedAt: b.subjectsNotifiedAt, status: b.status, closingNote: b.closingNote, createdAt: b.createdAt,
  overdue: !b.regulatorNotifiedAt && b.regulatorDueAt < new Date(),
});

privacyRouter.get('/privacy/breaches', permit('privacy:read'), async (req, res) => {
  const q = parse(z.object({ ...listPageQuery, status: z.enum(['open', 'notified', 'closed']).optional() }).strict(), req.query);
  const where = q.status ? { status: q.status } : {};
  const [rows, total] = await Promise.all([
    prisma.breachIncident.findMany({ where, include: { legalEntity: true }, orderBy: [{ status: 'asc' }, { regulatorDueAt: 'asc' }], ...pageArgs(q) }),
    prisma.breachIncident.count({ where }),
  ]);
  res.json(pageResult(rows.map(breachOut), total, q));
});

privacyRouter.post('/privacy/breaches', permit('privacy:update'), async (req, res) => {
  const b = parse(z.object({
    title: reqStr(200), description: reqStr(5000), severity: z.enum(['low', 'medium', 'high']),
    affectedCount: z.number().int().min(0).max(10_000_000).default(0),
    detectedAt: z.string().datetime({ offset: true }), legalEntityId: z.string().uuid().optional(),
  }).strict(), req.body);
  const detectedAt = new Date(b.detectedAt);
  if (detectedAt > new Date(Date.now() + 60_000)) throw unprocessable('Detected time cannot be in the future', 'FUTURE_DATE');
  const out = await withTx(async (tx) => {
    const ent = b.legalEntityId ? await tx.legalEntity.findUnique({ where: { publicId: b.legalEntityId } }) : null;
    if (b.legalEntityId && !ent) throw notFound('Legal entity');
    const d = await breachDeadline(tx, ent?.id ?? null, detectedAt);
    const row = await tx.breachIncident.create({
      data: { title: b.title, description: b.description, severity: b.severity, affectedCount: b.affectedCount, detectedAt, regulatorDueAt: d.due, legalEntityId: d.entityId, createdBy: req.auth!.userId },
      include: { legalEntity: true },
    });
    const hr = await tx.userRole.findMany({ where: { role: { name: { in: ['HR Admin', 'Super Admin'] } }, user: { isActive: true } }, select: { userId: true }, distinct: ['userId'] });
    for (const u of hr) await notify(tx, u.userId, { type: 'privacy', title: `Data breach logged: notify the regulator by ${d.due.toISOString().slice(0, 16).replace('T', ' ')} UTC`, link: '/privacy' });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'privacy', entityId: row.publicId, newValue: { ...b, regulatorDueAt: d.due, deadlineHours: d.hours, statutory: d.statutory } });
    return { ...breachOut(row), deadline: { hours: d.hours, statutory: d.statutory, pack: d.pack } };
  });
  res.status(201).json(out);
});

privacyRouter.patch('/privacy/breaches/:id', permit('privacy:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({
    regulatorNotified: z.literal(true).optional(), subjectsNotified: z.literal(true).optional(),
    close: z.object({ note: reqStr(2000) }).strict().optional(),
    ...versionField,
  }).strict().refine((v) => v.regulatorNotified || v.subjectsNotified || v.close, 'Nothing to change'), req.body);
  const out = await withTx(async (tx) => {
    const row = await tx.breachIncident.findUnique({ where: { publicId: id } });
    if (!row) throw notFound('Breach');
    await expectVersion(tx, 'breach_incidents', Prisma.sql`id = ${row.id}`, b.version);
    if (row.status === 'closed') throw conflict('Breach is closed');
    // A breach can only be closed once the regulator has been told.
    if (b.close && !(row.regulatorNotifiedAt || b.regulatorNotified)) throw unprocessable('Record the regulator notice before closing', 'REGULATOR_FIRST');
    const now = new Date();
    const data = {
      ...(b.regulatorNotified && !row.regulatorNotifiedAt ? { regulatorNotifiedAt: now, status: 'notified' } : {}),
      ...(b.subjectsNotified && !row.subjectsNotifiedAt ? { subjectsNotifiedAt: now } : {}),
      ...(b.close ? { status: 'closed', closingNote: b.close.note } : {}),
    };
    const upd = await tx.breachIncident.update({ where: { id: row.id }, data, include: { legalEntity: true } });
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'privacy', entityId: id, oldValue: { status: row.status }, newValue: b });
    return breachOut(upd);
  });
  res.json(out);
});

/** Hourly: remind HR about breaches whose regulator deadline is within 12 hours or past. */
export async function breachReminders() {
  const soon = new Date(Date.now() + 12 * 3_600_000);
  const due = await prisma.breachIncident.findMany({ where: { status: 'open', regulatorNotifiedAt: null, regulatorDueAt: { lte: soon } }, select: { title: true, regulatorDueAt: true } });
  if (!due.length) return { reminded: 0 };
  await withTx(async (tx) => {
    const hr = await tx.userRole.findMany({ where: { role: { name: { in: ['HR Admin', 'Super Admin'] } }, user: { isActive: true } }, select: { userId: true }, distinct: ['userId'] });
    // Checked every hour; repeat to the same person at most every 6 hours while it stays open.
    for (const u of hr) await notifyOnce(tx, u.userId, { type: 'privacy', title: `${due.length} data breach notice(s) due within 12 hours or overdue`, link: '/privacy', email: true }, 6 * 3_600_000);
  });
  return { reminded: due.length };
}
