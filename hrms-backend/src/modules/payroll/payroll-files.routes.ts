import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import PDFDocument from 'pdfkit';
import { prisma, withTx } from '../../lib/prisma';
import { defaultEntity, packCodeFor } from '../org/entities';
import { getPack } from '../../packs/registry';
import { csv } from '../../lib/csv';
import { join } from 'node:path';

const ARABIC_FONT = join(__dirname, '../../../assets/fonts/NotoSansArabic-Regular.ttf');
const ARABIC_FONT_BOLD = join(__dirname, '../../../assets/fonts/NotoSansArabic-Bold.ttf');
import { parse, idParam } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { conflict, notFound } from '../../lib/errors';
import { decrypt } from '../../lib/crypto';
import { ymd } from '../../lib/dates';
import { permit } from '../../middleware/core';
import { assertEmployeeInScope, can } from '../rbac/rbac.service';
import { inr } from '../gst/gst';
import { annualStatement } from '../../packs/in/certificate';

export const payrollFilesRouter = Router();

type Snap = {
  employee: { code: string; name: string; designation: string | null; department: string | null; location: string | null; state: string | null; joiningDate: string; uan: string | null; esiNumber: string | null; pan: string | null; bank: { last4: string; ifsc: string; accountEnc: string } | null };
  taxRegime: string; days: { calendar: number; payable: number; lop: number; forSalary: number };
  statutory: { pfWage: number; epfWage: number; epsWage: number; edliWage: number; epfEmployee: number; epfEmployer: number; eps: number; esiWage: number; esiEmployee: number; esiEmployer: number; pt: number; tds: number; taxableThisMonth: number; ncpDays: number };
};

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
/** v0.3 file names kept for the frontend; each maps to a file of the run's pack. */
const LEGACY_FILE: Record<string, string> = { bank: 'neft', 'pf-ecr': 'pf_ecr', esi: 'esi', pt: 'pt', tds: 'tds' };

/** FR-PAY-010: payroll register (core). Pack files (bank, statutory returns) come from buildPackFile. Exports audited (FR-RPT-003). */
payrollFilesRouter.get('/payroll-runs/:id/files/:file', permit('payroll_runs:export'), async (req, res) => {
  const p = parse(z.object({ id: z.string().uuid(), file: z.enum(FILES) }).strict(), req.params);
  if (p.file !== 'register') return buildPackFile(req, res, p.id, LEGACY_FILE[p.file]);
  const run = await loadRun(p.id, false);
  const period = ymd(run.period).slice(0, 7);
  const slips = run.payslips.map((s) => ({ s, x: s.snapshot as unknown as { employee: { code: string; name: string; department: string | null }; days: Snap['days']; statutory: Record<string, unknown>; pack?: { code: string } } }));
  // Pack totals become extra columns (India: EPF, ESI, PT, TDS; UAE: pension).
  const entity = run.legalEntityId ? await prisma.legalEntity.findUnique({ where: { id: run.legalEntityId } }) : await defaultEntity();
  const pack = getPack(packCodeFor(entity!, run.period));
  const cols = Object.entries(pack.totals);
  const body = csv([
    ['Emp Code', 'Name', 'Department', 'Calendar Days', 'Payable Days', 'LOP', 'Gross', ...cols.map(([k]) => k.toUpperCase()), 'Total Deductions', 'Net Pay', 'Employer Cost', 'Currency'],
    ...slips.map(({ s, x }) => [x.employee.code, x.employee.name, x.employee.department, x.days.calendar, x.days.payable, x.days.lop, Number(s.gross),
      ...cols.map(([, keys]) => keys.reduce((a, k) => a + Number(x.statutory[k] ?? 0), 0)), Number(s.deductions), Number(s.net), Number(s.employerCost), run.currency]),
  ]);
  send(res, `register-${period}.csv`, 'text/csv', body);
  await audit(prisma, req.auth!, meta(req), { action: 'export', module: 'payroll.files', entityId: run.publicId, newValue: { file: p.file, rows: slips.length } });
});

