/**
 * Endpoints behind the P1–P3 screens: contact details view (FR-EMP-003) and the leave year-end preview
 * returning no internal ids (D-03) plus per-type totals.
 */
import { beforeAll, describe, expect, it } from 'vitest';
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
