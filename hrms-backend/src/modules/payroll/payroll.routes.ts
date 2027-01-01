import { Router } from 'express';
import { employeeEntityId, jurisdictionOf, packCodeFor, regularRunFor } from '../org/entities';
import { createArrears } from './arrears';
import { getPack } from '../../packs/registry';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma, withTx } from '../../lib/prisma';
import { parse, idParam, reqStr, optStr, ymdStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { toDate, ymd } from '../../lib/dates';
import { listPageQuery, pageArgs, pageQuery, pageResult } from '../../lib/pagination';
import { permit } from '../../middleware/core';
import { idempotent } from '../../middleware/idempotency';
import { assertEmployeeInScope, can, employeeScopeWhere } from '../rbac/rbac.service';
import { runPack } from '../../packs/engine';
import { DEFAULT_RATES, effectivePtSlabs, ptOverlap, ratesFor } from './statutory';
import { BUILT_IN_REGIMES, slabError } from './tds';
import * as svc from './payroll.service';
import { evaluateFormula, formulaRefs, FormulaError } from '../../lib/formula';
import { expectVersion, versionField } from '../../lib/version';
import { recordRevision } from '../../lib/revisions';

export const payrollRouter = Router();
const money = z.number().min(0).max(99_99_99_999.99);
const periodStr = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'expected YYYY-MM').transform((s) => `${s}-01`);

// ---------- salary components (FR-PAY-001) ----------
const compBody = z.object({
  code: reqStr(20).regex(/^[A-Z0-9_]+$/i), name: reqStr(80), kind: z.enum(['earning', 'deduction']),
  calc: z.enum(['fixed', 'percent_of_basic', 'balance', 'formula']).default('fixed'), percent: z.number().min(0).max(100).optional(),
  formula: z.string().trim().min(1).max(200).nullable().optional(),
  isTaxable: z.boolean().default(true), isPfWage: z.boolean().default(false), isEsiWage: z.boolean().default(true), sortOrder: z.number().int().min(0).max(999).default(0),
}).strict();
const compDto = (c: Prisma.SalaryComponentGetPayload<object>) => ({ id: c.publicId, version: c.version, code: c.code, name: c.name, kind: c.kind, calc: c.calc, formula: c.formula, percent: c.percent ? Number(c.percent) : null, isTaxable: c.isTaxable, isPfWage: c.isPfWage, isEsiWage: c.isEsiWage, sortOrder: c.sortOrder, isActive: c.isActive });

payrollRouter.get('/salary-components', permit('payroll_config:read', 'salary_structures:read'), async (_req, res) => {
  res.json({ items: (await prisma.salaryComponent.findMany({ orderBy: { sortOrder: 'asc' } })).map(compDto) });
});
// FR-CFG-003: variables a component formula may read besides other components' codes.
const FORMULA_VARS = ['CTC', 'CTC_M'];
type Comp = { code: string; kind: string; calc: string; formula: string | null; percent: Prisma.Decimal | number | null; sortOrder: number; isActive: boolean };

/** A formula may read the variables and earlier components (lower sort order); no cycles, nothing unknown. */
function checkFormula(code: string, formula: string, sortOrder: number, comps: Comp[]) {
  let refs: string[];
  try { refs = formulaRefs(formula); } catch (e) { throw badRequest(`Formula: ${(e as Error).message}`); }
  const earlier = new Map(comps.filter((c) => c.isActive && c.code !== code && c.sortOrder < sortOrder).map((c) => [c.code, c]));
  for (const n of refs) {
    if (FORMULA_VARS.includes(n)) continue;
    if (n === code) throw badRequest('Formula: a component cannot refer to itself');
    if (!earlier.has(n)) throw badRequest(`Formula: "${n}" is not a variable (CTC, CTC_M) or an active component earlier in the order`);
    const ref = earlier.get(n)!;
    if (ref.calc !== 'formula' && ref.calc !== 'percent_of_basic')
      throw badRequest(`Formula: ${n} is entered per employee (no rule), so a formula cannot use it. Give ${n} a formula first.`);
  }
}

