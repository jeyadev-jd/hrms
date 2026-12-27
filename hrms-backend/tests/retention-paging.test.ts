/**
 * S-08: retention minimums come from the employee's country pack; the company setting can lengthen, never shorten.
 * D-07: worklists page as { items, page, pageSize, total }; page size is capped at 100.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { api, login, type Session } from './helpers';
import { retentionFor } from '../src/modules/privacy/privacy.routes';
import { PACKS } from '../src/packs/registry';

const prisma = new PrismaClient();
let emp: Session, hr: Session;
let saved: unknown;

beforeAll(async () => {
  [emp, hr] = await Promise.all([login('employee@example.com'), login('hr@example.com')]);
  saved = (await prisma.setting.findUnique({ where: { key: 'privacy.retention' } }))?.value ?? null;
});
afterAll(async () => {
  if (saved === null) await prisma.setting.deleteMany({ where: { key: 'privacy.retention' } });
  else await prisma.setting.update({ where: { key: 'privacy.retention' }, data: { value: saved as object } });
  await prisma.$disconnect();
});

describe('S-08 retention per pack', () => {
  it('every pack declares retention with sources, not yet verified', () => {
    for (const p of Object.values(PACKS)) {
      expect(p.retention.employeeRecordYears).toBeGreaterThan(0);
      expect(p.retention.sources.length).toBeGreaterThan(0);
      expect(p.retention.verified).toBe(false);
    }
    expect(PACKS.IN.retention.employeeRecordYears).toBe(8);
    // S-08 source check (27 Dec 2026): FDL 33/2021 sets worker files at >= 2 years after end of service; the 5 years is VAT/payroll records.
    expect(PACKS.AE.retention).toMatchObject({ employeeRecordYears: 2, payrollYears: 5 });
    expect(PACKS['AE-ADGM'].retention).toMatchObject({ employeeRecordYears: 2, payrollYears: 5 });
    expect(PACKS['AE-DIFC'].retention.employeeRecordYears).toBe(6);
  });

  it('company setting lengthens but never shortens the pack minimum', async () => {
    const e = await prisma.employee.findFirstOrThrow({ where: { user: { email: 'employee@example.com' } } });
    const base = { geoDays: 90, deletedDocumentDays: 30, auditYears: 8 };
    expect((await retentionFor(prisma, e.id, { ...base, employeeRecordYears: 0 })).years).toBe(8);
    expect((await retentionFor(prisma, e.id, { ...base, employeeRecordYears: 3 })).years).toBe(8);
    expect((await retentionFor(prisma, e.id, { ...base, employeeRecordYears: 12 })).years).toBe(12);
  });

  it('GET /privacy/retention lists each pack with effective years', async () => {
    const r = await api(hr).get('/privacy/retention').expect(200);
    const codes = r.body.packs.map((p: { pack: string }) => p.pack);
    expect(codes).toEqual(expect.arrayContaining(['IN', 'AE', 'AE-DIFC']));
    const ae = r.body.packs.find((p: { pack: string }) => p.pack === 'AE');
    expect(ae.effectiveEmployeeRecordYears).toBeGreaterThanOrEqual(5);
    expect(ae.verified).toBe(false);
    await api(emp).get('/privacy/retention').expect(403);
  });
});

describe('D-07 page-based worklists', () => {
  const lists = ['/data-requests', '/separation-requests', '/profile-change-requests', '/attendance/regularisations', '/tax-declarations', '/imports', '/payroll/adjustments'];

  it.each(lists)('%s returns items, page, pageSize, total', async (path) => {
    const r = await api(hr).get(path).query({ page: 1, pageSize: 5 });
    if (r.status === 403) return; // HR lacks this list in some seeds; payroll lists are covered by payroll tests
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ page: 1, pageSize: 5 });
    expect(typeof r.body.total).toBe('number');
    expect(r.body.items.length).toBeLessThanOrEqual(5);
  });

  it('rejects a page size above 100', async () => {
    await api(hr).get('/separation-requests').query({ pageSize: 101 }).expect(400);
  });

  it('page 2 does not repeat page 1', async () => {
    const a = await api(hr).get('/imports').query({ page: 1, pageSize: 1 }).expect(200);
    if (a.body.total < 2) return;
    const b = await api(hr).get('/imports').query({ page: 2, pageSize: 1 }).expect(200);
    expect(b.body.items[0].id).not.toBe(a.body.items[0].id);
  });
});
