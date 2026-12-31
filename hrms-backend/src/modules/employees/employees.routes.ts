import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { bankDetails, bankInput } from './bank-details';
import { prisma, withTx } from '../../lib/prisma';
import { parse, idParam, reqStr, optStr, ymdStr, phone } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { forbidden, notFound } from '../../lib/errors';
import { decrypt, encrypt, mask, blindIndex } from '../../lib/crypto';
import { ymd } from '../../lib/dates';
import { pageArgs, pageQuery, pageResult } from '../../lib/pagination';
import { permit } from '../../middleware/core';
import { idempotent } from '../../middleware/idempotency';
import { assertEmployeeInScope, can, employeeScopeWhere } from '../rbac/rbac.service';
import { empInclude, employeeDto } from './employees.dto';
import * as svc from './employees.service';
import { expectVersion, versionField } from '../../lib/version';

export const employeesRouter = Router();

const pan = z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'invalid PAN');
const aadhaar = z.string().trim().regex(/^\d{12}$/, 'invalid Aadhaar');
const empBody = z.object({
  firstName: reqStr(80), lastName: optStr(80), workEmail: z.string().trim().toLowerCase().email().max(254).optional(),
  phone: phone.optional(), dateOfBirth: ymdStr.optional(), gender: optStr(20), joiningDate: ymdStr, probationEndDate: ymdStr.optional(),
  employmentType: z.enum(['full_time', 'part_time', 'contract', 'intern']).optional(),
  departmentId: z.string().uuid().nullable().optional(), designationId: z.string().uuid().nullable().optional(),
  locationId: z.string().uuid().nullable().optional(), managerId: z.string().uuid().nullable().optional(),
  statutoryIds: z.record(z.string().regex(/^[a-zA-Z0-9_]{1,40}$/), z.string().max(60)).optional(),
  legalEntityId: z.string().uuid().nullable().optional(), nationality: z.string().regex(/^[A-Z]{2}$/, 'ISO country code').nullable().optional(),
  shiftId: z.string().uuid().optional(), panNumber: pan.optional(), aadhaarNumber: aadhaar.optional(),
  employeeCode: z.string().trim().regex(/^[A-Z0-9-]{2,30}$/i).optional(),
  uan: z.string().regex(/^\d{12}$/, 'UAN is 12 digits').optional(), esiNumber: z.string().regex(/^\d{10,17}$/, 'invalid ESI IP number').optional(),
}).strict();

async function viewOpts(ctx: Express.Request['auth'], employeeId: bigint) {
  const isSelf = ctx!.employeeId === employeeId;
  const sensitive = isSelf || (can(ctx!, 'employee_sensitive:read', 'all'));
  const personal = isSelf || can(ctx!, 'employees:update', 'all') || can(ctx!, 'employee_sensitive:read', 'all');
  return { sensitive, personal };
}

// FR-DLD-001/003/004: paginated, whitelisted sort, trigram-backed search, scoped.
const SORTS = { name: 'firstName', code: 'employeeCode', joiningDate: 'joiningDate' } as const;
/**
 * FR-EMP-009: organisation chart from the manager chain, limited to what the caller may see. Returns flat nodes;
 * a node whose manager is outside the caller's scope becomes a root. Names and titles only, no personal data.
 */
employeesRouter.get('/employees/org-chart', permit('employees:read'), async (req, res) => {
  const scope = await employeeScopeWhere(req.auth!, 'employees:read');
  const rows = await prisma.employee.findMany({
    where: { AND: [scope, { deletedAt: null }, { status: { in: ['active', 'on_notice'] } }] },
    select: { id: true, publicId: true, employeeCode: true, firstName: true, lastName: true, managerId: true, designation: { select: { name: true } }, department: { select: { name: true } } },
    orderBy: { employeeCode: 'asc' }, take: 5000,
  });
  const byId = new Map(rows.map((r) => [r.id, r.publicId]));
  res.json({
    items: rows.map((r) => ({
      id: r.publicId, code: r.employeeCode, name: `${r.firstName} ${r.lastName ?? ''}`.trim(),
      designation: r.designation?.name ?? null, department: r.department?.name ?? null,
      managerId: r.managerId ? byId.get(r.managerId) ?? null : null,
    })),
  });
});

