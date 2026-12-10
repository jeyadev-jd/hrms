import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma, withTx, type Tx } from '../../lib/prisma';
import { parse, idParam, reqStr, optStr, ymdStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { notify } from '../../lib/jobs';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { toDate, ymd } from '../../lib/dates';
import { pageArgs, pageQuery, pageResult } from '../../lib/pagination';
import { permit } from '../../middleware/core';
import { idempotent } from '../../middleware/idempotency';
import { employeeScopeWhere } from '../rbac/rbac.service';
import { cancelApproval, registerApprovalHandler, startApproval } from '../approvals/approvals.service';
import { computeGst, GST_STATE_CODES, stateCodeOf, validateGstin, VALID_GST_RATES } from '../gst/gst';

/** Expense reimbursement backed by GST tax invoices; approved claims are paid through payroll as non-taxable earnings. */
export const reimbursementRouter = Router();

type Claim = Prisma.ReimbursementClaimGetPayload<{ include: { employee: { select: { publicId: true; firstName: true; employeeCode: true } } } }>;
const dto = (c: Claim) => ({
  id: c.publicId, employee: { id: c.employee.publicId, code: c.employee.employeeCode, name: c.employee.firstName }, category: c.category,
  billNumber: c.billNumber, billDate: ymd(c.billDate), vendorName: c.vendorName, vendorGstin: c.vendorGstin, placeOfSupply: c.placeOfSupply,
  hsnSac: c.hsnSac, taxableValue: Number(c.taxableValue), gstRate: Number(c.gstRate), taxType: c.taxType,
  cgst: Number(c.cgst), sgst: Number(c.sgst), igst: Number(c.igst), total: Number(c.total), itcEligible: c.itcEligible, description: c.description, status: c.status, createdAt: c.createdAt,
});
const inc = { employee: { select: { publicId: true, firstName: true, employeeCode: true } } } as const;

reimbursementRouter.get('/gst/state-codes', async (_req, res) => {
  res.json({ items: Object.entries(GST_STATE_CODES).map(([code, name]) => ({ code, name })) });
});
reimbursementRouter.get('/gst/validate/:gstin', async (req, res) => {
  const { gstin } = parse(z.object({ gstin: z.string().max(15) }).strict(), req.params);
  const r = validateGstin(gstin);
  res.json({ ...r, state: r.stateCode ? GST_STATE_CODES[r.stateCode] : null });
});

reimbursementRouter.post('/reimbursements', permit('reimbursements:create'), idempotent, async (req, res) => {
  const b = parse(z.object({
    category: z.enum(['travel', 'local_conveyance', 'food', 'lodging', 'internet', 'mobile', 'medical', 'fuel', 'other']),
    billNumber: reqStr(40), billDate: ymdStr, vendorName: reqStr(200),
    vendorGstin: z.string().trim().toUpperCase().length(15).optional(), placeOfSupply: z.string().regex(/^\d{2}$/).optional(),
    hsnSac: z.string().regex(/^\d{4,8}$/).optional(), taxableValue: z.number().positive().max(10_00_000),
    gstRate: z.number().refine((r) => (VALID_GST_RATES as readonly number[]).includes(r), 'not a GST rate').default(0),
    billedToCompanyGstin: z.boolean().default(false), description: optStr(500),
  }).strict(), req.body);
  if (b.billDate > ymd(new Date())) throw badRequest('Bill date cannot be in the future');
  const employeeId = req.auth!.employeeId;
  if (!employeeId) throw notFound('Employee record');

  let supplierState: string | null = null;
  if (b.vendorGstin) {
    const v = validateGstin(b.vendorGstin);
    if (!v.ok) throw badRequest(`Invalid GSTIN (${v.reason})`, [{ path: 'vendorGstin', message: v.reason! }]);
    supplierState = v.stateCode!;
  } else if (b.gstRate > 0) throw badRequest('GST can only be claimed on a bill with the supplier GSTIN');

  const c = await withTx(async (tx) => {
    const emp = await tx.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { location: { select: { state: true } } } });
    const companyGst = (await tx.setting.findUnique({ where: { key: 'company.gst' } }))?.value as { gstin?: string } | undefined;
    const pos = b.placeOfSupply ?? stateCodeOf(emp.location?.state) ?? companyGst?.gstin?.slice(0, 2) ?? supplierState;
    const t = computeGst(b.taxableValue, b.gstRate, supplierState, pos);
    const row = await tx.reimbursementClaim.create({
      data: {
        employeeId, category: b.category, billNumber: b.billNumber, billDate: toDate(b.billDate), vendorName: b.vendorName, vendorGstin: b.vendorGstin,
        placeOfSupply: pos, hsnSac: b.hsnSac, taxableValue: b.taxableValue, gstRate: b.gstRate, taxType: t.taxType,
        cgst: t.cgst, sgst: t.sgst, igst: t.igst, total: t.total, itcEligible: !!(b.billedToCompanyGstin && b.vendorGstin && companyGst?.gstin), description: b.description,
      },
      include: inc,
    });
    await startApproval(tx, 'reimbursement', employeeId, { reimbursementId: row.id }, undefined);
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'reimbursements', entityId: row.publicId, newValue: { ...b, ...t } });
    return row;
  });
  res.status(201).json(dto(c));
});

