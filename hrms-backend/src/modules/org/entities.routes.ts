/**
 * FR-JUR-001/003 (review CR-02): legal entities and the jurisdiction packs they run.
 * Changing an entity's pack or registrations needs org:update at scope all; every change is audited.
 */
import { Router } from 'express';
import { z } from 'zod';
import { prisma, withTx } from '../../lib/prisma';
import { parse, idParam, reqStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit, diff } from '../../lib/audit';
import { notFound, unprocessable } from '../../lib/errors';
import { toDate, ymd } from '../../lib/dates';
import { permit } from '../../middleware/core';
import { PACKS } from '../../packs/registry';
import { Prisma } from '@prisma/client';
import { expectVersion, versionField } from '../../lib/version';
import { defaultEntity, entityIdOf } from './entities';

export const entitiesRouter = Router();

type E = Awaited<ReturnType<typeof prisma.legalEntity.findFirstOrThrow>>;
const dto = (e: E) => ({
  id: e.publicId, code: e.code, name: e.name, country: e.country, pack: e.packCode, packFrom: ymd(e.packFrom), packHistory: e.packHistory, currency: e.currency, locale: e.locale,
  timeZone: e.timeZone, weekendDays: e.weekendDays, registrations: e.registrations, calculatorChoices: e.calculatorChoices, isActive: e.isActive, version: e.version,
});
const packCode = z.string().refine((c) => c in PACKS, 'unknown pack');
const body = z.object({
  code: reqStr(20).regex(/^[A-Z0-9_-]+$/), name: reqStr(200), pack: packCode, packFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(), locale: z.string().max(20).optional(), timeZone: z.string().max(60).optional(),
  weekendDays: z.array(z.number().int().min(0).max(6)).max(3).optional(),
  registrations: z.record(z.string().max(40), z.string().max(60)).optional(),
  calculatorChoices: z.record(z.string().max(40), z.string().max(60)).optional(),
}).strict();

/** FR-PEN-003: a choice must name an alternative calculator of the entity's pack for that obligation. */
function checkChoices(pack: string, choices: Record<string, string> | undefined) {
  for (const [obligation, code] of Object.entries(choices ?? {}))
    if (!PACKS[pack].calculators.some((c) => c.obligation === obligation && c.code === code)) throw unprocessable(`${code} is not an option for ${obligation} in pack ${pack}`, 'BAD_CALCULATOR');
}

entitiesRouter.get('/packs', permit('org:read'), (_req, res) => {
  res.json({
    items: Object.values(PACKS).map((p) => ({
      code: p.code, name: p.name, country: p.country, currency: p.currency, version: p.version, defaultWeekend: p.defaultWeekend,
      settlementDue: p.settlementDue, claimTax: p.claimTax ? { kind: p.claimTax.kind, label: p.claimTax.label, rates: p.claimTax.rates } : null,
      documentTypes: p.documentTypes, files: p.files.map((f) => ({ code: f.code, label: f.label })),
      calculators: p.calculators.map((c) => ({ code: c.code, label: c.label, obligation: c.obligation ?? null, isDefault: !!c.isDefault })),
      settings: p.settings.map((s) => s.key),
    })),
  });
});

entitiesRouter.get('/legal-entities', permit('org:read'), async (_req, res) => {
  res.json({ items: (await prisma.legalEntity.findMany({ orderBy: { id: 'asc' } })).map(dto) });
});

entitiesRouter.post('/legal-entities', permit('org:create'), async (req, res) => {
  const b = parse(body, req.body);
  checkChoices(b.pack, b.calculatorChoices);
  const p = PACKS[b.pack];
  const e = await withTx(async (tx) => {
    const row = await tx.legalEntity.create({ data: {
      code: b.code, name: b.name, country: p.country, packCode: p.code, packFrom: b.packFrom ? toDate(b.packFrom) : undefined,
      currency: b.currency ?? p.currency, locale: b.locale ?? p.locale, timeZone: b.timeZone ?? (p.country === 'AE' ? 'Asia/Dubai' : 'Asia/Kolkata'),
      weekendDays: b.weekendDays ?? p.defaultWeekend, registrations: b.registrations ?? {}, calculatorChoices: b.calculatorChoices ?? {},
    } });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'org.legal_entity', entityId: row.publicId, newValue: b });
    return row;
  });
  res.status(201).json(dto(e));
});