employeesRouter.get('/employees', permit('employees:read'), async (req, res) => {
  const q = parse(z.object({
    ...pageQuery, q: optStr(100), sort: z.enum(['name', 'code', 'joiningDate']).default('name'),
    status: z.enum(['active', 'on_notice', 'inactive', 'terminated']).optional(), departmentId: z.string().uuid().optional(),
    locationId: z.string().uuid().optional(),
  }).strict(), req.query);
  const scope = await employeeScopeWhere(req.auth!, 'employees:read');
  const where: Prisma.EmployeeWhereInput = {
    AND: [
      scope, { deletedAt: null },
      q.status ? { status: q.status } : {},
      q.departmentId ? { department: { publicId: q.departmentId } } : {},
      q.locationId ? { location: { publicId: q.locationId } } : {},
      q.q ? { OR: [{ firstName: { contains: q.q, mode: 'insensitive' } }, { lastName: { contains: q.q, mode: 'insensitive' } }, { employeeCode: { contains: q.q, mode: 'insensitive' } }, { workEmail: { contains: q.q, mode: 'insensitive' } }] } : {},
    ],
  };
  const [rows, total] = await Promise.all([
    prisma.employee.findMany({ where, include: empInclude, orderBy: { [SORTS[q.sort]]: q.order }, ...pageArgs(q) }),
    prisma.employee.count({ where }),
  ]);
  const items = await Promise.all(rows.map(async (e) => employeeDto(e, { ...(await viewOpts(req.auth, e.id)), sensitive: false })));
  res.json(pageResult(items, total, q));
});

// FR-ESS-005: directory without personal details, for every signed-in user.
employeesRouter.get('/directory', async (req, res) => {
  const q = parse(z.object({ ...pageQuery, q: optStr(100) }).strict(), req.query);
  const where: Prisma.EmployeeWhereInput = { deletedAt: null, status: { in: ['active', 'on_notice'] }, ...(q.q ? { OR: [{ firstName: { contains: q.q, mode: 'insensitive' } }, { lastName: { contains: q.q, mode: 'insensitive' } }] } : {}) };
  const [rows, total] = await Promise.all([
    prisma.employee.findMany({ where, select: { publicId: true, firstName: true, lastName: true, workEmail: true, designation: { select: { name: true } }, department: { select: { name: true } } }, orderBy: { firstName: 'asc' }, ...pageArgs(q) }),
    prisma.employee.count({ where }),
  ]);
  res.json(pageResult(rows.map((e) => ({ id: e.publicId, name: [e.firstName, e.lastName].filter(Boolean).join(' '), workEmail: e.workEmail, designation: e.designation?.name ?? null, department: e.department?.name ?? null })), total, q));
});

employeesRouter.post('/employees', permit('employees:create'), idempotent, async (req, res) => {
  const b = parse(empBody, req.body);
  const e = await svc.createEmployee(req.auth!, meta(req), b);
  const row = await prisma.employee.findUniqueOrThrow({ where: { id: e.id }, include: empInclude });
  res.status(201).json(employeeDto(row, { sensitive: true, personal: true }));
});

/**
 * D-08: reveal one unmasked identifier. Only `employee_sensitive:export` in scope may do this, a reason is
 * required, and every reveal is written to audit_logs (the value itself is never logged). Not cached.
 */
employeesRouter.post('/employees/:id/reveal', permit('employee_sensitive:export'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ field: z.enum(['panNumber', 'aadhaarNumber', 'bankAccount']), bankAccountId: z.string().uuid().optional(), reason: reqStr(300, 5) }).strict()
    .refine((x) => x.field !== 'bankAccount' || !!x.bankAccountId, { message: 'bankAccountId is required for bankAccount', path: ['bankAccountId'] }), req.body);
  const e = await prisma.employee.findUnique({ where: { publicId: id }, select: { id: true, deletedAt: true, panNumber: true, aadhaarNumber: true } });
  if (!e || e.deletedAt) throw notFound('Employee');
  await assertEmployeeInScope(req.auth!, 'employee_sensitive:export', e.id);
  let blob: string | null = null;
  if (b.field === 'bankAccount') {
    const acct = await prisma.bankAccount.findFirst({ where: { publicId: b.bankAccountId, employeeId: e.id }, select: { accountNo: true } });
    if (!acct) throw notFound('Bank account');
    blob = acct.accountNo;
  } else blob = e[b.field];
  if (!blob) throw notFound('Value');
  const value = decrypt(blob);
  await withTx((tx) => audit(tx, req.auth!, meta(req), { action: 'reveal', module: 'employee.sensitive', entityId: id, newValue: { field: b.field, bankAccountId: b.bankAccountId ?? null, reason: b.reason } }));
  res.set('Cache-Control', 'no-store').json({ field: b.field, value });
});