/** Monthly lines from CTC using each active earning component's rule, in sort order. Fixed components need an amount, so they are skipped. */
export function linesFromFormulas(comps: Comp[], ctcAnnual: number) {
  const vars: Record<string, number> = { CTC: ctcAnnual, CTC_M: ctcAnnual / 12 };
  const lines: { code: string; monthly: number }[] = [];
  const earn = comps.filter((c) => c.isActive && c.kind === 'earning').sort((a, b) => a.sortOrder - b.sortOrder);
  const balance = earn.filter((c) => c.calc === 'balance');
  if (balance.length > 1) throw badRequest('Only one component may take the balance');
  for (const c of earn) {
    let v: number | null = null;
    try {
      if (c.calc === 'formula' && c.formula) v = evaluateFormula(c.formula, vars);
      else if (c.calc === 'percent_of_basic' && c.percent != null) v = ((vars.BASIC ?? 0) * Number(c.percent)) / 100;
    } catch (e) { if (e instanceof FormulaError) throw badRequest(`${c.code}: ${e.message}`); throw e; }
    if (v === null) continue;
    v = Math.round(v * 100) / 100;
    if (v < 0) throw badRequest(`${c.code} comes out negative (${v})`);
    vars[c.code] = v; lines.push({ code: c.code, monthly: v });
  }
  if (balance[0]) {
    const rest = Math.round((vars.CTC_M - lines.reduce((x, l) => x + l.monthly, 0)) * 100) / 100;
    if (rest < 0) throw badRequest(`The components add up to more than CTC / 12 (over by ${-rest})`);
    lines.push({ code: balance[0].code, monthly: rest });
  }
  if (!lines.length) throw badRequest('No component has a formula, percentage or balance rule');
  return lines;
}

payrollRouter.post('/salary-components/preview', permit('payroll_config:read', 'salary_structures:read'), async (req, res) => {
  const b = parse(z.object({ ctcAnnual: z.number().positive().max(1e9) }).strict(), req.body);
  const lines = linesFromFormulas(await prisma.salaryComponent.findMany(), b.ctcAnnual);
  res.json({ lines, monthlyTotal: Math.round(lines.reduce((x, l) => x + l.monthly, 0) * 100) / 100 });
});

payrollRouter.patch('/salary-components/:id', permit('payroll_config:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({
    name: reqStr(80).optional(), calc: compBody.shape.calc.optional(), percent: z.number().min(0).max(100).nullable().optional(),
    formula: z.string().trim().min(1).max(200).nullable().optional(), sortOrder: z.number().int().min(0).max(999).optional(), isActive: z.boolean().optional(),
    ...versionField,
  }).strict(), req.body);
  const c = await withTx(async (tx) => {
    const old = await tx.salaryComponent.findUnique({ where: { publicId: id } });
    if (!old) throw notFound('Salary component');
    await expectVersion(tx, 'salary_components', Prisma.sql`id = ${old.id}`, b.version);
    const next = { ...old, ...b };
    if (next.calc === 'formula' && !next.formula) throw badRequest('A formula component needs a formula');
    // Re-check every formula against the setup after this change (this one, and any that read this component).
    const after = (await tx.salaryComponent.findMany()).map((c) => (c.id === old.id ? { ...next, formula: next.calc === 'formula' ? next.formula : null } : c));
    for (const c of after) if (c.isActive && c.calc === 'formula' && c.formula) {
      try { checkFormula(c.code, c.formula, c.sortOrder, after); } catch (e) {
        throw c.code === old.code ? e : badRequest(`${c.code} uses ${old.code} in its formula; change ${c.code} first (${(e as Error).message.replace(/^Formula: /, '')})`);
      }
    }
    const row = await tx.salaryComponent.update({ where: { id: old.id }, data: { ...b, formula: next.calc === 'formula' ? next.formula : null } });
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'payroll.component', entityId: row.publicId, oldValue: compDto(old), newValue: b });
    return row;
  });
  res.json(compDto(c));
});

payrollRouter.post('/salary-components', permit('payroll_config:create'), async (req, res) => {
  const b = parse(compBody, req.body);
  if (b.calc === 'formula') {
    if (!b.formula) throw badRequest('A formula component needs a formula');
    checkFormula(b.code.toUpperCase(), b.formula, b.sortOrder, await prisma.salaryComponent.findMany());
  } else b.formula = null;
  const c = await withTx(async (tx) => {
    const row = await tx.salaryComponent.create({ data: { ...b, code: b.code.toUpperCase() } });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'payroll.component', entityId: row.publicId, newValue: b });
    return row;
  });
  res.status(201).json(compDto(c));
});

