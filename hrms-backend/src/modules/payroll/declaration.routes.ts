import express, { Router } from 'express';
import { assertClean } from '../../lib/scan';
import { DOC_TYPES, MAX_UPLOAD, putObject, removeObject, safeName, signDownload, sniff } from '../../lib/storage';
import { z } from 'zod';
import { listPageQuery, pageArgs, pageResult } from '../../lib/pagination';
import { expectVersion } from '../../lib/version';
import { Prisma } from '@prisma/client';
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

declarationRouter.get('/me/tax-declarations/:year', permit('tax_declarations:read'), async (req, res) => {
  const { year } = parse(yearParam, req.params);
  if (!req.auth!.employeeId) throw forbidden('No employee record');
  const d = await prisma.taxDeclaration.findUnique({ where: { employeeId_taxYear: { employeeId: req.auth!.employeeId, taxYear: year } }, include: inc });
  res.json({ declaration: d ? dto(d) : null, sections: Object.keys(SECTION_LIMITS), limits: SECTION_LIMITS, ...taxForms(year), currentTaxYear: currentTaxYear() });
});

/** Save and submit in one step. Only draft, rejected or approved rows can be resubmitted. */
declarationRouter.put('/me/tax-declarations/:year', permit('tax_declarations:create'), async (req, res) => {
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
    await expectVersion(tx, 'tax_declarations', Prisma.sql`employee_id = ${employeeId} AND tax_year = ${year}`, b.version);
    const data = { regime: b.regime, prevEmployerIncome: b.prevEmployerIncome, prevEmployerTds: b.prevEmployerTds, rentPaidAnnual: b.rentPaidAnnual, metroCity: b.metroCity, sections: b.sections, status: 'submitted' as const, reviewNote: null, reviewedBy: null, reviewedAt: null };
    const row = before
      ? await tx.taxDeclaration.update({ where: { id: before.id }, data: { ...data, version: { increment: 1 }, submissionNo: { increment: 1 } }, include: inc })
      : await tx.taxDeclaration.create({ data: { ...data, employeeId, taxYear: year, submissionNo: 1 }, include: inc });
    await audit(tx, req.auth!, meta(req), { action: 'submit', module: 'payroll.declaration', entityId: row.publicId, oldValue: before ?? null, newValue: b });
    return row;
  });
  res.json(dto(d));
});

declarationRouter.get('/tax-declarations', permit('tax_declarations:read'), async (req, res) => {
  const q = parse(z.object({ ...listPageQuery, status: z.enum(['draft', 'submitted', 'approved', 'rejected']).optional(), year: z.coerce.number().int().optional() }).strict(), req.query);
  const scope = await employeeScopeWhere(req.auth!, 'tax_declarations:read');
  const where = { status: q.status, taxYear: q.year, employee: scope };
  const [rows, total] = await Promise.all([prisma.taxDeclaration.findMany({ where, include: inc, orderBy: { updatedAt: 'desc' }, ...pageArgs(q) }), prisma.taxDeclaration.count({ where })]);
  res.json(pageResult(rows.map(dto), total, q));
});

declarationRouter.post('/tax-declarations/:id/:decision', permit('tax_declarations:approve'), async (req, res) => {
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

// ---------- N-08: proofs ----------
const proofDto = (d: { publicId: string; fileName: string; mime: string; size: number; meta: unknown; createdAt: Date; storageKey: string; taxProof?: { submissionNo: number } | null }) => ({
  id: d.publicId, fileName: d.fileName, mime: d.mime, size: d.size, createdAt: d.createdAt,
  section: (d.meta as { section?: string }).section ?? null, amount: (d.meta as { amount?: number }).amount ?? null,
  submissionNo: d.taxProof?.submissionNo ?? null,
  url: `/api/v1/files/${signDownload(d.storageKey, d.fileName, d.mime)}`,
});

/** Upload one proof (raw body, like documents). The declaration is created as a draft if it does not exist yet. */
declarationRouter.post('/me/tax-declarations/:year/proofs', permit('tax_declarations:create'), express.raw({ type: '*/*', limit: MAX_UPLOAD + 1 }), async (req, res) => {
  const { year } = parse(yearParam, req.params);
  const q = parse(z.object({ section: reqStr(20), amount: z.coerce.number().min(0).max(99_99_99_999.99), fileName: reqStr(200) }).strict(), req.query);
  const employeeId = req.auth!.employeeId;
  if (!employeeId) throw forbidden('No employee record');
  if (year < currentTaxYear() - 1 || year > currentTaxYear() + 1) throw unprocessable('Declarations are open for the current tax year only');
  if (!(q.section in SECTION_LIMITS) && !['HRA', 'PREV_EMPLOYER'].includes(q.section)) throw badRequest(`Unknown section ${q.section}`);
  const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const fileName = safeName(q.fileName);
  const mime = sniff(data, fileName, DOC_TYPES);
  await assertClean(data, fileName); // virus scan before anything is stored
  const key = await putObject('documents', data);
  try {
    const row = await withTx(async (tx) => {
      const decl = await tx.taxDeclaration.upsert({ where: { employeeId_taxYear: { employeeId, taxYear: year } }, create: { employeeId, taxYear: year }, update: {} });
      if (decl.status === 'approved') throw conflict('Approved declarations are locked; resubmit the declaration first');
      const d = await tx.document.create({ data: {
        employeeId, type: 'tax_proof', storageKey: key, fileName, mime, size: data.length, isSensitive: true, uploadedBy: req.auth!.userId,
        taxDeclarationId: decl.id, meta: { section: q.section, amount: q.amount },
      } });
      await tx.taxProof.create({ data: { taxDeclarationId: decl.id, documentId: d.id, section: q.section, amount: q.amount, submissionNo: decl.submissionNo } });
      await audit(tx, req.auth!, meta(req), { action: 'upload', module: 'payroll.declaration.proof', entityId: d.publicId, newValue: { year, section: q.section, amount: q.amount, size: data.length } });
      return d;
    });
    res.status(201).json(proofDto(row));
  } catch (err) {
    await removeObject(key);
    throw err;
  }
});

declarationRouter.get('/me/tax-declarations/:year/proofs', permit('tax_declarations:read'), async (req, res) => {
  const { year } = parse(yearParam, req.params);
  if (!req.auth!.employeeId) throw forbidden('No employee record');
  const rows = await prisma.document.findMany({ where: { deletedAt: null, taxDeclaration: { employeeId: req.auth!.employeeId, taxYear: year } }, orderBy: { createdAt: 'desc' } });
  res.json({ items: rows.map(proofDto) });
});

/** Reviewer view of the proofs behind one declaration (scope-checked like the review list). */
declarationRouter.get('/tax-declarations/:id/proofs', permit('tax_declarations:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const scope = await employeeScopeWhere(req.auth!, 'tax_declarations:read');
  const decl = await prisma.taxDeclaration.findFirst({ where: { publicId: id, employee: scope }, select: { id: true } });
  if (!decl) throw notFound('Declaration');
  const rows = await prisma.document.findMany({ where: { taxDeclarationId: decl.id, deletedAt: null }, orderBy: { createdAt: 'desc' } });
  res.json({ items: rows.map(proofDto) });
});
