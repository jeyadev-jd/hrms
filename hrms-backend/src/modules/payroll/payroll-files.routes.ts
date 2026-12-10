import { Router, type Response } from 'express';
import { z } from 'zod';
import PDFDocument from 'pdfkit';
import { prisma } from '../../lib/prisma';
import { parse, idParam } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { conflict, notFound } from '../../lib/errors';
import { decrypt } from '../../lib/crypto';
import { ymd } from '../../lib/dates';
import { permit } from '../../middleware/core';
import { assertEmployeeInScope, can } from '../rbac/rbac.service';
import { amountInWords, inr } from '../gst/gst';
import { pickRegime, taxBreakdown } from './tds';
import { taxRegimes } from './payroll.service';

export const payrollFilesRouter = Router();

type Snap = {
  employee: { code: string; name: string; designation: string | null; department: string | null; location: string | null; state: string | null; joiningDate: string; uan: string | null; esiNumber: string | null; pan: string | null; bank: { last4: string; ifsc: string; accountEnc: string } | null };
  taxRegime: string; days: { calendar: number; payable: number; lop: number; forSalary: number };
  statutory: { pfWage: number; epfWage: number; epsWage: number; edliWage: number; epfEmployee: number; epfEmployer: number; eps: number; esiWage: number; esiEmployee: number; esiEmployer: number; pt: number; tds: number; taxableThisMonth: number; ncpDays: number };
};

// CSV with spreadsheet formula-injection protection.
const cell = (v: unknown) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows: unknown[][]) => rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
const safe = (v: string | null | undefined) => { try { return v ? decrypt(v) : ''; } catch { return ''; } };

async function loadRun(id: string, requireFinal: boolean) {
  const run = await prisma.payrollRun.findUnique({ where: { publicId: id }, include: { payslips: { include: { employee: { select: { panNumber: true, gender: true } } }, orderBy: { id: 'asc' } } } });
  if (!run) throw notFound('Payroll run');
  if (requireFinal && !['finalised', 'paid'].includes(run.status)) throw conflict('Statutory and bank files are produced from a finalised run');
  if (!['review', 'finalised', 'paid'].includes(run.status)) throw conflict('Run has not been processed');
  return run;
}

function send(res: Response, name: string, type: string, body: string) {
  res.setHeader('Content-Type', `${type}; charset=utf-8`);
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(body);
}

const FILES = ['register', 'bank', 'pf-ecr', 'esi', 'pt', 'tds'] as const;