// ---------- statutory configuration (FR-PAY-003) ----------
payrollRouter.get('/payroll/statutory', permit('payroll_config:read'), async (req, res) => {
  const q = parse(z.object({ period: periodStr.optional() }).strict(), req.query);
  const today = ymd(new Date());
  const [rates, pt, tax] = await Promise.all([
    ratesFor(q.period ?? `${today.slice(0, 7)}-01`),
    // JD-10: the editor shows today's rules. A requested payroll month uses its closing date.
    effectivePtSlabs(q.period ? svc.monthBounds(q.period).end : toDate(today)),
    prisma.taxSlabConfig.findMany({ orderBy: [{ fyStartYear: 'desc' }, { regime: 'asc' }] }),
  ]);
  res.json({
    rates, defaults: DEFAULT_RATES,
    ptSlabs: pt.map((s) => ({ state: s.state, minSalary: Number(s.minSalary), maxSalary: s.maxSalary ? Number(s.maxSalary) : null, amount: Number(s.amount), month: s.month, gender: s.gender })),
    taxSlabs: tax.length ? tax.map((t) => ({ fyStartYear: t.fyStartYear, regime: t.regime, standardDeduction: Number(t.standardDeduction), rebateLimit: Number(t.rebateLimit), rebateMax: Number(t.rebateMax), cessRate: Number(t.cessRate), slabs: t.slabs })) : BUILT_IN_REGIMES,
  });
});

payrollRouter.put('/payroll/statutory/rates', permit('payroll_config:update'), async (req, res) => {
  const b = parse(z.object({
    validFrom: ymdStr, notes: optStr(300),
    rates: z.object({
      pfWageCeiling: money, pfEmployeeRate: z.number().min(0).max(1), pfEmployerRate: z.number().min(0).max(1), epsRate: z.number().min(0).max(1),
      pfOnActualWage: z.boolean(), edliRate: z.number().min(0).max(1), edliAdminRate: z.number().min(0).max(1), pfAdminRate: z.number().min(0).max(1),
      esiWageThreshold: money, esiEmployeeRate: z.number().min(0).max(1), esiEmployerRate: z.number().min(0).max(1), esiDailyExemption: money,
    }).strict().partial(),
  }).strict(), req.body);
  await withTx(async (tx) => {
    const before = await tx.statutoryConfig.findUnique({ where: { validFrom: toDate(b.validFrom) } });
    await tx.statutoryConfig.upsert({ where: { validFrom: toDate(b.validFrom) }, create: { validFrom: toDate(b.validFrom), rates: b.rates, notes: b.notes }, update: { rates: b.rates, notes: b.notes } });
    await recordRevision(tx, 'statutory_rates', b.validFrom, b.rates, toDate(b.validFrom), req.auth!.userId); // D-06
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'payroll.statutory', entityId: b.validFrom, oldValue: before?.rates ?? null, newValue: b.rates });
  });
  res.status(204).end();
});

payrollRouter.put('/payroll/statutory/pt/:state', permit('payroll_config:update'), async (req, res) => {
  const { state } = parse(z.object({ state: reqStr(60) }).strict(), req.params);
  const slabs = parse(z.array(z.object({ minSalary: money, maxSalary: money.nullable(), amount: money, month: z.number().int().min(1).max(12).nullable().default(null), gender: optStr(20) }).strict()).max(50), req.body);
  const overlap = ptOverlap(slabs.map((x) => ({ ...x, state }))); // D31
  if (overlap) throw badRequest(overlap);
  // D-06: slabs are versioned by valid_from. Today's date (or ?validFrom=) starts a new version;
  // slabs already used by a finalised run cannot be edited (DB trigger), only superseded.
  const { validFrom } = parse(z.object({ validFrom: ymdStr.optional() }).strict(), req.query);
  const vf = toDate(validFrom ?? ymd(new Date()));
  await withTx(async (tx) => {
    const before = await tx.ptSlab.findMany({ where: { state, validFrom: vf } });
    await tx.ptSlab.deleteMany({ where: { state, validFrom: vf } });
    await tx.ptSlab.createMany({ data: slabs.map((s) => ({ ...s, state, validFrom: vf })) });
    await recordRevision(tx, 'pt_slabs', `${state}:${ymd(vf)}`, slabs, vf, req.auth!.userId); // D-06
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'payroll.pt', entityId: state, oldValue: before, newValue: slabs });
  });
  res.status(204).end();
});

