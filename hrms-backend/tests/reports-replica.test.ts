/**
 * NFR-SCL-003: reports can read from a replica. Here the "replica" is the test database reached through a
 * SELECT-only role, which proves report queries never write and work over a read-only connection.
 */
import { vi, afterAll, beforeAll, describe, expect, it } from 'vitest';
vi.hoisted(() => { const u = new URL(process.env.DATABASE_URL!); u.username = 'hrms_ro_test'; u.password = 'ro_test_only'; u.search = '?connection_limit=2'; process.env.REPORTS_DATABASE_URL = u.href; });
import { api, login, type Session } from './helpers';
import { prisma, reportsDb } from '../src/lib/prisma';

let hr: Session;
beforeAll(async () => {
  // Throwaway test role, SELECT only, test database only.
  await prisma.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_ro_test') THEN CREATE ROLE hrms_ro_test LOGIN PASSWORD 'ro_test_only'; END IF; END $$`);
  await prisma.$executeRawUnsafe('GRANT USAGE ON SCHEMA public TO hrms_ro_test');
  await prisma.$executeRawUnsafe('GRANT SELECT ON ALL TABLES IN SCHEMA public TO hrms_ro_test');
  hr = await login('hr@example.com');
});
afterAll(async () => { await reportsDb.$disconnect(); await prisma.$disconnect(); });

describe('reports on a read-only replica connection', () => {
  it('uses a separate client that cannot write', async () => {
    expect(reportsDb).not.toBe(prisma);
    await expect(reportsDb.$executeRawUnsafe(`UPDATE settings SET key = key WHERE false`)).rejects.toThrow(/permission denied/);
  });
  it('every report answers over it', async () => {
    for (const u of ['/reports/headcount?from=2026-01-01&to=2026-11-30', '/reports/attendance?from=2026-11-01&to=2026-11-30', '/reports/leave', '/reports/trends']) {
      const r = await api(hr).get(u);
      expect(r.status, u).toBe(200);
    }
    // Payroll report reads entity + run over the replica. Other test files may or may not have created a run for the
    // month by now; either answer proves the read went through the SELECT-only role (a write attempt would be a 500).
    const p = await api(hr).get('/reports/payroll?period=2026-11');
    if (p.status === 200) expect(p.body).toBeTruthy();
    else expect(p.body.message).toBe('No payroll run for that month');
  });
});