/** FR-PAY-010: payroll register, NEFT bank file and statutory returns (PF ECR, ESI, PT, TDS / 24Q data). Exports audited (FR-RPT-003). */
payrollFilesRouter.get('/payroll-runs/:id/files/:file', permit('payroll_runs:export'), async (req, res) => {
  const p = parse(z.object({ id: z.string().uuid(), file: z.enum(FILES) }).strict(), req.params);
  const run = await loadRun(p.id, p.file !== 'register');
  const period = ymd(run.period).slice(0, 7);
  const slips = run.payslips.map((s) => ({ s, x: s.snapshot as unknown as Snap }));
  let name = `${p.file}-${period}.csv`;
  let body: string;

  switch (p.file) {
    case 'register':
      body = csv([
        ['Emp Code', 'Name', 'Department', 'Calendar Days', 'Payable Days', 'LOP', 'Gross', 'EPF', 'ESI', 'PT', 'TDS', 'Total Deductions', 'Net Pay', 'Employer EPF', 'Employer EPS', 'Employer ESI', 'CTC Cost'],
        ...slips.map(({ s, x }) => [x.employee.code, x.employee.name, x.employee.department, x.days.calendar, x.days.payable, x.days.lop, Number(s.gross), x.statutory.epfEmployee, x.statutory.esiEmployee, x.statutory.pt, x.statutory.tds, Number(s.deductions), Number(s.net), x.statutory.epfEmployer, x.statutory.eps, x.statutory.esiEmployer, Number(s.employerCost)]),
      ]);
      break;
    case 'bank': // NEFT bulk upload layout
      body = csv([
        ['Beneficiary Name', 'Beneficiary Account Number', 'IFSC', 'Amount', 'Transaction Type', 'Narration'],
        ...slips.filter(({ s }) => Number(s.net) > 0).map(({ s, x }) => [x.employee.name, x.employee.bank ? safe(x.employee.bank.accountEnc) : 'MISSING', x.employee.bank?.ifsc ?? 'MISSING', Number(s.net).toFixed(2), 'NEFT', `SALARY ${period} ${x.employee.code}`]),
      ]);
      break;
    case 'pf-ecr': // EPFO ECR 2.0 text format, #~# separated
      name = `ECR-${period}.txt`;
      body = slips.filter(({ x }) => x.statutory.epfWage > 0).map(({ s, x }) => [
        x.employee.uan ?? 'UAN_MISSING', x.employee.name.toUpperCase(), Math.round(Number(s.gross)), Math.round(x.statutory.epfWage), Math.round(x.statutory.epsWage),
        Math.round(x.statutory.edliWage), x.statutory.epfEmployee, x.statutory.eps, x.statutory.epfEmployer, Math.round(x.statutory.ncpDays), 0,
      ].join('#~#')).join('\n') + '\n';
      send(res, name, 'text/plain', body);
      await audit(prisma, req.auth!, meta(req), { action: 'export', module: 'payroll.files', entityId: run.publicId, newValue: { file: p.file, rows: slips.length } });
      return;
    case 'esi': // ESIC monthly contribution upload
      body = csv([
        ['IP Number', 'IP Name', 'No of Days for which wages paid', 'Total Monthly Wages', 'Reason Code for Zero working days', 'Last Working Day', 'Employee Contribution', 'Employer Contribution'],
        ...slips.filter(({ x }) => x.statutory.esiWage > 0).map(({ x }) => [x.employee.esiNumber ?? 'IP_MISSING', x.employee.name, x.days.forSalary, Math.round(x.statutory.esiWage), x.days.forSalary > 0 ? '' : 1, '', x.statutory.esiEmployee, x.statutory.esiEmployer]),
      ]);
      break;
    case 'pt':
      body = csv([['State', 'Emp Code', 'Name', 'Gross', 'Professional Tax'], ...slips.filter(({ x }) => x.statutory.pt > 0).map(({ s, x }) => [x.employee.state, x.employee.code, x.employee.name, Number(s.gross), x.statutory.pt])]);
      break;
    case 'tds': // Form 24Q annexure data for the quarter's return
      body = csv([
        ['Emp Code', 'Name', 'PAN', 'Tax Regime', 'Taxable Salary (month)', 'TDS Deducted', 'Section', 'Date of Payment'],
        ...slips.map(({ s, x }) => [x.employee.code, x.employee.name, safe(s.employee.panNumber) || 'PANNOTAVBL', x.taxRegime === 'old' ? 'Old' : 'New (115BAC)', x.statutory.taxableThisMonth, x.statutory.tds, '192', run.paidAt ? ymd(run.paidAt) : '']),
      ]);
      break;
  }
  send(res, name, 'text/csv', body!);
  await audit(prisma, req.auth!, meta(req), { action: 'export', module: 'payroll.files', entityId: run.publicId, newValue: { file: p.file, rows: slips.length } });
});