/** Payslip PDF, rendered on demand from the frozen snapshot (identical every time). Viewing is audited (FR-DOC-005). */
payrollFilesRouter.get('/payslips/:id/download', permit('payslips:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const p = await prisma.payslip.findUnique({ where: { publicId: id }, include: { run: true, lines: true } });
  // (pack and language resolved below from the run's entity and month)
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
  const ent = p.run.legalEntityId ? await prisma.legalEntity.findUnique({ where: { id: p.run.legalEntityId } }) : await defaultEntity();
  const pack = getPack(packCodeFor(ent!, p.run.period));
  const arabic = !!pack.documentLanguages?.includes('ar');
  const t = (k: string) => pack.translations?.ar?.[k];
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  if (arabic) { doc.registerFont('ar', ARABIC_FONT); doc.registerFont('ar-bold', ARABIC_FONT_BOLD); }
  doc.pipe(res);
  doc.fontSize(16).font('Helvetica-Bold').text(ent?.name ?? company, { align: 'center' }); // FR-JUR-001: the employing entity
  doc.fontSize(11).font('Helvetica').text(`Payslip for ${period}${p.run.status === 'review' ? '  (DRAFT)' : ''}`, { align: 'center' });
  if (arabic) doc.font('ar').fontSize(11).text(t('payslip')!, { align: 'center', features: ['rtla'] });
  doc.moveDown();

  const info: [string, string][] = [
    ['Employee', `${x.employee.name} (${x.employee.code})`], ['Designation', x.employee.designation ?? '-'], ['Department', x.employee.department ?? '-'],
    ['Date of Joining', x.employee.joiningDate],
    // Country identifiers come from the pack: India shows its tax and social-security numbers; others do not.
    ...(pack.code === 'IN' ? [['PAN', x.employee.pan ?? '-'], ['UAN', x.employee.uan ?? '-'], ['ESI No.', x.employee.esiNumber ?? '-']] as [string, string][] : []),
    ['Bank A/c', x.employee.bank ? `XXXX${x.employee.bank.last4}${x.employee.bank.ifsc ? ` / ${x.employee.bank.ifsc}` : ''}` : '-'],
    ['Days', `Calendar ${x.days.calendar} · Payable ${x.days.payable} · LOP ${x.days.lop} · Paid ${x.days.forSalary}`],
    ...(pack.code === 'IN' ? [['Tax Regime', x.taxRegime === 'old' ? 'Old' : 'New (Sec 115BAC)']] as [string, string][] : []),
  ];
  doc.fontSize(9);
  for (const [k, v] of info) doc.font('Helvetica-Bold').text(`${k}: `, { continued: true }).font('Helvetica').text(v);
  doc.moveDown();

  const earn = p.lines.filter((l) => l.kind === 'earning').sort((a, b) => a.sortOrder - b.sortOrder);
  const ded = p.lines.filter((l) => l.kind === 'deduction').sort((a, b) => a.sortOrder - b.sortOrder);
  const cur = p.currency === 'INR' ? 'Rs' : p.currency;
  const top = doc.y;
  // FR-LOC-001: Arabic labels sit right-aligned under the English ones; amounts stay in Latin digits.
  const row = (y: number, x0: number, a: string, b: string, bold = false, ar?: string) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).text(a, x0, y, { width: 170 }).text(b, x0 + 170, y, { width: 80, align: 'right' });
    if (arabic && ar) doc.font(bold ? 'ar-bold' : 'ar').fontSize(8).text(ar, x0, y + 10, { width: 165, align: 'right', features: ['rtla'] });
  };
  const step = arabic ? 24 : 15;
  row(top, 40, 'Earnings', `Amount (${cur})`, true, t('earnings'));
  row(top, 300, 'Deductions', `Amount (${cur})`, true, t('deductions'));
  doc.moveTo(40, top + step - 1).lineTo(555, top + step - 1).stroke();
  const n = Math.max(earn.length, ded.length);
  for (let i = 0; i < n; i++) {
    const y = top + step + 5 + i * step;
    if (earn[i]) row(y, 40, earn[i].componentName, inr(Number(earn[i].amount)), false, t(earn[i].componentCode));
    if (ded[i]) row(y, 300, ded[i].componentName, inr(Number(ded[i].amount)), false, t(ded[i].componentCode));
  }
  const yT = top + step + 10 + n * step;
  doc.moveTo(40, yT - 3).lineTo(555, yT - 3).stroke();
  row(yT, 40, 'Gross Earnings', inr(Number(p.gross)), true, t('gross'));
  row(yT, 300, 'Total Deductions', inr(Number(p.deductions)), true, t('totalDeductions'));
  const yN = yT + step + 12;
  doc.fontSize(12).font('Helvetica-Bold').text(`Net Pay: ${cur} ${inr(Number(p.net))}`, 40, yN);
  if (arabic) doc.font('ar-bold').fontSize(11).text(t('net')!, 300, yN, { width: 255, align: 'right', features: ['rtla'] });
  doc.fontSize(9).font('Helvetica').text(pack.amountInWords(Number(p.net), p.currency), 40, yN + 18);
  const er = p.lines.filter((l) => l.kind === 'employer');
  if (er.length) doc.moveDown().fontSize(8).fillColor('#555').text(`Employer contributions (not deducted): ${er.map((l) => `${l.componentName} ${cur} ${inr(Number(l.amount))}`).join(' · ')}`, 40);
  doc.moveDown(2).fontSize(8).fillColor('#777').text('This is a computer-generated payslip and does not require a signature.', 40, undefined, { align: 'center' });
  if (arabic) doc.font('ar').text(t('computer')!, 40, undefined, { align: 'center', features: ['rtla'] });
  doc.end();
});