payrollRouter.put('/payroll/statutory/tax/:fy/:regime', permit('payroll_config:update'), async (req, res) => {
  const p = parse(z.object({ fy: z.coerce.number().int().min(2020).max(2100), regime: z.enum(['old', 'new']) }).strict(), req.params);
  const b = parse(z.object({ standardDeduction: money, rebateLimit: money, rebateMax: money, cessRate: z.number().min(0).max(0.2), slabs: z.array(z.object({ upTo: money.nullable(), rate: z.number().min(0).max(1) }).strict()).min(1).max(15) }).strict(), req.body);
  const err = slabError(b.slabs);
  if (err) throw badRequest(err);
  await withTx(async (tx) => {
    const key = { fyStartYear_regime: { fyStartYear: p.fy, regime: p.regime } };
    const before = await tx.taxSlabConfig.findUnique({ where: key });
    await tx.taxSlabConfig.upsert({ where: key, create: { fyStartYear: p.fy, regime: p.regime, ...b, slabs: b.slabs }, update: { ...b, slabs: b.slabs } });
    await recordRevision(tx, 'tax_slabs', `${p.fy}:${p.regime}`, b, toDate(`${p.fy}-04-01`), req.auth!.userId); // D-06
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'payroll.tax_slabs', entityId: `${p.fy}:${p.regime}`, oldValue: before, newValue: b });
  });
  res.status(204).end();
});

// ---------- salary structures (FR-PAY-002) ----------
type SS = Prisma.SalaryStructureGetPayload<{ include: { lines: { include: { component: true } } } }>;
const ssDto = (s: SS) => ({
  id: s.publicId, effectiveFrom: ymd(s.effectiveFrom), effectiveTo: s.effectiveTo ? ymd(s.effectiveTo) : null, ctcAnnual: Number(s.ctcAnnual),
  taxRegime: s.taxRegime, pfApplicable: s.pfApplicable, esiApplicable: s.esiApplicable, ptApplicable: s.ptApplicable, declaredDeductions: Number(s.declaredDeductions),
  lines: s.lines.sort((a, b) => a.component.sortOrder - b.component.sortOrder).map((l) => ({ code: l.component.code, name: l.component.name, monthly: Number(l.monthlyAmount) })),
  monthlyGross: s.lines.filter((l) => l.component.kind === 'earning').reduce((x, l) => x + Number(l.monthlyAmount), 0),
});

payrollRouter.get('/employees/:id/salary-structures', permit('salary_structures:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const e = await prisma.employee.findUnique({ where: { publicId: id }, select: { id: true } });
  if (!e) throw notFound('Employee');
  await assertEmployeeInScope(req.auth!, 'salary_structures:read', e.id);
  const rows = await prisma.salaryStructure.findMany({ where: { employeeId: e.id }, include: { lines: { include: { component: true } } }, orderBy: { effectiveFrom: 'desc' } });
  res.json({ items: rows.map(ssDto) });
});

/**
 * New revision. Lines are monthly amounts; or give ctcAnnual + basicPercent and the Indian default split is derived:
 * Basic % of gross, HRA 40/50% of Basic, Special Allowance = balance. The previous open structure is closed.
 */
