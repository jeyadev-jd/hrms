import { Router } from 'express';
import { defaultEntity, entityIdOf, packOf, regularRunFor } from '../org/entities';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma, withTx, type Tx } from '../../lib/prisma';
import { parse, idParam, reqStr, optStr, ymdStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { notify } from '../../lib/jobs';
import { badRequest, conflict, notFound, unprocessable } from '../../lib/errors';
import { getSetting } from '../../lib/settings';
import { toDate, ymd } from '../../lib/dates';
import { pageArgs, pageQuery, pageResult } from '../../lib/pagination';
import { permit } from '../../middleware/core';
import { idempotent } from '../../middleware/idempotency';
import { employeeScopeWhere } from '../rbac/rbac.service';
import { cancelApproval, registerApprovalHandler, startApproval } from '../approvals/approvals.service';
import { checkPrintedTax, computeGst, GST_STATE_CODES, itcBlocker, placeOfSupply, stateCodeOf, validateGstin, VALID_GST_RATES, type SupplyKind, type TaxType } from '../gst/gst';

/** Expense reimbursement backed by GST tax invoices; approved claims are paid through payroll as non-taxable earnings. */
export const reimbursementRouter = Router();

type Claim = Prisma.ReimbursementClaimGetPayload<{ include: { employee: { select: { publicId: true; firstName: true; employeeCode: true } } } }>;
const dto = (c: Claim) => ({
  id: c.publicId, employee: { id: c.employee.publicId, code: c.employee.employeeCode, name: c.employee.firstName }, category: c.category,
  billNumber: c.billNumber, billDate: ymd(c.billDate), vendorName: c.vendorName, vendorGstin: c.vendorGstin, placeOfSupply: c.placeOfSupply,
  hsnSac: c.hsnSac, taxableValue: Number(c.taxableValue), gstRate: Number(c.gstRate), taxType: c.taxType, supplyKind: c.supplyKind, buyerGstin: c.buyerGstin, itcReason: c.itcReason,
  cgst: Number(c.cgst), sgst: Number(c.sgst), igst: Number(c.igst), total: Number(c.total),
  taxKind: c.taxKind, vendorTaxId: c.vendorTaxId, taxLines: c.taxLines, currency: c.currency, itcEligible: c.itcEligible, description: c.description, status: c.status, createdAt: c.createdAt,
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
    // CR-07: what was supplied decides the place of supply; buyer GSTIN and tax lines are copied from the invoice.
    supplyKind: z.enum(['goods', 'service', 'hotel', 'restaurant']).optional(),
    buyerGstin: z.string().trim().toUpperCase().length(15).optional(),
    printedTax: z.object({ cgst: z.number().min(0), sgst: z.number().min(0), igst: z.number().min(0) }).strict().optional(),
    /** @deprecated kept for older clients; the buyer GSTIN on the invoice now decides this. */
    billedToCompanyGstin: z.boolean().optional(), description: optStr(500),
    /** FR-CLM-001: non-GST packs (UAE VAT ...): supplier tax id, rate and the tax printed on the invoice. */
    vendorTaxId: z.string().trim().max(20).optional(), taxRate: z.number().min(0).max(100).optional(), printedTaxAmount: z.number().min(0).optional(),
  }).strict(), req.body);
  if (b.billDate > ymd(new Date())) throw badRequest('Bill date cannot be in the future');
  if (!req.auth!.employeeId) throw notFound('Employee record');
  const claimPack = await employeePack(req.auth!.employeeId);
  if (claimPack.pack.claimTax && claimPack.pack.claimTax.kind !== 'gst') {
    res.status(201).json(dto(await packTaxClaim(req, b, claimPack)));
    return;
  }
  // D22: lodging is a hotel stay and food a restaurant bill unless the claimant says otherwise.
  const kind: SupplyKind = b.supplyKind ?? (b.category === 'lodging' ? 'hotel' : b.category === 'food' ? 'restaurant' : 'service');
  if (b.buyerGstin) {
    const v = validateGstin(b.buyerGstin);
    if (!v.ok) throw badRequest(`Invalid buyer GSTIN (${v.reason})`, [{ path: 'buyerGstin', message: v.reason! }]);
  }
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
    const companyGst = await getSetting<{ gstin: string; additionalGstins: string[] }>('company.gst', tx);
    const companyGstins = [companyGst.gstin, ...(companyGst.additionalGstins ?? [])].filter((g) => g && g.length === 15);
    const pos = placeOfSupply({ kind, supplierState, buyerState: b.buyerGstin?.slice(0, 2) ?? null, stated: b.placeOfSupply ?? null, employeeState: stateCodeOf(emp.location?.state) });
    const t = computeGst(b.taxableValue, b.gstRate, supplierState, pos);
    if (b.printedTax) {
      const bad = checkPrintedTax(t, b.printedTax);
      if (bad) throw badRequest(bad, [{ path: 'printedTax', message: bad }]);
      Object.assign(t, b.printedTax, { totalTax: b.printedTax.cgst + b.printedTax.sgst + b.printedTax.igst, total: Math.round((b.taxableValue + b.printedTax.cgst + b.printedTax.sgst + b.printedTax.igst) * 100) / 100 });
    }
    const blocker = itcBlocker({ category: b.category, kind, buyerGstin: b.buyerGstin ?? null, companyGstins, taxType: t.taxType, placeOfSupply: pos, gstRate: b.gstRate });
    const row = await tx.reimbursementClaim.create({
      data: {
        employeeId, category: b.category, billNumber: b.billNumber, billDate: toDate(b.billDate), vendorName: b.vendorName, vendorGstin: b.vendorGstin,
        placeOfSupply: pos, hsnSac: b.hsnSac, taxableValue: b.taxableValue, gstRate: b.gstRate, taxType: t.taxType,
        cgst: t.cgst, sgst: t.sgst, igst: t.igst, total: t.total, supplyKind: kind, buyerGstin: b.buyerGstin,
        // D23/D24: never set by the claimant; finance decides after the system checks pass.
        itcEligible: false, itcReason: blocker ?? 'Awaiting finance review', description: b.description,
        packCode: claimPack.pack.code, packVersion: claimPack.pack.version,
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

/** CR-07 / D24: the finance level owns the credit flag. Credit can only be granted when the system checks pass. */
reimbursementRouter.post('/reimbursements/:id/itc', permit('reimbursements:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ eligible: z.boolean(), reason: optStr(200) }).strict(), req.body);
  const c = await withTx(async (tx) => {
    const row = await tx.reimbursementClaim.findUnique({ where: { publicId: id } });
    if (!row) throw notFound('Claim');
    if (!['pending', 'approved'].includes(row.status)) throw conflict('Credit can be decided only before the claim is paid');
    const companyGst = await getSetting<{ gstin: string; additionalGstins: string[] }>('company.gst', tx);
    const vatLine = (row.taxLines as { rate: number }[])[0];
    const blocker = row.taxKind !== 'gst'
      ? (!row.vendorTaxId || !vatLine?.rate ? `No recoverable ${row.taxKind.toUpperCase()} on this bill` : VAT_BLOCKED.has(row.category) ? `Input ${row.taxKind.toUpperCase()} on ${row.category} is not recoverable` : null)
      : itcBlocker({ category: row.category, kind: row.supplyKind as SupplyKind, buyerGstin: row.buyerGstin, companyGstins: [companyGst.gstin, ...(companyGst.additionalGstins ?? [])].filter(Boolean), taxType: row.taxType as TaxType, placeOfSupply: row.placeOfSupply, gstRate: Number(row.gstRate) });
    if (b.eligible && blocker) throw unprocessable(blocker, 'ITC_BLOCKED');
    const out = await tx.reimbursementClaim.update({ where: { id: row.id }, data: { itcEligible: b.eligible, itcReason: b.eligible ? null : (b.reason ?? blocker ?? 'Not claimed by finance'), itcDecidedAt: new Date(), itcDecidedBy: req.auth!.userId }, include: inc });
    await audit(tx, req.auth!, meta(req), { action: 'itc_decision', module: 'reimbursements', entityId: id, oldValue: { itcEligible: row.itcEligible, itcReason: row.itcReason }, newValue: { itcEligible: out.itcEligible, itcReason: out.itcReason } });
    return out;
  });
  res.json(dto(c));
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

/** Next month whose payroll is still open for the employee's legal entity. */
export async function payoutPeriod(tx: Tx, employeeId: bigint, from = new Date()) {
  let d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  for (let i = 0; i < 12; i++) {
    const run = await regularRunFor(tx, employeeId, d);
    if (!run || ['draft', 'review'].includes(run.status)) return d;
    d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
  }
  return d;
}

registerApprovalHandler('reimbursement', {
  permission: 'reimbursements:approve',
  async describe(tx, a) {
    const c = await tx.reimbursementClaim.findUnique({ where: { id: a.reimbursementId! }, include: { employee: { select: { firstName: true } } } });
    return { title: `${c?.employee.firstName}: ${c?.category} claim Rs ${c ? Number(c.total).toFixed(2) : ''}`, link: '/reimbursements' };
  },
  async onApproved(tx, a, ctx, m) {
    const c = await tx.reimbursementClaim.update({ where: { id: a.reimbursementId! }, data: { status: 'approved' } });
    const period = await payoutPeriod(tx, c.employeeId);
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


/** Employee's legal entity and pack (FR-JUR-002). */
async function employeePack(employeeId: bigint) {
  const emp = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { legalEntityId: true, location: { select: { legalEntityId: true } } } });
  const fallback = await defaultEntity();
  const id = entityIdOf(emp, fallback.id);
  const entity = id === fallback.id ? fallback : (await prisma.legalEntity.findUniqueOrThrow({ where: { id } }));
  return { entity, pack: packOf(entity) };
}

/** UAE input VAT is not recoverable on entertainment (Cabinet Decision 52/2017 Art. 53); finance decides the rest. */
const VAT_BLOCKED = new Set(['food']);

/**
 * FR-CLM-001: claim tax through the pack interface for non-GST packs. The supplier tax id is validated by the pack,
 * the rate must be one the pack allows, and the printed tax must match the computed tax within 1 unit.
 */
async function packTaxClaim(req: Parameters<Parameters<typeof reimbursementRouter.post>[1]>[0], b: { category: string; billNumber: string; billDate: string; vendorName: string; taxableValue: number; vendorTaxId?: string; taxRate?: number; printedTaxAmount?: number; description?: string; gstRate?: number }, p: Awaited<ReturnType<typeof employeePack>>) {
  const ct = p.pack.claimTax!;
  const rate = b.taxRate ?? 0;
  if (!(ct.rates as readonly number[]).includes(rate)) throw badRequest(`${rate}% is not a ${ct.label} rate`, [{ path: 'taxRate', message: `allowed: ${ct.rates.join(', ')}` }]);
  if (b.vendorTaxId) {
    const v = ct.validateTaxId(b.vendorTaxId);
    if (!v.ok) throw badRequest(`Invalid supplier tax id (${v.reason})`, [{ path: 'vendorTaxId', message: v.reason! }]);
  } else if (rate > 0) throw badRequest(`${ct.label} can only be claimed on a bill with the supplier tax id`);
  const tax = Math.round(b.taxableValue * rate) / 100;
  if (b.printedTaxAmount !== undefined && Math.abs(b.printedTaxAmount - tax) > 1) throw badRequest(`Printed ${ct.label} ${b.printedTaxAmount} does not match ${rate}% of ${b.taxableValue}`, [{ path: 'printedTaxAmount', message: 'does not match the rate' }]);
  const amount = b.printedTaxAmount ?? tax;
  const employeeId = req.auth!.employeeId!;
  return withTx(async (tx) => {
    const blocker = !b.vendorTaxId || rate === 0 ? `No recoverable ${ct.label} on this bill` : VAT_BLOCKED.has(b.category) ? `Input ${ct.label} on ${b.category} is not recoverable` : null;
    const row = await tx.reimbursementClaim.create({
      data: {
        employeeId, category: b.category as never, billNumber: b.billNumber, billDate: toDate(b.billDate), vendorName: b.vendorName,
        taxableValue: b.taxableValue, gstRate: 0, taxType: ct.kind.toUpperCase(), total: Math.round((b.taxableValue + amount) * 100) / 100,
        taxKind: ct.kind, vendorTaxId: b.vendorTaxId, taxLines: [{ code: ct.kind.toUpperCase(), rate, amount }], currency: p.entity.currency,
        supplyKind: 'service', itcEligible: false, itcReason: blocker ?? 'Awaiting finance review', description: b.description,
        packCode: p.pack.code, packVersion: p.pack.version,
      },
      include: inc,
    });
    await startApproval(tx, 'reimbursement', employeeId, { reimbursementId: row.id }, undefined);
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'reimbursements', entityId: row.publicId, newValue: { ...b, taxKind: ct.kind, tax: amount } });
    return row;
  });
}