// JD-9 / FR-PAY-014: the annual salary annexure is a payroll review copy.
payrollFilesRouter.get('/form16/:fy', permit('payslips:read'), async (req, res) => {
  const { fy } = parse(z.object({ fy: z.coerce.number().int().min(2020).max(2100) }).strict(), req.params);
  const q = parse(z.object({ employeeId: z.string().uuid().optional() }).strict(), req.query);
  const emp = q.employeeId
    ? await prisma.employee.findUnique({ where: { publicId: q.employeeId }, include: { designation: true } })
    : req.auth!.employeeId ? await prisma.employee.findUnique({ where: { id: req.auth!.employeeId }, include: { designation: true } }) : null;
  if (!emp) throw notFound('Employee');
  await assertEmployeeInScope(req.auth!, 'payslips:read', emp.id);
  const { forms, pan, months, gross, taxable, exemption, pt, basis, tax, deducted, balance } = await annualStatement(prisma, emp, fy);
  const company = ((await prisma.setting.findUnique({ where: { key: 'company.profile' } }))?.value as { name?: string } | undefined)?.name ?? 'Company';
  await withTx(tx => audit(tx, req.auth!, meta(req), { action: 'download', module: 'payroll.form16', entityId: emp.publicId, newValue: { fy } }));

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${forms.annualCertificate.replace(' ', '').toLowerCase()}-review-${emp.employeeCode}-${fy}-${String(fy + 1).slice(2)}.pdf"`);
  const doc = new PDFDocument({ size: 'A4', margin: 48 });
  doc.pipe(res);
  doc.font('Helvetica-Bold').fontSize(14).text(`${forms.annualCertificate.toUpperCase()} — ${fy >= 2026 ? 'PART C (ANNEXURE I)' : 'PART B'}`, { align: 'center' });
  doc.font('Helvetica').fontSize(9).text(forms.act, { align: 'center' });
  doc.text('Payroll review copy only. Obtain the official certificate from TRACES.', { align: 'center' }).moveDown();
  const kv = (k: string, v: string) => doc.font('Helvetica-Bold').text(`${k}: `, { continued: true }).font('Helvetica').text(v);
  doc.fontSize(10);
  kv('Employer', company);
  kv('Employee', `${[emp.firstName, emp.lastName].filter(Boolean).join(' ')} (${emp.employeeCode})`);
  kv('Designation', emp.designation?.name ?? '-');
  kv('PAN of employee', pan ?? 'Not furnished');
  if (fy >= 2026) kv('Tax year', `${fy}-${String(fy + 1).slice(2)}`);
  else { kv('Financial year', `${fy}-${String(fy + 1).slice(2)}`); kv('Assessment year', `${fy + 1}-${String(fy + 2).slice(2)}`); }
  kv('Tax regime', basis.regime.regime === 'new' ? 'New' : 'Old');
  kv('Months covered', String(months));
  kv('Declaration basis', basis.submissionNo === null ? 'Salary structure' : 'Approved employee declaration');
  doc.moveDown();
  const rows: [string, number, boolean?][] = [
    ['Gross salary from this employer', gross],
    ['Less exempt and non-taxable payments', gross - taxable],
    ['Salary reported from previous employment', basis.prevEmployerIncome],
    ['Less exempt house rent allowance', exemption],
    ['Salary before deductions', tax.grossIncome, true],
    ['Standard deduction', tax.standardDeduction],
    ['Professional tax withheld (informational)', pt],
    ['Other eligible deductions', tax.chapterVIA],
    ['Total taxable income', tax.taxable, true],
    ['Tax on total income', tax.taxOnIncome],
    ['Rebate and marginal relief', tax.rebate87A],
    ['Surcharge', tax.surcharge],
    ['Health and education cess', tax.cess],
    ['Tax payable', tax.totalTax, true],
    ['Tax withheld by this employer', deducted],
    ['Tax reported withheld by previous employers', basis.prevEmployerTds],
    ['Balance payable / (refundable)', balance, true],
  ];
  for (const [label, value, bold] of rows) {
    const y = doc.y;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').text(label, 48, y, { width: 370 }).text(inr(value), 420, y, { width: 127, align: 'right' });
    doc.moveDown(0.4);
  }
  doc.moveDown().fontSize(8).font('Helvetica').fillColor('#555').text('Amounts in INR. Payroll must review the figures and supporting declarations before issue.', 48, doc.y, { width: 499 });
  doc.end();
});

