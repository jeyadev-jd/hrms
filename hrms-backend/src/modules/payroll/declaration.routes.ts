import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma, withTx } from '../../lib/prisma';
import { parse, idParam, optStr, reqStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { notify } from '../../lib/jobs';
import { badRequest, conflict, forbidden, notFound, unprocessable } from '../../lib/errors';
import { permit } from '../../middleware/core';
import { employeeScopeWhere } from '../rbac/rbac.service';
import { SECTION_LIMITS, financialYearOf, taxForms } from './tds';

/**
 * FR-PAY-011 / CR-11 (D20): employees declare regime, previous-employer income and TDS, rent for HRA and
 * old-regime deductions for a tax year; payroll approves before the figures reach TDS. Approved declarations are
 * locked; a change needs a new submission, which returns the row to "submitted".
 */
export const declarationRouter = Router();

const money = z.number().min(0).max(99_99_99_999.99);
const body = z.object({
  regime: z.enum(['old', 'new']),
  prevEmployerIncome: money.default(0), prevEmployerTds: money.default(0),
  rentPaidAnnual: money.default(0), metroCity: z.boolean().default(false),
  sections: z.record(z.string(), money).default({}),
  version: z.number().int().min(1).optional(),
}).strict();

type D = Prisma.TaxDeclarationGetPayload<{ include: { employee: { select: { publicId: true; employeeCode: true; firstName: true; lastName: true } } } }>;
const dto = (d: D) => ({
  id: d.publicId, taxYear: d.taxYear, label: taxForms(d.taxYear).yearLabel, regime: d.regime,
  prevEmployerIncome: Number(d.prevEmployerIncome), prevEmployerTds: Number(d.prevEmployerTds), rentPaidAnnual: Number(d.rentPaidAnnual), metroCity: d.metroCity,
  sections: d.sections, status: d.status, reviewNote: d.reviewNote, reviewedAt: d.reviewedAt, version: d.version, updatedAt: d.updatedAt,
  employee: { id: d.employee.publicId, code: d.employee.employeeCode, name: [d.employee.firstName, d.employee.lastName].filter(Boolean).join(' ') },
});
const inc = { employee: { select: { publicId: true, employeeCode: true, firstName: true, lastName: true } } } as const;
const currentTaxYear = () => { const n = new Date(); return financialYearOf(n.getUTCMonth() + 1, n.getUTCFullYear()); };
const yearParam = z.object({ year: z.coerce.number().int().min(2020).max(2100) }).strict();

declarationRouter.get('/me/tax-declarations/:year', permit('payslips:read'), async (req, res) => {
  const { year } = parse(yearParam, req.params);
  if (!req.auth!.employeeId) throw forbidden('No employee record');
  const d = await prisma.taxDeclaration.findUnique({ where: { employeeId_taxYear: { employeeId: req.auth!.employeeId, taxYear: year } }, include: inc });
  res.json({ declaration: d ? dto(d) : null, sections: Object.keys(SECTION_LIMITS), limits: SECTION_LIMITS, ...taxForms(year), currentTaxYear: currentTaxYear() });
});

/** Save and submit in one step. Only draft, rejected or approved rows can be resubmitted. */
declarationRouter.put('/me/tax-declarations/:year', permit('payslips:read'), async (req, res) => {
  const { year } = parse(yearParam, req.params);
  const b = parse(body, req.body);
  const employeeId = req.auth!.employeeId;
  if (!employeeId) throw forbidden('No employee record');
  if (year < currentTaxYear() - 1 || year > currentTaxYear() + 1) throw unprocessable('Declarations are open for the current tax year only');
  const unknown = Object.keys(b.sections).filter((k) => !(k in SECTION_LIMITS));
  if (unknown.length) throw badRequest(`Unknown section(s): ${unknown.join(', ')}`);
  if (b.regime === 'new' && Object.values(b.sections).some((v) => v > 0)) throw badRequest('Deductions apply to the old regime only');
  const d = await withTx(async (tx) => {
    const before = await tx.taxDeclaration.findUnique({ where: { employeeId_taxYear: { employeeId, taxYear: year } } });
    if (before && b.version !== undefined && before.version !== b.version) throw conflict('Changed by someone else; reload');
    const data = { regime: b.regime, prevEmployerIncome: b.prevEmployerIncome, prevEmployerTds: b.prevEmployerTds, rentPaidAnnual: b.rentPaidAnnual, metroCity: b.metroCity, sections: b.sections, status: 'submitted' as const, reviewNote: null, reviewedBy: null, reviewedAt: null };
    const row = before
      ? await tx.taxDeclaration.update({ where: { id: before.id }, data: { ...data, version: { increment: 1 } }, include: inc })
      : await tx.taxDeclaration.create({ data: { ...data, employeeId, taxYear: year }, include: inc });
    await audit(tx, req.auth!, meta(req), { action: 'submit', module: 'payroll.declaration', entityId: row.publicId, oldValue: before ?? null, newValue: b });
    return row;
  });
  res.json(dto(d));
});

declarationRouter.get('/tax-declarations', permit('salary_structures:update'), async (req, res) => {
  const q = parse(z.object({ status: z.enum(['draft', 'submitted', 'approved', 'rejected']).optional(), year: z.coerce.number().int().optional() }).strict(), req.query);
  const scope = await employeeScopeWhere(req.auth!, 'salary_structures:update');
  const rows = await prisma.taxDeclaration.findMany({ where: { status: q.status, taxYear: q.year, employee: scope }, include: inc, orderBy: { updatedAt: 'desc' }, take: 500 });
  res.json({ items: rows.map(dto) });
});

declarationRouter.post('/tax-declarations/:id/:decision', permit('salary_structures:update'), async (req, res) => {
  const { id } = parse(idParam, { id: req.params.id });
  const { decision } = parse(z.object({ decision: z.enum(['approve', 'reject']) }), { decision: req.params.decision });
  const b = parse(z.object({ note: decision === 'reject' ? reqStr(500, 3) : optStr(500) }).strict(), req.body ?? {});
  const d = await withTx(async (tx) => {
    const row = await tx.taxDeclaration.findUnique({ where: { publicId: id }, include: { employee: { select: { userId: true } } } });
    if (!row) throw notFound('Declaration');
    if (row.status !== 'submitted') throw conflict('Only a submitted declaration can be decided');
    const out = await tx.taxDeclaration.update({ where: { id: row.id }, data: { status: decision === 'approve' ? 'approved' : 'rejected', reviewNote: b.note ?? null, reviewedBy: req.auth!.userId, reviewedAt: new Date() }, include: inc });
    await audit(tx, req.auth!, meta(req), { action: decision, module: 'payroll.declaration', entityId: id, oldValue: { status: row.status }, newValue: { status: out.status, note: b.note ?? null } });
    await notify(tx, row.employee.userId, { type: 'tax_declaration', title: `Tax declaration ${decision === 'approve' ? 'approved' : 'returned'}`, link: '/tax-declaration' });
    return out;
  });
  res.json(dto(d));
});