payrollRouter.post('/employees/:id/salary-structures', permit('salary_structures:create'), idempotent, async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({
    effectiveFrom: ymdStr, ctcAnnual: money, taxRegime: z.enum(['old', 'new']).default('new'),
    pfApplicable: z.boolean().default(true), esiApplicable: z.boolean().default(true), ptApplicable: z.boolean().default(true), declaredDeductions: money.default(0),
    lines: z.array(z.object({ code: reqStr(20), monthly: money }).strict()).max(30).optional(),
    split: z.object({ basicPercentOfGross: z.number().min(30).max(80).default(50), hraPercentOfBasic: z.number().min(0).max(50).default(40) }).strict().optional(),
    useFormulas: z.literal(true).optional(), // FR-CFG-003: derive lines from the company's component rules
  }).strict().refine((x) => x.lines || x.split || x.useFormulas, 'lines, split or useFormulas is required'), req.body);
  if (!can(req.auth!, 'salary_structures:create', 'all')) throw forbidden();
  const e = await prisma.employee.findUnique({ where: { publicId: id }, select: { id: true, publicId: true } });
  if (!e) throw notFound('Employee');

  const s = await withTx(async (tx) => {
    const comps = await tx.salaryComponent.findMany({ where: { isActive: true } });
    const byCode = new Map(comps.map((c) => [c.code, c]));
    let lines = b.lines ?? (b.useFormulas ? linesFromFormulas(comps, b.ctcAnnual) : undefined);
    if (!lines) {
      // Derive monthly gross from CTC: employer PF (capped) is part of CTC, so gross = CTC/12 − employer PF.
      const monthlyCtc = b.ctcAnnual / 12;
      const basicGuess = (monthlyCtc * b.split!.basicPercentOfGross) / 100;
      const erPf = b.pfApplicable ? Math.round(Math.min(basicGuess, DEFAULT_RATES.pfWageCeiling) * DEFAULT_RATES.pfEmployerRate) : 0;
      const gross = Math.round(monthlyCtc - erPf);
      const basic = Math.round((gross * b.split!.basicPercentOfGross) / 100);
      const hra = Math.round((basic * b.split!.hraPercentOfBasic) / 100);
      lines = [{ code: 'BASIC', monthly: basic }, { code: 'HRA', monthly: hra }, { code: 'SPECIAL', monthly: gross - basic - hra }];
    }
    for (const l of lines) if (!byCode.has(l.code.toUpperCase())) throw notFound(`Salary component ${l.code}`);

    const from = toDate(b.effectiveFrom);
    const later = await tx.salaryStructure.findFirst({ where: { employeeId: e.id, effectiveFrom: { gte: from } } });
    if (later) throw conflict('A structure already starts on or after this date');
    await tx.salaryStructure.updateMany({ where: { employeeId: e.id, effectiveTo: null }, data: { effectiveTo: new Date(from.getTime() - 86_400_000) } });
    const row = await tx.salaryStructure.create({
      data: {
        employeeId: e.id, effectiveFrom: from, ctcAnnual: b.ctcAnnual, taxRegime: b.taxRegime, pfApplicable: b.pfApplicable, esiApplicable: b.esiApplicable,
        ptApplicable: b.ptApplicable, declaredDeductions: b.declaredDeductions, createdBy: req.auth!.userId,
        lines: { create: lines.map((l) => ({ componentId: byCode.get(l.code.toUpperCase())!.id, monthlyAmount: l.monthly })) },
      },
      include: { lines: { include: { component: true } } },
    });
    await tx.employmentHistory.create({ data: { employeeId: e.id, field: 'salary', oldValue: null, newValue: `CTC ${b.ctcAnnual}`, effectiveFrom: from, changedBy: req.auth!.userId } }); // FR-EMP-005
    const arrears = await createArrears(tx, e.id, from, row.lines, req.auth!.userId, row.publicId); // N-05
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'payroll.structure', entityId: row.publicId, newValue: { employee: id, ...b, lines, arrears } });
    return Object.assign(row, { arrears });
  });
  res.status(201).json({ ...ssDto(s), arrears: s.arrears });
});

/** What-if preview of a full month for a structure (no LOP, no YTD). */
payrollRouter.get('/salary-structures/:id/preview', permit('salary_structures:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const s = await prisma.salaryStructure.findUnique({
    where: { publicId: id },
    include: {
      lines: { include: { component: true } },
      employee: { select: {
        id: true, gender: true, nationality: true, dateOfBirth: true, joiningDate: true, employmentType: true,
        location: { select: { state: true, zone: true } },
      } },
    },
  });
  if (!s) throw notFound('Salary structure');
  const emp = s.employee;
  await assertEmployeeInScope(req.auth!, 'salary_structures:read', emp.id);

  // NK-4 / FR-JUR-003: preview the current month within the selected structure's effective range.
  const entity = await prisma.legalEntity.findUniqueOrThrow({ where: { id: await employeeEntityId(prisma, emp.id) } });
  const now = new Date();
  const date = now < s.effectiveFrom ? s.effectiveFrom : s.effectiveTo && now > s.effectiveTo ? s.effectiveTo : now;
  const period = `${ymd(date).slice(0, 7)}-01`;
  const { pack, base } = await svc.runContext(period, {}, entity);
  const { month, year, start, end, days } = svc.monthBounds(period);
  const jurisdiction = jurisdictionOf(emp);
  const employee = {
    ...jurisdiction, gender: emp.gender, joiningDate: emp.joiningDate, dateOfBirth: emp.dateOfBirth,
    employmentType: emp.employmentType, lastWorkingDate: null, leavesThisPeriod: false,
  };
  const lines = s.lines.map(({ component: c, monthlyAmount }) => ({
    code: c.code, kind: c.kind, name: c.name, monthly: Number(monthlyAmount), isTaxable: c.isTaxable,
    sortOrder: c.sortOrder, classes: pack.componentClasses(c),
  }));
  const declaredDeductions = Number(s.declaredDeductions);
  const { params } = await pack.employeeInputs(prisma, {
    preview: true, employee: { ...employee, id: emp.id }, period, month, year, start, end, base,
    structure: { taxRegime: s.taxRegime, declaredDeductions, lines: lines.filter(l => l.kind === 'earning') }, leaveToEncash: 0, leavesThisPeriod: false,
  });
  const r = runPack(pack, {
    month, year, calendarDays: days, payableDays: days, lopDays: 0, currency: pack.currency,
    structure: { lines, flags: { pfApplicable: s.pfApplicable, esiApplicable: s.esiApplicable, ptApplicable: s.ptApplicable, declaredDeductions } },
    employee, params, adjustments: [],
  }, (entity.calculatorChoices ?? {}) as Record<string, string>);
  res.json({ currency: pack.currency, gross: r.gross, deductions: r.deductions, net: r.net, employerCost: r.employerCost, lines: r.lines, statutory: r.statutory });
});