/** Payslip PDF, rendered on demand from the frozen snapshot (identical every time). Viewing is audited (FR-DOC-005). */
payrollFilesRouter.get('/payslips/:id/download', permit('payslips:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const p = await prisma.payslip.findUnique({ where: { publicId: id }, include: { run: true, lines: true } });
  if (!p) throw notFound('Payslip');
  await assertEmployeeInScope(req.auth!, 'payslips:read', p.employeeId);
  if (!['finalised', 'paid'].includes(p.run.status) && !can(req.auth!, 'payroll_runs:read', 'all')) throw notFound('Payslip');
  const company = ((await prisma.setting.findUnique({ where: { key: 'company.profile' } }))?.value as { name?: string } | undefined)?.name ?? 'Company';
  const x = p.snapshot as unknown as Snap;
  const period = new Date(p.run.period).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  await audit(prisma, req.auth!, meta(req), { action: 'download', module: 'payslips', entityId: p.publicId });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="payslip-${x.employee.code}-${ymd(p.run.period).slice(0, 7)}.pdf"`);
  res.setHeader('Cache-Control', 'no-store');
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  doc.pipe(res);
  doc.fontSize(16).font('Helvetica-Bold').text(company, { align: 'center' });
  doc.fontSize(11).font('Helvetica').text(`Payslip for ${period}${p.run.status === 'review' ? '  (DRAFT)' : ''}`, { align: 'center' }).moveDown();

  const info: [string, string][] = [
    ['Employee', `${x.employee.name} (${x.employee.code})`], ['Designation', x.employee.designation ?? '-'], ['Department', x.employee.department ?? '-'],
    ['Date of Joining', x.employee.joiningDate], ['PAN', x.employee.pan ?? '-'], ['UAN', x.employee.uan ?? '-'], ['ESI No.', x.employee.esiNumber ?? '-'],
    ['Bank A/c', x.employee.bank ? `XXXX${x.employee.bank.last4} / ${x.employee.bank.ifsc}` : '-'],
    ['Days', `Calendar ${x.days.calendar} · Payable ${x.days.payable} · LOP ${x.days.lop} · Paid ${x.days.forSalary}`], ['Tax Regime', x.taxRegime === 'old' ? 'Old' : 'New (Sec 115BAC)'],
  ];
  doc.fontSize(9);
  for (const [k, v] of info) doc.font('Helvetica-Bold').text(`${k}: `, { continued: true }).font('Helvetica').text(v);
  doc.moveDown();

  const earn = p.lines.filter((l) => l.kind === 'earning').sort((a, b) => a.sortOrder - b.sortOrder);
  const ded = p.lines.filter((l) => l.kind === 'deduction').sort((a, b) => a.sortOrder - b.sortOrder);
  const top = doc.y;
  const row = (y: number, x0: number, a: string, b: string, bold = false) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').text(a, x0, y, { width: 170 }).text(b, x0 + 170, y, { width: 80, align: 'right' });
  };
  row(top, 40, 'Earnings', 'Amount (₹)'.replace('₹', 'Rs'), true);
  row(top, 300, 'Deductions', 'Amount (Rs)', true);
  doc.moveTo(40, top + 14).lineTo(555, top + 14).stroke();
  const n = Math.max(earn.length, ded.length);
  for (let i = 0; i < n; i++) {
    const y = top + 20 + i * 15;
    if (earn[i]) row(y, 40, earn[i].componentName, inr(Number(earn[i].amount)));
    if (ded[i]) row(y, 300, ded[i].componentName, inr(Number(ded[i].amount)));
  }
  const yT = top + 25 + n * 15;
  doc.moveTo(40, yT - 3).lineTo(555, yT - 3).stroke();
  row(yT, 40, 'Gross Earnings', inr(Number(p.gross)), true);
  row(yT, 300, 'Total Deductions', inr(Number(p.deductions)), true);
  doc.fontSize(12).font('Helvetica-Bold').text(`Net Pay: Rs ${inr(Number(p.net))}`, 40, yT + 30);
  doc.fontSize(9).font('Helvetica').text(amountInWords(Number(p.net)), 40, yT + 48);
  const er = p.lines.filter((l) => l.kind === 'employer');
  if (er.length) doc.moveDown().fontSize(8).fillColor('#555').text(`Employer contributions (not deducted): ${er.map((l) => `${l.componentName} Rs ${inr(Number(l.amount))}`).join(' · ')}`, 40);
  doc.moveDown(2).fontSize(8).fillColor('#777').text('This is a computer-generated payslip and does not require a signature.', 40, undefined, { align: 'center' });
  doc.end();
});

// ---------------- Form 16 Part B (annexure of salary and TDS) ----------------
/**
 * Part B is built from the year's finalised payslips. Part A (TDS deposited, challans) must be
 * downloaded from TRACES by the employer; this document says so on its face.
 */
payrollFilesRouter.get('/form16/:fy', permit('payslips:read'), async (req, res) => {
  const { fy } = parse(z.object({ fy: z.coerce.number().int().min(2020).max(2100) }).strict(), req.params);
  const q = parse(z.object({ employeeId: z.string().uuid().optional() }).strict(), req.query);
  const emp = q.employeeId
    ? await prisma.employee.findUnique({ where: { publicId: q.employeeId }, include: { designation: true } })
    : req.auth!.employeeId ? await prisma.employee.findUnique({ where: { id: req.auth!.employeeId }, include: { designation: true } }) : null;
  if (!emp) throw notFound('Employee');
  await assertEmployeeInScope(req.auth!, 'payslips:read', emp.id);
  const slips = await prisma.payslip.findMany({
    where: { employeeId: emp.id, run: { status: { in: ['finalised', 'paid'] }, period: { gte: new Date(Date.UTC(fy, 3, 1)), lt: new Date(Date.UTC(fy + 1, 3, 1)) } } },
    include: { run: true }, orderBy: { run: { period: 'asc' } },
  });
  if (!slips.length) throw notFound('Finalised payslips for that year');
  type S = { statutory: { taxableThisMonth: number; tds: number; pt: number; epfEmployee: number }; taxRegime: 'old' | 'new'; employee: { pan: string | null } };
  const snaps = slips.map((s) => s.snapshot as unknown as S);
  const gross = slips.reduce((a, s) => a + Number(s.gross), 0);
  const taxable = snaps.reduce((a, s) => a + Number(s.statutory.taxableThisMonth ?? 0), 0);
  const tds = snaps.reduce((a, s) => a + Number(s.statutory.tds ?? 0), 0);
  const pt = snaps.reduce((a, s) => a + Number(s.statutory.pt ?? 0), 0);
  const regimeName = snaps.at(-1)!.taxRegime;
  const structure = await prisma.salaryStructure.findFirst({ where: { employeeId: emp.id }, orderBy: { effectiveFrom: 'desc' } });
  const regimes = await taxRegimes();
  const r = pickRegime(regimes, fy, regimeName);
  const t = taxBreakdown(taxable, r, Number(structure?.declaredDeductions ?? 0));
  const company = ((await prisma.setting.findUnique({ where: { key: 'company.profile' } }))?.value as { name?: string } | undefined)?.name ?? 'Company';
  await audit(prisma, req.auth!, meta(req), { action: 'download', module: 'payroll.form16', entityId: emp.publicId, newValue: { fy } });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="form16-partB-${emp.employeeCode}-FY${fy}-${String(fy + 1).slice(2)}.pdf"`);
  const doc = new PDFDocument({ size: 'A4', margin: 48 });
  doc.pipe(res);
  doc.font('Helvetica-Bold').fontSize(14).text('FORM No. 16 — PART B', { align: 'center' });
  doc.font('Helvetica').fontSize(9).text('Details of salary paid and tax deducted (Annexure). Part A must be generated from TRACES.', { align: 'center' }).moveDown();
  const kv = (k: string, v: string) => doc.font('Helvetica-Bold').text(`${k}: `, { continued: true }).font('Helvetica').text(v);
  doc.fontSize(10);
  kv('Employer', company); kv('Employee', `${[emp.firstName, emp.lastName].filter(Boolean).join(' ')} (${emp.employeeCode})`);
  kv('Designation', emp.designation?.name ?? '-'); kv('PAN of employee', snaps.at(-1)!.employee.pan ?? 'Not furnished');
  kv('Financial year', `${fy}-${String(fy + 1).slice(2)}`); kv('Assessment year', `${fy + 1}-${String(fy + 2).slice(2)}`);
  kv('Tax regime', regimeName === 'new' ? 'New (s.115BAC)' : 'Old'); kv('Months covered', String(slips.length));
  doc.moveDown();
  const rows: [string, number][] = [
    ['1. Gross salary paid', gross],
    ['2. Less: exempt / non-taxable payments (reimbursements etc.)', gross - taxable],
    ['3. Taxable salary', taxable],
    ['4. Standard deduction u/s 16(ia)', t.standardDeduction],
    ['5. Professional tax deducted (for information; deductible u/s 16(iii) in the old regime only)', pt],
    ['6. Deductions under Chapter VI-A (declared)', t.chapterVIA],
    ['7. Total taxable income', t.taxable],
    ['8. Tax on total income', t.taxOnIncome],
    ['9. Rebate u/s 87A', t.rebate87A],
    ['10. Surcharge', t.surcharge],
    ['11. Health and education cess', t.cess],
    ['12. Tax payable', t.totalTax],
    ['13. Tax deducted at source (u/s 192)', tds],
    ['14. Tax payable / (refundable)', t.totalTax - tds],
  ];
  for (const [k, v] of rows) {
    const y = doc.y;
    doc.font(/^(3|7|12|14)\./.test(k) ? 'Helvetica-Bold' : 'Helvetica').text(k, 48, y, { width: 380 }).text(inr(v), 430, y, { width: 117, align: 'right' });
    doc.moveDown(0.3);
  }
  doc.moveDown().fontSize(8).font('Helvetica').fillColor('#555').text('Generated from payroll records. Figures assume declarations as recorded in the salary structure; verify before issue.');
  doc.end();
});
