/**
 * NFR-CAP-001 / NFR-PER-003 measurement data. THROWAWAY DATABASE ONLY: refuses any DATABASE_URL that is not hrms_test.
 * Adds synthetic employees (EMPP0001...) cloned from EMP00004's salary structure, with a month of attendance,
 * so a payroll run and the read APIs work at the SRS size (1,000 employees).
 */
import { PrismaClient } from '@prisma/client';

const url = process.env.DATABASE_URL ?? '';
if (!/\/hrms_test(\?|$)/.test(url)) { console.error('refusing: seed-1000 only runs against hrms_test'); process.exit(1); }
const N = Number(process.argv[2] ?? 1000);
const PERIOD = process.argv[3] ?? '2026-11';
const prisma = new PrismaClient();

async function main() {
  const tpl = await prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'EMP00004' } });
  const st = await prisma.salaryStructure.findFirstOrThrow({ where: { employeeId: tpl.id }, include: { lines: true }, orderBy: { effectiveFrom: 'desc' } });
  const have = await prisma.employee.count({ where: { employeeCode: { startsWith: 'EMPP' } } });
  const [y, m] = PERIOD.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  for (let i = have + 1; i <= N; i += 100) {
    const batch = Array.from({ length: Math.min(100, N - i + 1) }, (_, k) => i + k);
    await prisma.$transaction(async (tx) => {
      for (const n of batch) {
        const code = `EMPP${String(n).padStart(4, '0')}`;
        const e = await tx.employee.create({ data: {
          employeeCode: code, firstName: 'Perf', lastName: String(n), joiningDate: new Date(Date.UTC(2025, 3, 1)), status: 'active',
          departmentId: tpl.departmentId, designationId: tpl.designationId, locationId: tpl.locationId, managerId: tpl.managerId, legalEntityId: tpl.legalEntityId,
        } });
        const s = await tx.salaryStructure.create({ data: { employeeId: e.id, effectiveFrom: st.effectiveFrom, ctcAnnual: st.ctcAnnual, taxRegime: st.taxRegime } });
        await tx.salaryStructureLine.createMany({ data: st.lines.map((l) => ({ structureId: s.id, componentId: l.componentId, monthlyAmount: l.monthlyAmount })) });
        const att = [];
        for (let d = 1; d <= days; d++) {
          const date = new Date(Date.UTC(y, m - 1, d)); const dow = date.getUTCDay();
          att.push({ employeeId: e.id, date, status: (dow === 0 || dow === 6 ? 'weekly_off' : 'present') as 'weekly_off' | 'present', workedMinutes: dow === 0 || dow === 6 ? 0 : 540 });
        }
        await tx.attendanceDay.createMany({ data: att });
      }
    }, { timeout: 120_000 });
    process.stdout.write(`.${Math.min(i + 99, N)}`);
  }
  console.log(`\nemployees: ${await prisma.employee.count()}`);
}
main().finally(() => prisma.$disconnect());