employeesRouter.get('/employees/:id', permit('employees:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const e = await prisma.employee.findUnique({ where: { publicId: id }, include: { ...empInclude, addresses: true, emergencyContacts: true, bankAccounts: true } });
  if (!e || e.deletedAt) throw notFound('Employee');
  await assertEmployeeInScope(req.auth!, 'employees:read', e.id);
  const opts = await viewOpts(req.auth, e.id);
  res.json({
    ...employeeDto(e, opts),
    ...(opts.personal ? {
      addresses: e.addresses.map((a) => ({ id: a.publicId, type: a.type, line1: a.line1, line2: a.line2, city: a.city, state: a.state, postalCode: a.postalCode, country: a.country, version: a.version })),
      emergencyContacts: e.emergencyContacts.map((c) => ({ id: c.publicId, name: c.name, relation: c.relation, phone: c.phone })),
    } : {}),
    ...(opts.sensitive ? { bankAccounts: e.bankAccounts.map((b) => ({ id: b.publicId, accountNo: mask(`0000${b.last4}`), ifsc: b.ifsc, isPrimary: b.isPrimary })) } : {}),
  });
});

const selfFields = z.object({ phone: phone.optional(), geoConsent: z.boolean().optional(), birthdayOptIn: z.boolean().optional() }).strict();
employeesRouter.patch('/employees/:id', permit('employees:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const target = await prisma.employee.findUnique({ where: { publicId: id }, select: { id: true } });
  if (!target) throw notFound('Employee');
  await assertEmployeeInScope(req.auth!, 'employees:update', target.id);
  const isHr = can(req.auth!, 'employees:update', 'all');
  const { version, ...rest } = parse(z.object({ version: z.number().int().min(1) }).passthrough(), req.body);
  // FR-VAL-002 / FR-EMP-006: non-HR callers may only touch their own permitted personal fields.
  const b = isHr
    ? parse(empBody.omit({ shiftId: true, employeeCode: true }).partial().extend({ effectiveFrom: ymdStr.optional(), geoConsent: z.boolean().optional(), birthdayOptIn: z.boolean().optional() }).strict(), rest)
    : parse(selfFields, rest);
  if (!isHr && ('panNumber' in b || 'aadhaarNumber' in b)) throw forbidden();
  const { geoConsent, birthdayOptIn, ...core } = b as typeof b & { geoConsent?: boolean; birthdayOptIn?: boolean };
  await svc.updateEmployee(req.auth!, meta(req), id, version, core);
  if (geoConsent !== undefined || birthdayOptIn !== undefined) {
    await withTx(async (tx) => {
      await tx.employee.update({ where: { id: target.id }, data: { geoConsent, birthdayOptIn } });
      await audit(tx, req.auth!, meta(req), { action: 'consent', module: 'employees', entityId: id, newValue: { geoConsent, birthdayOptIn } }); // FR-PRV-001
    });
  }
  const row = await prisma.employee.findUniqueOrThrow({ where: { id: target.id }, include: empInclude });
  res.json(employeeDto(row, await viewOpts(req.auth, target.id)));
});

employeesRouter.post('/employees/:id/separation', permit('employees:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  if (!can(req.auth!, 'employees:update', 'all')) throw forbidden();
  const b = parse(z.object({ status: z.enum(['on_notice', 'inactive', 'terminated']), lastWorkingDate: ymdStr, reason: reqStr(1000) }).strict(), req.body);
  await svc.separate(req.auth!, meta(req), id, b.status, b.lastWorkingDate, b.reason);
  res.status(204).end();
});

employeesRouter.get('/employees/:id/history', permit('employees:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const e = await prisma.employee.findUnique({ where: { publicId: id }, select: { id: true } });
  if (!e) throw notFound('Employee');
  await assertEmployeeInScope(req.auth!, 'employees:read', e.id);
  const rows = await prisma.employmentHistory.findMany({ where: { employeeId: e.id }, orderBy: { id: 'desc' }, take: 200 });
  res.json({ items: rows.map((h) => ({ field: h.field, oldValue: h.oldValue, newValue: h.newValue, effectiveFrom: ymd(h.effectiveFrom), at: h.createdAt })) });
});

