/**
 * India pack statutory and bank files (review R5; FR-PAY-010): NEFT bulk upload, EPFO ECR 2.0, ESIC monthly
 * contribution, PT and TDS (Form 24Q to 2025-26 / Form 138 from 2026-27, D18). Moved from the core files route.
 */
import type { PackFile } from '../types';
import { csv } from '../../lib/csv';
export { csv };

type Emp = { code: string; name: string; state: string | null; uan: string | null; esiNumber: string | null; iban?: string; ifsc?: string; panFull?: string };
type St = { epfWage: number; epsWage: number; edliWage: number; epfEmployee: number; epfEmployer: number; eps: number; ncpDays: number; esiWage: number; esiEmployee: number; esiEmployer: number; pt: number; tds: number; taxableThisMonth: number };
type Snap = { employee: Emp; statutory: St; days: { forSalary: number }; taxRegime?: string };
const snap = (s: { snapshot: Record<string, unknown> }) => s.snapshot as unknown as Snap;

const ym = (d: Date) => new Date(d).toISOString().slice(0, 7);

export const INDIA_FILES: PackFile[] = [
  {
    code: 'neft', label: 'Bank (NEFT)',
    build: ({ run, slips }) => ({ name: `bank-${ym(run.period)}.csv`, mime: 'text/csv', body: csv([
      ['Beneficiary Name', 'Beneficiary Account Number', 'IFSC', 'Amount', 'Transaction Type', 'Narration'],
      ...slips.filter((s) => s.net > 0).map((s) => { const x = snap(s); return [x.employee.name, x.employee.iban || 'MISSING', x.employee.ifsc ?? 'MISSING', s.net.toFixed(2), 'NEFT', `SALARY ${ym(run.period)} ${x.employee.code}`]; }),
    ]) }),
  },
  {
    code: 'pf_ecr', label: 'PF ECR', // EPFO ECR 2.0 text format, #~# separated
    build: ({ run, slips }) => ({ name: `ECR-${ym(run.period)}.txt`, mime: 'text/plain', body: slips.filter((s) => snap(s).statutory.epfWage > 0).map((s) => { const x = snap(s); return [
      x.employee.uan ?? 'UAN_MISSING', x.employee.name.toUpperCase(), Math.round(s.gross), Math.round(x.statutory.epfWage), Math.round(x.statutory.epsWage),
      Math.round(x.statutory.edliWage), x.statutory.epfEmployee, x.statutory.eps, x.statutory.epfEmployer, Math.round(x.statutory.ncpDays), 0,
    ].join('#~#'); }).join('\n') + '\n' }),
  },
  {
    code: 'esi', label: 'ESI',
    build: ({ run, slips }) => ({ name: `esi-${ym(run.period)}.csv`, mime: 'text/csv', body: csv([
      ['IP Number', 'IP Name', 'No of Days for which wages paid', 'Total Monthly Wages', 'Reason Code for Zero working days', 'Last Working Day', 'Employee Contribution', 'Employer Contribution'],
      ...slips.filter((s) => snap(s).statutory.esiWage > 0).map((s) => { const x = snap(s); return [x.employee.esiNumber ?? 'IP_MISSING', x.employee.name, x.days.forSalary, Math.round(x.statutory.esiWage), x.days.forSalary > 0 ? '' : 1, '', x.statutory.esiEmployee, x.statutory.esiEmployer]; }),
    ]) }),
  },
  {
    code: 'pt', label: 'PT',
    build: ({ run, slips }) => ({ name: `pt-${ym(run.period)}.csv`, mime: 'text/csv', body: csv([['State', 'Emp Code', 'Name', 'Gross', 'Professional Tax'],
      ...slips.filter((s) => snap(s).statutory.pt > 0).map((s) => { const x = snap(s); return [x.employee.state, x.employee.code, x.employee.name, s.gross, x.statutory.pt]; })]) }),
  },
  {
    code: 'tds', label: 'TDS (24Q / 138)',
    build: ({ run, slips }) => ({ name: `tds-${ym(run.period)}.csv`, mime: 'text/csv', body: csv([
      ['Emp Code', 'Name', 'PAN', 'Tax Regime', 'Taxable Salary (month)', 'TDS Deducted', 'Section', 'Date of Payment'],
      ...slips.map((s) => { const x = snap(s); return [x.employee.code, x.employee.name, x.employee.panFull || 'PANNOTAVBL', x.taxRegime === 'old' ? 'Old' : 'New (115BAC)', x.statutory.taxableThisMonth, x.statutory.tds, '192', run.paidAt ? new Date(run.paidAt).toISOString().slice(0, 10) : '']; }),
    ]) }),
  },
];