// ---------- adjustments (FR-PAY-006) ----------
payrollRouter.post('/payroll/adjustments', permit('payroll_runs:create'), idempotent, async (req, res) => {
  const b = parse(z.object({
    employeeId: z.string().uuid(), period: periodStr, kind: z.enum(['earning', 'deduction']),
    code: reqStr(20).regex(/^[A-Z0-9_]+$/i), label: reqStr(120), amount: money.refine((v) => v > 0, 'must be positive'), isTaxable: z.boolean().default(true), reason: reqStr(500, 3),
  }).strict(), req.body);
  const a = await withTx(async (tx) => {
    const e = await tx.employee.findUnique({ where: { publicId: b.employeeId }, select: { id: true } });
    if (!e) throw notFound('Employee');
    const run = await regularRunFor(tx, e.id, toDate(b.period));
    if (run && ['finalised', 'paid'].includes(run.status)) throw conflict('That month is finalised; add the correction to the next month');
    const row = await tx.payrollAdjustment.create({ data: { employeeId: e.id, period: toDate(b.period), code: b.code.toUpperCase(), label: b.label, kind: b.kind, amount: b.amount, isTaxable: b.isTaxable, reason: b.reason, createdBy: req.auth!.userId } });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'payroll.adjustment', entityId: row.publicId, newValue: b });
    return row;
  });
  res.status(201).json({ id: a.publicId, ...b });
});

/** N-05: list adjustments for a month (and optionally one employee), so payroll can review what feeds the run. */
payrollRouter.get('/payroll/adjustments', permit('payroll_runs:read'), async (req, res) => {
  const q = parse(z.object({ ...listPageQuery, period: periodStr.optional(), employeeId: z.string().uuid().optional() }).strict(), req.query);
  const where = { period: q.period ? toDate(q.period) : undefined, employee: q.employeeId ? { publicId: q.employeeId } : undefined };
  const [rows, total] = await Promise.all([prisma.payrollAdjustment.findMany({
    where,
    include: { employee: { select: { publicId: true, employeeCode: true, firstName: true, lastName: true } }, run: { select: { publicId: true, status: true } } },
    orderBy: [{ period: 'desc' }, { createdAt: 'desc' }], ...pageArgs(q),
  }), prisma.payrollAdjustment.count({ where })]);
  res.json(pageResult(rows.map((a) => ({
    id: a.publicId, period: ymd(a.period).slice(0, 7), kind: a.kind, code: a.code, label: a.label, amount: Number(a.amount), isTaxable: a.isTaxable, reason: a.reason,
    source: a.reimbursementId ? 'claim' : 'manual', run: a.run ? { id: a.run.publicId, status: a.run.status } : null,
    employee: { id: a.employee.publicId, code: a.employee.employeeCode, name: [a.employee.firstName, a.employee.lastName].filter(Boolean).join(' ') },
    createdAt: a.createdAt,
  })), total, q));
});

/** N-05: remove a manual adjustment that has not been paid yet. Claim payouts and finalised months cannot be removed. */
payrollRouter.delete('/payroll/adjustments/:id', permit('payroll_runs:delete'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  await withTx(async (tx) => {
    const a = await tx.payrollAdjustment.findUnique({ where: { publicId: id } });
    if (!a) throw notFound('Adjustment');
    if (a.reimbursementId) throw conflict('Claim payouts are removed by cancelling the claim, not here');
    const run = await regularRunFor(tx, a.employeeId, a.period);
    if (run && ['finalised', 'paid'].includes(run.status)) throw conflict('That month is finalised; add a reversing adjustment to the next month');
    await tx.payrollAdjustment.delete({ where: { id: a.id } });
    await audit(tx, req.auth!, meta(req), { action: 'delete', module: 'payroll.adjustment', entityId: id, oldValue: { code: a.code, kind: a.kind, amount: Number(a.amount), period: ymd(a.period), reason: a.reason } });
  });
  res.status(204).end();
});