// ---------- addresses / emergency contacts (FR-EMP-003) ----------
async function ownedOrHr(req: Parameters<Parameters<typeof employeesRouter.post>[1]>[0], publicId: string) {
  const e = await prisma.employee.findUnique({ where: { publicId }, select: { id: true } });
  if (!e) throw notFound('Employee');
  await assertEmployeeInScope(req.auth!, 'employees:update', e.id);
  return e.id;
}

employeesRouter.post('/employees/:id/addresses', permit('employees:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ type: z.enum(['current', 'permanent']), line1: reqStr(200), line2: optStr(200), city: reqStr(80), state: reqStr(80), postalCode: z.string().regex(/^[0-9A-Z -]{3,12}$/i), country: reqStr(60).default('India') }).strict(), req.body);
  const employeeId = await ownedOrHr(req, id);
  const a = await withTx(async (tx) => {
    const row = await tx.employeeAddress.create({ data: { ...b, employeeId } });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'employees.address', entityId: row.publicId, newValue: b });
    return row;
  });
  res.status(201).json({ id: a.publicId, ...b });
});

employeesRouter.post('/employees/:id/emergency-contacts', permit('employees:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ name: reqStr(120), relation: reqStr(40), phone }).strict(), req.body);
  const employeeId = await ownedOrHr(req, id);
  const c = await withTx(async (tx) => {
    const row = await tx.emergencyContact.create({ data: { ...b, employeeId } });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'employees.contact', entityId: row.publicId, newValue: b });
    return row;
  });
  res.status(201).json({ id: c.publicId, ...b });
});

/** Contact details tab: addresses and emergency contacts (personal view), bank accounts masked (sensitive view). */
employeesRouter.get('/employees/:id/contacts', permit('employees:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const e = await prisma.employee.findUnique({ where: { publicId: id }, select: { id: true } });
  if (!e) throw notFound('Employee');
  await assertEmployeeInScope(req.auth!, 'employees:read', e.id);
  const v = await viewOpts(req.auth, e.id);
  const [addresses, contacts, banks] = await Promise.all([
    v.personal ? prisma.employeeAddress.findMany({ where: { employeeId: e.id }, orderBy: { id: 'desc' } }) : [],
    v.personal ? prisma.emergencyContact.findMany({ where: { employeeId: e.id }, orderBy: { id: 'desc' } }) : [],
    v.sensitive ? prisma.bankAccount.findMany({ where: { employeeId: e.id }, orderBy: [{ isPrimary: 'desc' }, { id: 'desc' }] }) : [],
  ]);
  res.json({
    addresses: addresses.map((a) => ({ id: a.publicId, type: a.type, line1: a.line1, line2: a.line2, city: a.city, state: a.state, postalCode: a.postalCode, country: a.country })),
    emergencyContacts: contacts.map((c) => ({ id: c.publicId, name: c.name, relation: c.relation, phone: c.phone, version: c.version })),
    bankAccounts: banks.map((b) => ({ id: b.publicId, accountNo: `XXXX${b.last4}`, ifsc: b.ifsc, isPrimary: b.isPrimary, version: b.version })),
    canSeePersonal: v.personal, canSeeBank: v.sensitive,
  });
});

// N-04: edit one address or emergency contact (version-checked, audited, same scope as create).
const addrPatch = z.object({ type: z.enum(['current', 'permanent']).optional(), line1: reqStr(200).optional(), line2: optStr(200), city: reqStr(80).optional(), state: reqStr(80).optional(), postalCode: z.string().regex(/^[0-9A-Z -]{3,12}$/i).optional(), country: reqStr(60).optional(), ...versionField }).strict();
employeesRouter.patch('/employees/:id/addresses/:itemId', permit('employees:update'), async (req, res) => {
  const p = parse(z.object({ id: z.string().uuid(), itemId: z.string().uuid() }).strict(), req.params);
  const { version, ...b } = parse(addrPatch, req.body);
  const employeeId = await ownedOrHr(req, p.id);
  const a = await withTx(async (tx) => {
    const row = await tx.employeeAddress.findFirst({ where: { publicId: p.itemId, employeeId } });
    if (!row) throw notFound('Address');
    await expectVersion(tx, 'employee_addresses', Prisma.sql`id = ${row.id}`, version);
    const u = await tx.employeeAddress.update({ where: { id: row.id }, data: b });
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'employees.address', entityId: row.publicId, oldValue: { city: row.city, state: row.state, postalCode: row.postalCode }, newValue: b });
    return u;
  });
  res.json({ id: a.publicId, type: a.type, line1: a.line1, line2: a.line2, city: a.city, state: a.state, postalCode: a.postalCode, country: a.country, version: a.version });
});

