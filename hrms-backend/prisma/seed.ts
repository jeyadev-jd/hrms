/**
 * DEMO DATA for development and tests: the shared setup (src/provisioning/setup.ts) plus synthetic people and entities
 * (FR-PRV-005). Never for a real client; use src/bootstrap-client.ts there.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import { setupCore } from '../src/provisioning/setup';
import { getPack } from '../src/packs/registry';

const prisma = new PrismaClient();
const hash = (p: string) => argon2.hash(p, { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Demo data can only be seeded in development or test environments');
  }

  await prisma.$transaction((tx) => setupCore(tx, getPack('IN')), { timeout: 60_000 });
  await prisma.setting.upsert({ where: { key: 'employee.codePattern' }, create: { key: 'employee.codePattern', value: { prefix: 'EMP', width: 5 } }, update: {} });
  await prisma.setting.upsert({ where: { key: 'company.profile' }, create: { key: 'company.profile', value: { name: 'Demo Company', financialYearStartMonth: 4, timeZone: 'Asia/Kolkata' } }, update: {} });
  await prisma.setting.upsert({ where: { key: 'payroll.policy' }, create: { key: 'payroll.policy', value: { missingAttendanceIsLop: true } }, update: {} });
  await prisma.setting.upsert({ where: { key: 'company.gst' }, create: { key: 'company.gst', value: { gstin: demoGstin('33', 'AABCD1234E'), legalName: 'Demo Company Pvt Ltd' } }, update: {} });

  // ---- synthetic demo org ----
  const loc = await prisma.location.upsert({ where: { name: 'Chennai HQ' }, create: { name: 'Chennai HQ', state: 'Tamil Nadu', timeZone: 'Asia/Kolkata', geoLat: 13.0827, geoLng: 80.2707, geoRadiusM: 300 }, update: {} });
  const dept = await prisma.department.upsert({ where: { code: 'ENG' }, create: { code: 'ENG', name: 'Engineering' }, update: {} });
  await prisma.department.upsert({ where: { code: 'HR' }, create: { code: 'HR', name: 'Human Resources' }, update: {} });
  const desig = await prisma.designation.upsert({ where: { code: 'SE' }, create: { code: 'SE', name: 'Software Engineer', grade: 'L2' }, update: {} });
  const shift = await prisma.shift.upsert({ where: { name: 'General' }, create: { name: 'General', startTime: '09:30', endTime: '18:30', breakMinutes: 60, graceMinutes: 10 }, update: {} });
  if (!(await prisma.weeklyOffRule.count())) await prisma.weeklyOffRule.createMany({ data: [{ locationId: loc.id, weekday: 0 }, { locationId: loc.id, weekday: 6, weekOfMonth: 2 }, { locationId: loc.id, weekday: 6, weekOfMonth: 4 }] });
  const year = new Date().getFullYear();
  await prisma.holiday.upsert({ where: { locationId_date: { locationId: loc.id, date: d(`${year}-01-26`) } }, create: { locationId: loc.id, date: d(`${year}-01-26`), name: 'Republic Day' }, update: {} });

  const types = [
    { code: 'CL', name: 'Casual Leave', annualQuota: 12, carryForwardLimit: 0 },
    { code: 'SL', name: 'Sick Leave', annualQuota: 12, carryForwardLimit: 6 },
    { code: 'EL', name: 'Earned Leave', annualQuota: 15, carryForwardLimit: 30, encashable: true, eligibility: { allowDuringProbation: false } },
  ];
  for (const t of types) await prisma.leaveType.upsert({ where: { code: t.code }, create: t, update: {} });

  const demoPassword = process.env.SEED_PASSWORD ?? 'Demo-Passw0rd!';
  const people = [
    { code: 'EMP00001', first: 'Asha', last: 'Admin', email: 'admin@example.com', roles: ['Super Admin'], manager: null },
    { code: 'EMP00002', first: 'Hari', last: 'HR', email: 'hr@example.com', roles: ['HR Admin', 'Employee'], manager: null },
    { code: 'EMP00003', first: 'Meena', last: 'Manager', email: 'manager@example.com', roles: ['Manager', 'Employee'], manager: null },
    { code: 'EMP00004', first: 'Ravi', last: 'Employee', email: 'employee@example.com', roles: ['Employee'], manager: 'EMP00003' },
    { code: 'EMP00005', first: 'Divya', last: 'Employee', email: 'employee2@example.com', roles: ['Employee'], manager: 'EMP00003' },
    { code: 'EMP00006', first: 'Arun', last: 'Auditor', email: 'auditor@example.com', roles: ['Auditor'], manager: null },
    { code: 'EMP00007', first: 'Priya', last: 'Payroll', email: 'payroll@example.com', roles: ['Payroll Officer', 'Employee'], manager: null },
    { code: 'EMP00008', first: 'Karthik', last: 'Finance', email: 'payroll2@example.com', roles: ['Payroll Officer', 'Employee'], manager: null },
  ];
  const ctc: Record<string, number> = { EMP00001: 2400000, EMP00002: 1200000, EMP00003: 1500000, EMP00004: 600000, EMP00005: 216000, EMP00006: 900000, EMP00007: 800000, EMP00008: 1000000 };
  for (const p of people) {
    const user = await prisma.user.upsert({ where: { email: p.email }, create: { email: p.email, passwordHash: await hash(demoPassword), mustChangePassword: false }, update: {} });
    for (const r of p.roles) {
      const role = await prisma.role.findUniqueOrThrow({ where: { name: r } });
      await prisma.userRole.upsert({ where: { userId_roleId: { userId: user.id, roleId: role.id } }, create: { userId: user.id, roleId: role.id }, update: {} });
    }
    const manager = p.manager ? await prisma.employee.findUnique({ where: { employeeCode: p.manager } }) : null;
    const emp = await prisma.employee.upsert({
      where: { employeeCode: p.code },
      create: { employeeCode: p.code, firstName: p.first, lastName: p.last, workEmail: p.email, userId: user.id, joiningDate: d(`${year - 1}-04-01`), departmentId: dept.id, designationId: desig.id, locationId: loc.id, managerId: manager?.id, geoConsent: true },
      update: {},
    });
    if (!emp.uan) await prisma.employee.update({ where: { id: emp.id }, data: { uan: `1010${p.code.slice(3)}000`.slice(0, 12), esiNumber: `31000${p.code.slice(3)}00` } });
    if (!(await prisma.salaryStructure.count({ where: { employeeId: emp.id } }))) {
      // Synthetic structure: gross = CTC/12 - employer PF; Basic 50%, HRA 40% of Basic, Special = balance.
      const monthly = ctc[p.code] / 12;
      const erPf = Math.round(Math.min(monthly * 0.5, 15000) * 0.12);
      const gross = Math.round(monthly - erPf);
      const basic = Math.round(gross * 0.5);
      const hra = Math.round(basic * 0.4);
      const byCode = new Map((await prisma.salaryComponent.findMany()).map((c) => [c.code, c.id]));
      await prisma.salaryStructure.create({
        data: {
          employeeId: emp.id, effectiveFrom: d(`${year - 1}-04-01`), ctcAnnual: ctc[p.code], taxRegime: 'new',
          lines: { create: [{ componentId: byCode.get('BASIC')!, monthlyAmount: basic }, { componentId: byCode.get('HRA')!, monthlyAmount: hra }, { componentId: byCode.get('SPECIAL')!, monthlyAmount: gross - basic - hra }] },
        },
      });
    }
    if (!(await prisma.employeeShift.count({ where: { employeeId: emp.id } })))
      await prisma.employeeShift.create({ data: { employeeId: emp.id, shiftId: shift.id, effectiveFrom: d(`${year - 1}-04-01`) } });
    // Demo only: from October the next year's opening balance exists too, so leave can be applied across the
    // year boundary in dev and tests (a real client gets next year's balances from the year-end run).
    const years = new Date().getMonth() >= 9 ? [year, year + 1] : [year];
    for (const t of await prisma.leaveType.findMany({ where: { isPaid: true } })) for (const y of years) {
      const key = { employeeId: emp.id, leaveTypeId: t.id, year: y };
      if (await prisma.leaveBalance.findUnique({ where: { employeeId_leaveTypeId_year: key } })) continue;
      await prisma.leaveBalance.create({ data: { ...key, allocated: t.annualQuota } });
      await prisma.leaveLedger.create({ data: { ...key, entryType: 'credit', days: t.annualQuota, note: 'opening balance (seed)' } });
    }
  }
  await seedUae();
  console.log(`Seeded. Demo users (synthetic): ${people.map((p) => p.email).join(', ')}`);
}

/** FR-JUR-001 / CR-22 demo: a Dubai mainland and a DIFC entity, each with a location and one synthetic employee. */
async function seedUae() {
  const comp = async (code: string) => (await prisma.salaryComponent.findUniqueOrThrow({ where: { code } })).id;
  const demo = [
    { ent: { code: 'GM-DXB', name: 'GM Demo Trading LLC (Dubai)', packCode: 'AE', registrations: { molEstablishmentId: '1000000000001', bankRoutingCode: '803320101' } }, loc: { name: 'Dubai - Business Bay', state: 'Dubai', zone: null },
      emp: { employeeCode: 'AE00001', firstName: 'Mariam', lastName: 'Demo', nationality: 'AE', statutoryIds: { molPersonId: '10000000000001', agentRoutingCode: '803320101' } } },
    { ent: { code: 'GM-DIFC', name: 'GM Demo Advisory Ltd (DIFC)', packCode: 'AE-DIFC', registrations: { difcRegistration: 'CL0000', molEstablishmentId: '1000000000002', bankRoutingCode: '803320101' } }, loc: { name: 'Dubai - DIFC Gate', state: 'Dubai', zone: 'DIFC' },
      emp: { employeeCode: 'AE00002', firstName: 'Arjun', lastName: 'Demo', nationality: 'IN', statutoryIds: { molPersonId: '10000000000002', agentRoutingCode: '803320101' } } },
    { ent: { code: 'GM-ADGM', name: 'GM Demo Capital Ltd (ADGM)', packCode: 'AE-ADGM', registrations: { adgmRegistration: '000000000', molEstablishmentId: '1000000000003', bankRoutingCode: '803320101' } }, loc: { name: 'Abu Dhabi - Al Maryah Island', state: 'Abu Dhabi', zone: 'ADGM' },
      emp: { employeeCode: 'AE00003', firstName: 'Sara', lastName: 'Demo', nationality: 'AE', statutoryIds: { molPersonId: '10000000000003', agentRoutingCode: '803320101' } } },
  ];
  for (const d of demo) {
    const ent = await prisma.legalEntity.upsert({ where: { code: d.ent.code }, update: {}, create: { ...d.ent, country: 'AE', currency: 'AED', locale: 'en-AE', timeZone: 'Asia/Dubai', weekendDays: [0, 6] } });
    const loc = await prisma.location.upsert({ where: { name: d.loc.name }, update: {}, create: { ...d.loc, timeZone: 'Asia/Dubai', legalEntityId: ent.id } });
    const exists = await prisma.employee.findUnique({ where: { employeeCode: d.emp.employeeCode } });
    if (exists) continue;
    const e = await prisma.employee.create({ data: { ...d.emp, joiningDate: new Date('2023-04-01'), locationId: loc.id, legalEntityId: ent.id } });
    await prisma.salaryStructure.create({ data: { employeeId: e.id, effectiveFrom: new Date('2023-04-01'), ctcAnnual: 216000, pfApplicable: false, esiApplicable: false, ptApplicable: false,
      lines: { create: [{ componentId: await comp('BASIC'), monthlyAmount: 12000 }, { componentId: await comp('HRA'), monthlyAmount: 6000 }] } } });
  }
}

/** Synthetic GSTIN with a valid mod-36 check character (for demo data only). */
function demoGstin(state: string, pan: string) {
  const cs = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const base = `${state}${pan}1Z`;
  let sum = 0;
  for (let i = 0; i < 14; i++) { const v = cs.indexOf(base[i]) * (i % 2 === 0 ? 1 : 2); sum += Math.floor(v / 36) + (v % 36); }
  return base + cs[(36 - (sum % 36)) % 36];
}

main().finally(() => prisma.$disconnect());