// ---------- runs (FR-PAY-004..007) ----------
const runDto = (r: Prisma.PayrollRunGetPayload<object> & { legalEntity?: { publicId: string; code: string; name: string; packCode: string } | null }) => ({
  id: r.publicId, currency: r.currency, entity: r.legalEntity ? { id: r.legalEntity.publicId, code: r.legalEntity.code, name: r.legalEntity.name, pack: r.legalEntity.packCode } : null, period: ymd(r.period).slice(0, 7), kind: r.kind, reason: r.reason, dueDate: r.dueDate ? ymd(r.dueDate) : null, employeeCount: r.employeeIds.length || null,
  status: r.status, totals: r.totals, processedAt: r.processedAt, finalisedAt: r.finalisedAt, paidAt: r.paidAt, paymentRef: r.paymentRef,
});

payrollRouter.get('/payroll-runs', permit('payroll_runs:read'), async (req, res) => {
  const q = parse(z.object({ ...pageQuery }).strict(), req.query);
  const [rows, total] = await Promise.all([prisma.payrollRun.findMany({ orderBy: { period: 'desc' }, include: { legalEntity: { select: { publicId: true, code: true, name: true, packCode: true } } }, ...pageArgs(q) }), prisma.payrollRun.count()]);
  res.json(pageResult(rows.map(runDto), total, q));
});
payrollRouter.post('/payroll-runs', permit('payroll_runs:create'), idempotent, async (req, res) => {
  const b = parse(z.object({ period: periodStr, legalEntityId: z.string().uuid().optional() }).strict(), req.body);
  res.status(201).json(runDto(await svc.createRun(req.auth!, meta(req), b.period, b.legalEntityId)));
});
// CR-06: off-cycle final settlement / correction run for named employees.
payrollRouter.post('/payroll-runs/off-cycle', permit('payroll_runs:create'), idempotent, async (req, res) => {
  const b = parse(z.object({ employeeIds: z.array(z.string().uuid()).min(1).max(50), reason: z.enum(['final_settlement', 'correction']) }).strict(), req.body);
  res.status(201).json(runDto(await svc.createOffCycleRun(req.auth!, meta(req), [...new Set(b.employeeIds)], b.reason)));
});
payrollRouter.get('/payroll-runs/:id', permit('payroll_runs:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const r = await prisma.payrollRun.findUnique({ where: { publicId: id }, include: { legalEntity: { select: { publicId: true, code: true, name: true, packCode: true, packFrom: true, packHistory: true } } } });
  if (!r) throw notFound('Payroll run');
  res.json({ ...runDto(r), files: r.legalEntity ? getPack(packCodeFor(r.legalEntity, r.period)).files.map((f) => ({ code: f.code, label: f.label })) : [] });
});
payrollRouter.put('/payroll-runs/:id/lop', permit('payroll_runs:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ employeeId: z.string().uuid(), lopDays: z.number().min(0).max(31).refine((v) => Number.isInteger(v * 2), 'steps of 0.5').nullable(), reason: reqStr(300, 3) }).strict(), req.body);
  await withTx(async (tx) => {
    await tx.$queryRaw`SELECT id FROM payroll_runs WHERE public_id = ${id}::uuid FOR NO KEY UPDATE`;
    const r = await tx.payrollRun.findUnique({ where: { publicId: id } });
    if (!r) throw notFound('Payroll run');
    if (!['draft', 'review'].includes(r.status)) throw conflict('Run is not editable');
    const inputs = (r.inputs ?? {}) as { lop?: Record<string, number> };
    const lop = { ...(inputs.lop ?? {}) };
    const before = lop[b.employeeId] ?? null;
    if (b.lopDays === null) delete lop[b.employeeId]; else lop[b.employeeId] = b.lopDays;
    await tx.payrollRun.update({ where: { id: r.id }, data: { inputs: { ...inputs, lop } } });
    await audit(tx, req.auth!, meta(req), { action: 'lop_override', module: 'payroll.run', entityId: id, oldValue: { [b.employeeId]: before }, newValue: { [b.employeeId]: b.lopDays, reason: b.reason } });
  });
  res.status(204).end();
});
payrollRouter.post('/payroll-runs/:id/process', permit('payroll_runs:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  res.json(await svc.processRun(req.auth!, meta(req), id));
});
// JD-5: returning a complete entity to draft requires organisation-wide scope.
payrollRouter.post('/payroll-runs/:id/unlock-attendance', permit('payroll_runs:update'), async (req, res) => {
  if (!can(req.auth!, 'payroll_runs:update', 'all')) throw forbidden();
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ processedAt: z.string().datetime(), reason: z.string().trim().min(10).max(300) }).strict(), req.body);
  res.json(await svc.unlockAttendance(req.auth!, meta(req), id, b.processedAt, b.reason));
});
payrollRouter.post('/payroll-runs/:id/finalise', permit('payroll_runs:finalise'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ selfReason: optStr(500) }).strict(), req.body ?? {});
  await svc.finaliseRun(req.auth!, meta(req), id, b.selfReason ?? undefined);
  res.status(204).end();
});
payrollRouter.post('/payroll-runs/:id/mark-paid', permit('payroll_runs:mark_paid'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  // C-02: paidOn is the bank value date; defaults to today. It cannot be in the future.
  const b = parse(z.object({ paymentRef: reqStr(100), paidOn: ymdStr.optional() }).strict()
    .refine((x) => !x.paidOn || x.paidOn <= new Date().toISOString().slice(0, 10), { message: 'paidOn cannot be in the future', path: ['paidOn'] }), req.body);
  await svc.markPaid(req.auth!, meta(req), id, b.paymentRef, b.paidOn);
  res.status(204).end();
});

