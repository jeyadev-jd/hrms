import { Router } from 'express';
import { bankDetails, bankInput } from './bank-details';
import { z } from 'zod';
import { listPageQuery, pageArgs, pageResult } from '../../lib/pagination';
import { prisma, withTx } from '../../lib/prisma';
import { parse, reqStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { notify } from '../../lib/jobs';
import { notFound } from '../../lib/errors';
import { decrypt, encrypt, blindIndex } from '../../lib/crypto';
import { permit } from '../../middleware/core';
import { idempotent } from '../../middleware/idempotency';
import { registerApprovalHandler, startApproval } from '../approvals/approvals.service';
import { employeeScopeWhere } from '../rbac/rbac.service';

/** FR-EMP-006: sensitive self-service edits become profile change requests that go through approval. */
export const profileChangeRouter = Router();

const change = z.discriminatedUnion('field', [
  z.object({ field: z.literal('legalName'), value: z.object({ firstName: reqStr(80), lastName: z.string().trim().max(80).optional() }).strict() }).strict(),
  z.object({ field: z.literal('panNumber'), value: z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/) }).strict(),
  z.object({ field: z.literal('aadhaarNumber'), value: z.string().regex(/^\d{12}$/) }).strict(),
  z.object({ field: z.literal('bankAccount'), value: bankInput }).strict(),
]);

profileChangeRouter.post('/me/profile-change-requests', permit('employees:update'), idempotent, async (req, res) => {
  const b = parse(change, req.body);
  const employeeId = req.auth!.employeeId;
  if (!employeeId) throw notFound('Employee record');
  const r = await withTx(async (tx) => {
    const value = b.field === 'bankAccount' ? await bankDetails(tx, employeeId, b.value) : b.value;
    const row = await tx.profileChangeRequest.create({ data: { employeeId, field: b.field, newValue: encrypt(JSON.stringify(value)) } });
    await startApproval(tx, 'profile_change', employeeId, { profileChangeId: row.id });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'employees.profile_change', entityId: row.publicId, newValue: { field: b.field } });
    return row;
  });
  res.status(201).json({ id: r.publicId, field: r.field, status: r.status });
});

profileChangeRouter.get('/me/profile-change-requests', async (req, res) => {
  const rows = await prisma.profileChangeRequest.findMany({ where: { employeeId: req.auth!.employeeId ?? -1n }, orderBy: { id: 'desc' }, take: 50 });
  res.json({ items: rows.map((r) => ({ id: r.publicId, field: r.field, status: r.status, createdAt: r.createdAt })) });
});

/** N-01: HR list of profile change requests in scope. Values stay encrypted; only the field name is shown. */
profileChangeRouter.get('/profile-change-requests', permit('employee_sensitive:update'), async (req, res) => {
  const q = parse(z.object({ ...listPageQuery, status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional() }).strict(), req.query);
  const scope = await employeeScopeWhere(req.auth!, 'employee_sensitive:update');
  const where = { status: q.status, employee: scope };
  const [rows, total] = await Promise.all([prisma.profileChangeRequest.findMany({
    where, orderBy: { id: 'desc' }, ...pageArgs(q),
    include: { employee: { select: { publicId: true, employeeCode: true, firstName: true, lastName: true } } },
  }), prisma.profileChangeRequest.count({ where })]);
  res.json(pageResult(rows.map((r) => ({
    id: r.publicId, field: r.field, status: r.status, createdAt: r.createdAt,
    employee: { id: r.employee.publicId, code: r.employee.employeeCode, name: [r.employee.firstName, r.employee.lastName].filter(Boolean).join(' ') },
  })), total, q));
});

registerApprovalHandler('profile_change', {
  permission: 'employee_sensitive:update',
  async describe(tx, a) {
    const r = await tx.profileChangeRequest.findUnique({ where: { id: a.profileChangeId! }, include: { employee: { select: { firstName: true, employeeCode: true } } } });
    return { title: `${r?.employee.firstName} (${r?.employee.employeeCode}) requests a ${r?.field} change`, link: '/approvals' };
  },
  async onApproved(tx, a, ctx, m) {
    const r = await tx.profileChangeRequest.findUniqueOrThrow({ where: { id: a.profileChangeId! } });
    const v = JSON.parse(decrypt(r.newValue));
    if (r.field === 'legalName') await tx.employee.update({ where: { id: r.employeeId }, data: { firstName: v.firstName, lastName: v.lastName ?? null, version: { increment: 1 } } });
    else if (r.field === 'panNumber') await tx.employee.update({ where: { id: r.employeeId }, data: { panNumber: encrypt(v), panBidx: blindIndex('tax_id', v), version: { increment: 1 } } });
    else if (r.field === 'aadhaarNumber') await tx.employee.update({ where: { id: r.employeeId }, data: { aadhaarNumber: encrypt(v), aadhaarBidx: blindIndex('national_id', v), version: { increment: 1 } } });
    else if (r.field === 'bankAccount') {
      const bank = await bankDetails(tx, r.employeeId, parse(bankInput, v));
      await tx.bankAccount.updateMany({ where: { employeeId: r.employeeId }, data: { isPrimary: false } });
      await tx.bankAccount.create({ data: { employeeId: r.employeeId, accountNo: encrypt(bank.accountNo), accountBidx: blindIndex('bank_account', bank.accountNo), last4: bank.accountNo.slice(-4), ifsc: bank.ifsc, isPrimary: true } });
    }
    await tx.profileChangeRequest.update({ where: { id: r.id }, data: { status: 'approved' } });
    await audit(tx, ctx, m, { action: 'apply', module: 'employees.profile_change', entityId: r.publicId, newValue: { field: r.field } });
    const u = await tx.employee.findUnique({ where: { id: r.employeeId }, select: { userId: true } });
    await notify(tx, u?.userId, { type: 'profile_change', title: `Your ${r.field} change was approved` });
  },
  async onRejected(tx, a, ctx, m, comment) {
    const r = await tx.profileChangeRequest.update({ where: { id: a.profileChangeId! }, data: { status: 'rejected' } });
    await audit(tx, ctx, m, { action: 'reject', module: 'employees.profile_change', entityId: r.publicId, newValue: { comment } });
    const u = await tx.employee.findUnique({ where: { id: r.employeeId }, select: { userId: true } });
    await notify(tx, u?.userId, { type: 'profile_change', title: `Your ${r.field} change was rejected` });
  },
});
