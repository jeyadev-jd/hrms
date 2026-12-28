/** Seeds roles, permissions, default approval flows, settings and SYNTHETIC demo data only (FR-PRV-005). */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import { DEFAULT_ROLES } from '../src/modules/rbac/catalog';
import { DEFAULT_PT_SLABS } from '../src/modules/payroll/statutory';
import { BUILT_IN_REGIMES } from '../src/modules/payroll/tds';

const prisma = new PrismaClient();
const hash = (p: string) => argon2.hash(p, { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Demo data can only be seeded in development or test environments');
  }

  for (const [name, def] of Object.entries(DEFAULT_ROLES)) {
    const role = await prisma.role.upsert({ where: { name }, create: { name, description: def.description, isSystem: true, requiresMfa: def.requiresMfa }, update: { requiresMfa: def.requiresMfa } });
    for (const [resource, actions, scope] of def.grants)
      for (const action of actions) {
        const p = await prisma.permission.upsert({ where: { resource_action: { resource, action } }, create: { resource, action }, update: {} });
        await prisma.rolePermission.upsert({ where: { roleId_permissionId: { roleId: role.id, permissionId: p.id } }, create: { roleId: role.id, permissionId: p.id, scope }, update: { scope } });
      }
  }

  // Default flows (Section 15 item 4): leave -> manager, then HR for > 5 days; regularisation -> manager; profile change -> HR.
  const hrRole = await prisma.role.findUniqueOrThrow({ where: { name: 'HR Admin' } });
  const financeRole = await prisma.role.findUniqueOrThrow({ where: { name: 'Payroll Officer' } });
  const flows: [ 'leave' | 'regularisation' | 'profile_change' | 'reimbursement' | 'overtime' | 'comp_off' | 'probation' | 'separation', { approverRule: 'manager' | 'role'; roleId?: bigint; minDays?: number; escalateAfterH?: number }[]][] = [
    ['leave', [{ approverRule: 'manager', escalateAfterH: 48 }, { approverRule: 'role', roleId: hrRole.id, minDays: 5.5, escalateAfterH: 48 }]],
    ['regularisation', [{ approverRule: 'manager', escalateAfterH: 48 }]],
    ['profile_change', [{ approverRule: 'role', roleId: hrRole.id, escalateAfterH: 72 }]],
    // D24: finance (Payroll Officer) approves after the manager and owns the input-tax-credit flag.
    ['reimbursement', [{ approverRule: 'manager', escalateAfterH: 48 }, { approverRule: 'role', roleId: financeRole.id, escalateAfterH: 48 }]],
    ['overtime', [{ approverRule: 'manager', escalateAfterH: 48 }]],
    ['comp_off', [{ approverRule: 'manager', escalateAfterH: 48 }]],
    ['probation', [{ approverRule: 'role', roleId: hrRole.id, escalateAfterH: 72 }]],
    ['separation', [{ approverRule: 'manager', escalateAfterH: 48 }, { approverRule: 'role', roleId: hrRole.id, escalateAfterH: 72 }]],
  ];
  for (const [requestType, steps] of flows) {
    const flow = await prisma.approvalFlow.upsert({ where: { requestType }, create: { requestType }, update: {} });
    if (await prisma.approvalStep.count({ where: { flowId: flow.id } })) continue;
    for (const [i, s] of steps.entries()) await prisma.approvalStep.create({ data: { flowId: flow.id, level: i + 1, ...s } });
  }

  await prisma.setting.upsert({ where: { key: 'employee.codePattern' }, create: { key: 'employee.codePattern', value: { prefix: 'EMP', width: 5 } }, update: {} });
  await prisma.setting.upsert({ where: { key: 'company.profile' }, create: { key: 'company.profile', value: { name: 'Demo Company', financialYearStartMonth: 4, timeZone: 'Asia/Kolkata' } }, update: {} });

  // ---- payroll configuration (Indian defaults; confirm with the client's finance team) ----
  const components = [
    { code: 'BASIC', name: 'Basic Salary', kind: 'earning', isPfWage: true, sortOrder: 1 },
    { code: 'DA', name: 'Dearness Allowance', kind: 'earning', isPfWage: true, sortOrder: 2 },
    { code: 'HRA', name: 'House Rent Allowance', kind: 'earning', sortOrder: 3 },
    { code: 'CONV', name: 'Conveyance Allowance', kind: 'earning', sortOrder: 4 },
    { code: 'LTA', name: 'Leave Travel Allowance', kind: 'earning', sortOrder: 5 },
    { code: 'SPECIAL', name: 'Special Allowance', kind: 'earning', calc: 'balance', sortOrder: 6 },
  ] as const;
  for (const c of components) await prisma.salaryComponent.upsert({ where: { code: c.code }, create: c, update: {} });
  if (!(await prisma.ptSlab.count()))
    await prisma.ptSlab.createMany({ data: DEFAULT_PT_SLABS.map((p) => ({ state: p.state, minSalary: p.min, maxSalary: p.max, amount: p.amount, month: p.month ?? null, gender: p.gender ?? null, validFrom: d('2024-04-01') })) });
  for (const r of BUILT_IN_REGIMES)
    await prisma.taxSlabConfig.upsert({ where: { fyStartYear_regime: { fyStartYear: r.fyStartYear, regime: r.regime } }, create: { ...r, slabs: r.slabs }, update: {} });
  await prisma.setting.upsert({ where: { key: 'payroll.policy' }, create: { key: 'payroll.policy', value: { missingAttendanceIsLop: true } }, update: {} });

  if (process.env.SEED_DEMO === 'false') return;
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
    { code: 'LOP', name: 'Loss of Pay', annualQuota: 0, isPaid: false },
  ];
  for (const t of types) await prisma.leaveType.upsert({ where: { code: t.code }, create: t, update: {} });
  await prisma.leaveType.upsert({ where: { code: 'CO' }, create: { code: 'CO', name: 'Compensatory Off', annualQuota: 0, isPaid: true }, update: {} });

  // Letter templates (FR-LET-001). Placeholders: {{employee.name}} etc.; HR edits them at /letter-templates.
  const letters: { code: string; name: string; docType: string; body: string }[] = [
    { code: 'offer', name: 'Offer Letter', docType: 'offer_letter', body: 'Date: {{today}}\n\nDear {{employee.name}},\n\nWe are pleased to offer you the position of {{employee.designation}} in the {{employee.department}} department at {{company.name}}, based at {{employee.location}}.\n\nYour annual cost to company will be {{employee.ctcAnnual}}. Your expected date of joining is {{employee.joiningDate}}.\n\nPlease sign and return a copy of this letter to confirm your acceptance.\n\nFor {{company.name}}\n\nAuthorised Signatory' },
    { code: 'appointment', name: 'Appointment Letter', docType: 'appointment_letter', body: 'Date: {{today}}\n\nDear {{employee.name}} ({{employee.code}}),\n\nWe confirm your appointment as {{employee.designation}} with effect from {{employee.joiningDate}}. You will be on probation until {{employee.probationEndDate}}.\n\nYour terms of employment are governed by the company policies in force from time to time.\n\nFor {{company.name}}\n\nAuthorised Signatory' },
    { code: 'confirmation', name: 'Confirmation Letter', docType: 'confirmation_letter', body: 'Date: {{today}}\n\nDear {{employee.name}} ({{employee.code}}),\n\nWe are pleased to confirm your services as {{employee.designation}} on successful completion of your probation.\n\nFor {{company.name}}\n\nAuthorised Signatory' },
    { code: 'experience', name: 'Experience Certificate', docType: 'experience_letter', body: 'Date: {{today}}\n\nTO WHOMSOEVER IT MAY CONCERN\n\nThis is to certify that {{employee.name}} ({{employee.code}}) worked with {{company.name}} as {{employee.designation}} from {{employee.joiningDate}} to {{employee.lastWorkingDate}}.\n\nWe wish them the very best for the future.\n\nFor {{company.name}}\n\nAuthorised Signatory' },
    { code: 'relieving', name: 'Relieving Letter', docType: 'relieving_letter', body: 'Date: {{today}}\n\nDear {{employee.name}} ({{employee.code}}),\n\nThis is to confirm that you have been relieved from your duties as {{employee.designation}} at the close of business on {{employee.lastWorkingDate}}, and all dues have been settled.\n\nFor {{company.name}}\n\nAuthorised Signatory' },
  ];
  for (const l of letters) await prisma.letterTemplate.upsert({ where: { code: l.code }, create: l, update: {} });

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