entitiesRouter.patch('/legal-entities/:id', permit('org:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const { version, ...b } = parse(body.omit({ code: true }).partial().extend({ isActive: z.boolean().optional(), ...versionField }).strict(), req.body);
  const e = await withTx(async (tx) => {
    const before = await tx.legalEntity.findUnique({ where: { publicId: id } });
    if (!before) throw notFound('Legal entity');
    await expectVersion(tx, 'legal_entities', Prisma.sql`id = ${before.id}`, version);
    const pack = b.pack ?? before.packCode;
    checkChoices(pack, b.calculatorChoices ?? (before.calculatorChoices as Record<string, string>));
    const switching = !!b.pack && b.pack !== before.packCode;
    let history = before.packHistory as { pack: string; from: string; to: string }[];
    if (switching) {
      if (!b.packFrom) throw unprocessable('Give the date the new pack applies from (packFrom)', 'PACK_FROM_REQUIRED');
      // FR-JUR-003: a pack changes at a month boundary, after the last processed run, so no period mixes two packs.
      if (!b.packFrom.endsWith('-01')) throw unprocessable('A new pack starts on the 1st of a month', 'PACK_FROM_MONTH');
      if (b.packFrom <= ymd(before.packFrom)) throw unprocessable('The new pack must start after the current one', 'PACK_FROM_ORDER');
      const processed = await tx.payrollRun.findFirst({ where: { legalEntityId: before.id, period: { gte: toDate(b.packFrom) }, status: { not: 'draft' } } });
      if (processed) throw unprocessable('Payroll from that month is already processed under the current pack', 'PACK_FROM_PROCESSED');
      const to = new Date(toDate(b.packFrom).getTime() - 86_400_000);
      history = [{ pack: before.packCode, from: ymd(before.packFrom), to: ymd(to) }, ...history];
    } else if (b.packFrom && b.packFrom !== ymd(before.packFrom)) throw unprocessable('packFrom changes only with a new pack', 'PACK_FROM_ONLY_ON_SWITCH');
    const { pack: _p, packFrom, ...rest } = b;
    const data = { ...rest, ...(switching ? { packCode: b.pack!, country: PACKS[b.pack!].country, packFrom: toDate(packFrom!), packHistory: history } : {}) };
    const row = await tx.legalEntity.update({ where: { id: before.id }, data });
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'org.legal_entity', entityId: id, ...diff(before, data) });
    return row;
  });
  res.json(dto(e));
});

/** FR-JUR-002: the caller's own legal entity and pack, so screens can show the right currency and claim tax. */
entitiesRouter.get('/me/jurisdiction', permit('org:read'), async (req, res) => {
  const fallback = await defaultEntity();
  const emp = req.auth!.employeeId ? await prisma.employee.findUnique({ where: { id: req.auth!.employeeId }, select: { legalEntityId: true, nationality: true, location: { select: { legalEntityId: true, state: true, zone: true } } } }) : null;
  const id = emp ? entityIdOf(emp, fallback.id) : fallback.id;
  const e = id === fallback.id ? fallback : await prisma.legalEntity.findUniqueOrThrow({ where: { id } });
  const p = PACKS[e.packCode];
  res.json({ entity: { id: e.publicId, code: e.code, name: e.name }, pack: p.code, currency: e.currency, locale: e.locale, region: emp?.location?.state ?? null, zone: emp?.location?.zone ?? null, claimTax: p.claimTax ? { kind: p.claimTax.kind, label: p.claimTax.label, rates: p.claimTax.rates } : null });
});
