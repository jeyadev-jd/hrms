/**
 * Endpoints behind the P1–P3 screens: contact details view (FR-EMP-003) and the leave year-end preview
 * returning no internal ids (D-03) plus per-type totals.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { withTx } from '../src/lib/prisma';
import { lockBalance, post } from '../src/modules/leave/ledger';
import { PrismaClient } from '@prisma/client';
import { api, login, type Session } from './helpers';

const prisma = new PrismaClient();
let emp: Session, emp2: Session, hr: Session;
let me: string, other: string;

beforeAll(async () => {
  [emp, emp2, hr] = await Promise.all([login('employee@example.com'), login('employee2@example.com'), login('hr@example.com')]);
  me = (await prisma.employee.findFirstOrThrow({ where: { user: { email: 'employee@example.com' } } })).publicId;
  other = (await prisma.employee.findFirstOrThrow({ where: { user: { email: 'employee2@example.com' } } })).publicId;
});

describe('GET /employees/:id/contacts', () => {
  it('shows own addresses and contacts with bank masked', async () => {
    await api(emp).post(`/employees/${me}/addresses`).send({ type: 'current', line1: '1 Test Road', city: 'Chennai', state: 'Tamil Nadu', postalCode: '600001', country: 'India' }).expect(201);
    await api(emp).post(`/employees/${me}/emergency-contacts`).send({ name: 'Contact One', relation: 'Parent', phone: '+919876543210' }).expect(201);
    await api(hr).post(`/employees/${me}/bank-accounts`).send({ accountNo: '123456789012', ifsc: 'HDFC0001234' }).expect(201);
    const r = await api(emp).get(`/employees/${me}/contacts`).expect(200);
    expect(r.body.addresses.some((a: { line1: string }) => a.line1 === '1 Test Road')).toBe(true);
    expect(r.body.emergencyContacts.some((c: { name: string }) => c.name === 'Contact One')).toBe(true);
    expect(r.body.bankAccounts[0].accountNo).toBe('XXXX9012');
    expect(JSON.stringify(r.body)).not.toContain('123456789012');
    expect(r.body.addresses[0]).not.toHaveProperty('employeeId');
  });
  it('another employee cannot read it', async () => {
    const r = await api(emp2).get(`/employees/${me}/contacts`);
    expect([403, 404]).toContain(r.status);
  });
  it('HR sees it', async () => {
    const r = await api(hr).get(`/employees/${other}/contacts`).expect(200);
    expect(r.body.canSeePersonal).toBe(true);
  });
});

describe('POST /leave/year-end (dry run)', () => {
  it('returns per-type totals and no internal ids', async () => {
    const r = await api(hr).post('/leave/year-end').send({ year: new Date().getFullYear(), dryRun: true }).expect(200);
    expect(Array.isArray(r.body.summary)).toBe(true);
    for (const it of r.body.items) { expect(it).not.toHaveProperty('employeeId'); expect(it).not.toHaveProperty('leaveTypeId'); }
    const total = r.body.summary.reduce((a: number, s: { employees: number }) => a + s.employees, 0);
    expect(total).toBe(r.body.rows);
  });
});

// NK-10 / FR-LEV-011: concurrent year-end submissions must consume each balance only once.
describe('year-end carry-forward', () => {
  it('previews without writing and posts one carry and one excess lapse across concurrent runs', async () => {
    const year = 2094;
    const employee = await prisma.employee.findUniqueOrThrow({ where: { publicId: me } });
    const type = await withTx((tx) => tx.leaveType.create({ data: {
      code: 'NK10', name: 'Year end regression', carryForwardLimit: 5,
    } }));
    const key = { employeeId: employee.id, leaveTypeId: type.id, year };
    await withTx(async (tx) => {
      await lockBalance(tx, key);
      await post(tx, key, 'credit', 8);
      await post(tx, key, 'reserve', 1);
    });
    const preview = await api(hr).post('/leave/year-end', { year }).expect(200);
    expect(preview.body.items).toContainEqual({ code: 'NK10', available: 7, pending: 1, carry: 5, lapse: 2 });
    expect(await prisma.leaveLedger.count({ where: key })).toBe(2);
    const close = () => api(hr).post('/leave/year-end', { year, dryRun: false }).expect(200);
    const runs = await Promise.all([close(), close()]);
    expect(runs.map((r) => r.body.rows).sort()).toEqual([0, 1]);
    expect((await close()).body.rows).toBe(0);
    const next = { ...key, year: year + 1 };
    const credits = await prisma.leaveLedger.findMany({ where: { ...next, entryType: 'credit' } });
    expect(credits.map((r) => Number(r.days))).toEqual([5]);
    const original = await prisma.leaveBalance.findUniqueOrThrow({ where: { employeeId_leaveTypeId_year: key } });
    expect([Number(original.allocated), Number(original.pending)]).toEqual([1, 1]);
    const lapses = await prisma.leaveLedger.findMany({ where: { ...key, entryType: 'lapse' } });
    expect(lapses.map((r) => Number(r.days)).sort()).toEqual([2, 5]);
  });
});
