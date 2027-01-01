import type { Tx } from '../../lib/prisma';
import { notFound, conflict } from '../../lib/errors';
import { taxRegimes } from './index';
import { housingPay, hraExemption, taxBasis, taxBreakdown, taxForms, type TaxBasis } from './tds';

type AnnualSnapshot = {
  employee: { pan: string | null };
  statutory: { taxableThisMonth: number; tds: number; pt: number };
  taxRegime?: 'old' | 'new';
  taxBasis?: TaxBasis;
  declaration?: string | null;
  structureId?: string;
};

// JD-9 / FR-PAY-014: a declaration is annual. Apply it once, using the last
// finalised payroll's inputs even if the employee later submits new figures.
export async function annualStatement(db: Tx, employee: { id: bigint; dateOfBirth: Date | null }, fy: number) {
  const slips = (await db.payslip.findMany({
    where: { employeeId: employee.id, run: {
      status: { in: ['finalised', 'paid'] },
      period: { gte: new Date(Date.UTC(fy, 3, 1)), lt: new Date(Date.UTC(fy + 1, 3, 1)) },
    } },
    select: {
      gross: true, snapshot: true, run: { select: { period: true, processedAt: true } },
      lines: { where: { kind: 'earning', componentCode: { in: ['BASIC', 'DA', 'HRA'] } }, select: { componentCode: true, amount: true } },
    },
    orderBy: [{ run: { period: 'asc' } }, { id: 'asc' }],
  })).map(s => ({ ...s, snapshot: s.snapshot as unknown as AnnualSnapshot })).filter(s => s.snapshot.taxRegime);
  const last = slips.at(-1);
  if (!last) throw notFound('Finalised payslips for that year');
  const snap = last.snapshot;
  let basis = snap.taxBasis;
  if (!basis) {
    // Legacy slips stored a reference only. Never substitute another year's
    // salary, a pending declaration, or a later resubmission for an approval.
    const decl = await db.taxDeclaration.findUnique({ where: { employeeId_taxYear: { employeeId: employee.id, taxYear: fy } } });
    const processed = last.run.processedAt;
    const changed = decl?.reviewedAt && processed ? decl.reviewedAt > processed : (decl?.submissionNo ?? 0) > 1;
    if (snap.declaration && (decl?.publicId !== snap.declaration || decl.status !== 'approved' || changed))
      throw conflict('Historical declaration requires payroll review');
    const structure = await db.salaryStructure.findFirst({
      where: { employeeId: employee.id, ...(snap.structureId ? { publicId: snap.structureId } : {
        effectiveFrom: { lt: new Date(Date.UTC(last.run.period.getUTCFullYear(), last.run.period.getUTCMonth() + 1, 1)) },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: last.run.period } }],
      }) }, orderBy: { effectiveFrom: 'desc' }, select: { declaredDeductions: true },
    });
    basis = taxBasis(await taxRegimes(), fy, employee.dateOfBirth,
      { taxRegime: snap.taxRegime!, declaredDeductions: Number(structure?.declaredDeductions ?? 0) },
      snap.declaration === null || changed ? null : decl);
  }
  const housing = housingPay(slips.flatMap(s => s.lines.map(l => ({ code: l.componentCode, amount: Number(l.amount) }))));
  const exemption = hraExemption({ ...housing, rentPaid: basis.rentPaid, metro: basis.metro });
  const gross = slips.reduce((sum, s) => sum + Number(s.gross), 0);
  const taxable = slips.reduce((sum, s) => sum + (s.snapshot.statutory.taxableThisMonth ?? 0), 0);
  const deducted = slips.reduce((sum, s) => sum + (s.snapshot.statutory.tds ?? 0), 0);
  const pt = slips.reduce((sum, s) => sum + (s.snapshot.statutory.pt ?? 0), 0);
  const tax = taxBreakdown(taxable + basis.prevEmployerIncome - exemption, basis.regime, basis.deductions);
  return {
    forms: taxForms(fy), pan: snap.employee.pan, months: new Set(slips.map(s => s.run.period.getTime())).size,
    basis, gross, taxable, exemption, pt, tax, deducted, balance: tax.totalTax - deducted - basis.prevEmployerTds,
  };
}