/**
 * FR-JUR-003 / review R5: files declared by the run's jurisdiction pack (e.g. UAE WPS SIF). Finalised runs only;
 * bank numbers are decrypted only here, for the file, and the export is audited.
 */
payrollFilesRouter.get('/payroll-runs/:id/pack-files/:code', permit('payroll_runs:export'), async (req, res) => {
  const p = parse(z.object({ id: z.string().uuid(), code: z.string().regex(/^[a-z0-9_]{1,40}$/) }).strict(), req.params);
  await buildPackFile(req, res, p.id, p.code);
});

async function buildPackFile(req: Request, res: Response, runId: string, code: string) {
  const p = { code };
  const run = await loadRun(runId, true);
  const entity = run.legalEntityId ? await prisma.legalEntity.findUnique({ where: { id: run.legalEntityId } }) : await defaultEntity();
  const file = getPack(packCodeFor(entity!, run.period)).files.find((f) => f.code === p.code);
  if (!file) throw notFound('File for this pack');
  const lines = await prisma.payslipLine.findMany({ where: { payslipId: { in: run.payslips.map((s) => s.id) } } });
  const out = file.build({
    run: { publicId: run.publicId, period: run.period, paidAt: run.paidAt, currency: run.currency },
    entity: { name: entity!.name, registrations: entity!.registrations as Record<string, unknown> },
    slips: run.payslips.map((s) => {
      const snap = s.snapshot as unknown as { employee: Record<string, unknown> & { bank?: { accountEnc?: string } | null } };
      return {
        gross: Number(s.gross), net: Number(s.net),
        snapshot: { ...snap, employee: { ...snap.employee, iban: safe(snap.employee.bank?.accountEnc ?? null), ifsc: (snap.employee.bank as { ifsc?: string } | null)?.ifsc, panFull: safe(s.employee.panNumber), bank: undefined } },
        lines: lines.filter((l) => l.payslipId === s.id).map((l) => ({ code: l.componentCode, kind: l.kind, amount: Number(l.amount) })),
      };
    }),
  });
  await withTx((tx) => audit(tx, req.auth!, meta(req), { action: 'export', module: 'payroll.files', entityId: run.publicId, newValue: { file: p.code, records: run.payslips.length } }));
  send(res, out.name, out.mime, out.body);
}