reimbursementRouter.get('/reimbursements', permit('reimbursements:read'), async (req, res) => {
  const q = parse(z.object({ ...pageQuery, status: z.enum(['pending', 'approved', 'rejected', 'cancelled', 'paid']).optional(), employeeId: z.string().uuid().optional() }).strict(), req.query);
  const scope = await employeeScopeWhere(req.auth!, 'reimbursements:read');
  const where: Prisma.ReimbursementClaimWhereInput = { status: q.status, employee: { AND: [scope, q.employeeId ? { publicId: q.employeeId } : {}] } };
  const [rows, total] = await Promise.all([prisma.reimbursementClaim.findMany({ where, include: inc, orderBy: { id: 'desc' }, ...pageArgs(q) }), prisma.reimbursementClaim.count({ where })]);
  res.json(pageResult(rows.map(dto), total, q));
});

/** GST summary for the finance team: input tax by type, ITC-eligible portion (for GSTR-3B reconciliation). */
reimbursementRouter.get('/reimbursements/gst-summary', permit('reimbursements:export'), async (req, res) => {
  const q = parse(z.object({ from: ymdStr, to: ymdStr }).strict(), req.query);
  const rows = await prisma.reimbursementClaim.groupBy({
    by: ['taxType', 'itcEligible'], where: { status: { in: ['approved', 'paid'] }, billDate: { gte: toDate(q.from), lte: toDate(q.to) } },
    _sum: { taxableValue: true, cgst: true, sgst: true, igst: true, total: true }, _count: true,
  });
  res.json({ items: rows.map((r) => ({ taxType: r.taxType, itcEligible: r.itcEligible, bills: r._count, taxableValue: Number(r._sum.taxableValue ?? 0), cgst: Number(r._sum.cgst ?? 0), sgst: Number(r._sum.sgst ?? 0), igst: Number(r._sum.igst ?? 0), total: Number(r._sum.total ?? 0) })) });
});

reimbursementRouter.post('/reimbursements/:id/cancel', permit('reimbursements:create'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  await withTx(async (tx) => {
    const c = await tx.reimbursementClaim.findUnique({ where: { publicId: id } });
    if (!c || c.employeeId !== req.auth!.employeeId) throw notFound('Claim');
    if (c.status !== 'pending') throw conflict('Only pending claims can be cancelled');
    await tx.reimbursementClaim.update({ where: { id: c.id }, data: { status: 'cancelled' } });
    await cancelApproval(tx, { reimbursementId: c.id });
    await audit(tx, req.auth!, meta(req), { action: 'cancel', module: 'reimbursements', entityId: id });
  });
  res.status(204).end();
});

/** Next month whose payroll is still open. */
export async function payoutPeriod(tx: Tx, from = new Date()) {
  let d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  for (let i = 0; i < 12; i++) {
    const run = await tx.payrollRun.findUnique({ where: { period: d } });
    if (!run || ['draft', 'review'].includes(run.status)) return d;
    d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
  }
  return d;
}

registerApprovalHandler('reimbursement', {
  permission: 'reimbursements:approve',
  async describe(a) {
    const c = await prisma.reimbursementClaim.findUnique({ where: { id: a.reimbursementId! }, include: { employee: { select: { firstName: true } } } });
    return { title: `${c?.employee.firstName}: ${c?.category} claim Rs ${c ? Number(c.total).toFixed(2) : ''}`, link: '/reimbursements' };
  },
  async onApproved(tx, a, ctx, m) {
    const c = await tx.reimbursementClaim.update({ where: { id: a.reimbursementId! }, data: { status: 'approved' } });
    const period = await payoutPeriod(tx);
    await tx.payrollAdjustment.create({
      data: { employeeId: c.employeeId, period, code: 'REIMB', label: `Reimbursement (${c.category})`, kind: 'earning', amount: c.total, isTaxable: false, reason: `Claim ${c.publicId} bill ${c.billNumber}`, reimbursementId: c.id, createdBy: ctx.userId },
    });
    await audit(tx, ctx, m, { action: 'approve', module: 'reimbursements', entityId: c.publicId, newValue: { payoutPeriod: ymd(period) } });
    const u = await tx.employee.findUnique({ where: { id: c.employeeId }, select: { userId: true } });
    await notify(tx, u?.userId, { type: 'reimbursement', title: `Your ${c.category} claim was approved; paid with ${ymd(period).slice(0, 7)} salary` });
  },
  async onRejected(tx, a, ctx, m, comment) {
    const c = await tx.reimbursementClaim.update({ where: { id: a.reimbursementId! }, data: { status: 'rejected' } });
    await audit(tx, ctx, m, { action: 'reject', module: 'reimbursements', entityId: c.publicId, newValue: { comment } });
    const u = await tx.employee.findUnique({ where: { id: c.employeeId }, select: { userId: true } });
    await notify(tx, u?.userId, { type: 'reimbursement', title: `Your ${c.category} claim was rejected` });
  },
});