employeesRouter.patch('/employees/:id/emergency-contacts/:itemId', permit('employees:update'), async (req, res) => {
  const p = parse(z.object({ id: z.string().uuid(), itemId: z.string().uuid() }).strict(), req.params);
  const { version, ...b } = parse(z.object({ name: reqStr(120).optional(), relation: reqStr(40).optional(), phone: phone.optional(), ...versionField }).strict(), req.body);
  const employeeId = await ownedOrHr(req, p.id);
  const c = await withTx(async (tx) => {
    const row = await tx.emergencyContact.findFirst({ where: { publicId: p.itemId, employeeId } });
    if (!row) throw notFound('Contact');
    await expectVersion(tx, 'emergency_contacts', Prisma.sql`id = ${row.id}`, version);
    const u = await tx.emergencyContact.update({ where: { id: row.id }, data: b });
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'employees.contact', entityId: row.publicId, newValue: { nameChanged: !!b.name && b.name !== row.name, relationChanged: !!b.relation && b.relation !== row.relation, phoneChanged: !!b.phone } });
    return u;
  });
  res.json({ id: c.publicId, name: c.name, relation: c.relation, phone: c.phone, version: c.version });
});

// ---------- bank accounts (HR direct; employees go through change requests) ----------
employeesRouter.post('/employees/:id/bank-accounts', permit('employee_sensitive:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  if (!can(req.auth!, 'employee_sensitive:update', 'all')) throw forbidden();
  const input = parse(bankInput.extend({ isPrimary: z.boolean().default(true) }), req.body);
  const e = await prisma.employee.findUnique({ where: { publicId: id }, select: { id: true } });
  if (!e) throw notFound('Employee');
  const acc = await withTx(async (tx) => {
    const b = { ...await bankDetails(tx, e.id, input), isPrimary: input.isPrimary };
    if (b.isPrimary) await tx.bankAccount.updateMany({ where: { employeeId: e.id }, data: { isPrimary: false } });
    const row = await tx.bankAccount.create({ data: { employeeId: e.id, accountNo: encrypt(b.accountNo), accountBidx: blindIndex('bank_account', b.accountNo), last4: b.accountNo.slice(-4), ifsc: b.ifsc, isPrimary: b.isPrimary } });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'employees.bank', entityId: row.publicId, newValue: { last4: row.last4, ifsc: b.ifsc, isPrimary: b.isPrimary } });
    return row;
  });
  res.status(201).json({ id: acc.publicId, accountNo: mask('0000' + acc.last4), ifsc: acc.ifsc, isPrimary: acc.isPrimary });
});

// N-04: HR changes IFSC / primary flag on a bank account; a new account number means a new account row (history kept).
employeesRouter.patch('/employees/:id/bank-accounts/:itemId', permit('employee_sensitive:update'), async (req, res) => {
  const p = parse(z.object({ id: z.string().uuid(), itemId: z.string().uuid() }).strict(), req.params);
  if (!can(req.auth!, 'employee_sensitive:update', 'all')) throw forbidden();
  const { version, ...b } = parse(z.object({ ifsc: z.string().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/).optional(), isPrimary: z.literal(true).optional(), ...versionField }).strict()
    .refine((x) => x.ifsc || x.isPrimary, 'Nothing to change'), req.body);
  const e = await prisma.employee.findUnique({ where: { publicId: p.id }, select: { id: true } });
  if (!e) throw notFound('Employee');
  const acc = await withTx(async (tx) => {
    const row = await tx.bankAccount.findFirst({ where: { publicId: p.itemId, employeeId: e.id } });
    if (!row) throw notFound('Bank account');
    await expectVersion(tx, 'bank_accounts', Prisma.sql`id = ${row.id}`, version);
    if (b.ifsc) await bankDetails(tx, e.id, { accountNo: decrypt(row.accountNo), ifsc: b.ifsc });
    if (b.isPrimary) await tx.bankAccount.updateMany({ where: { employeeId: e.id, id: { not: row.id } }, data: { isPrimary: false } });
    const u = await tx.bankAccount.update({ where: { id: row.id }, data: b });
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'employees.bank', entityId: row.publicId, oldValue: { ifsc: row.ifsc, isPrimary: row.isPrimary }, newValue: b });
    return u;
  });
  res.json({ id: acc.publicId, accountNo: `XXXX${acc.last4}`, ifsc: acc.ifsc, isPrimary: acc.isPrimary, version: acc.version });
});