// ---------- payslips (FR-PAY-009, ESS) ----------
type PS = Prisma.PayslipGetPayload<{ include: { run: true; lines: true; employee: { select: { publicId: true } } } }>;
export const payslipDto = (p: PS, withLines = true) => ({
  id: p.publicId, period: ymd(p.run.period).slice(0, 7), runStatus: p.run.status, employeeId: p.employee.publicId,
  employee: (p.snapshot as { employee: Record<string, unknown> }).employee ? { ...(p.snapshot as { employee: Record<string, unknown> }).employee, bank: undefined } : null,
  days: (p.snapshot as { days: unknown }).days, gross: Number(p.gross), deductions: Number(p.deductions), net: Number(p.net), employerCost: Number(p.employerCost), currency: p.currency,
  ...(withLines ? { lines: p.lines.sort((a, b) => a.sortOrder - b.sortOrder).map((l) => ({ code: l.componentCode, name: l.componentName, kind: l.kind, amount: Number(l.amount) })) } : {}),
});
const psInclude = { run: true, lines: true, employee: { select: { publicId: true } } } as const;

payrollRouter.get('/payslips', permit('payslips:read'), async (req, res) => {
  const q = parse(z.object({ ...pageQuery, runId: z.string().uuid().optional(), employeeId: z.string().uuid().optional() }).strict(), req.query);
  const scope = await employeeScopeWhere(req.auth!, 'payslips:read');
  // Employees only ever see finalised payslips; payroll staff also see drafts.
  const seeDrafts = can(req.auth!, 'payroll_runs:read', 'all');
  const where: Prisma.PayslipWhereInput = {
    employee: { AND: [scope, q.employeeId ? { publicId: q.employeeId } : {}] },
    run: { ...(q.runId ? { publicId: q.runId } : {}), ...(seeDrafts ? {} : { status: { in: ['finalised', 'paid'] } }) },
  };
  const [rows, total] = await Promise.all([prisma.payslip.findMany({ where, include: psInclude, orderBy: [{ run: { period: 'desc' } }, { id: 'asc' }], ...pageArgs(q) }), prisma.payslip.count({ where })]);
  res.json(pageResult(rows.map((p) => payslipDto(p, false)), total, q));
});

payrollRouter.get('/payslips/:id', permit('payslips:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const p = await prisma.payslip.findUnique({ where: { publicId: id }, include: psInclude });
  if (!p) throw notFound('Payslip');
  await assertEmployeeInScope(req.auth!, 'payslips:read', p.employeeId);
  if (!['finalised', 'paid'].includes(p.run.status) && !can(req.auth!, 'payroll_runs:read', 'all')) throw notFound('Payslip');
  res.json(payslipDto(p));
});
