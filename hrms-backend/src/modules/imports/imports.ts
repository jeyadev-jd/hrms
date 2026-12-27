import ExcelJS from 'exceljs';
import { z } from 'zod';
import type { ImportType } from '@prisma/client';
import { prisma, withTx, type Tx } from '../../lib/prisma';
import { audit } from '../../lib/audit';
import { encrypt, blindIndex } from '../../lib/crypto';
import { toDate } from '../../lib/dates';
import { getObject } from '../../lib/storage';
import { notify } from '../../lib/jobs';
import { nextEmployeeCode } from '../employees/employees.service';
import { creditOnJoin } from '../leave/leave.service';
import { lockBalance, post } from '../leave/ledger';

/** FR-DIM-001..004: spreadsheet imports, dry run first, all-or-nothing commit. */
import { createChecklist } from '../checklists/checklists';
export const MAX_ROWS = 5000;

export const COLUMNS: Record<ImportType, { key: string; required?: boolean; note?: string }[]> = {
  employees: [
    { key: 'employeeCode', note: 'blank = auto' }, { key: 'firstName', required: true }, { key: 'lastName' }, { key: 'workEmail' }, { key: 'phone' },
    { key: 'gender' }, { key: 'dateOfBirth', note: 'YYYY-MM-DD' }, { key: 'joiningDate', required: true, note: 'YYYY-MM-DD' }, { key: 'probationEndDate' },
    { key: 'employmentType', note: 'full_time|part_time|contract|intern' }, { key: 'departmentCode' }, { key: 'designationCode' }, { key: 'locationName' },
    { key: 'managerCode' }, { key: 'panNumber' }, { key: 'uan' }, { key: 'esiNumber' },
  ],
  leave_balances: [{ key: 'employeeCode', required: true }, { key: 'leaveTypeCode', required: true }, { key: 'year', required: true }, { key: 'openingDays', required: true }],
  salary_structures: [
    { key: 'employeeCode', required: true }, { key: 'effectiveFrom', required: true }, { key: 'ctcAnnual', required: true }, { key: 'taxRegime', note: 'new|old' },
    { key: 'BASIC', note: 'monthly; add a column per component code' }, { key: 'HRA' }, { key: 'SPECIAL' },
  ],
};

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
const opt = (s: z.ZodTypeAny) => s.optional();
const SCHEMAS = {
  employees: z.object({
    employeeCode: opt(z.string().regex(/^[A-Z0-9-]{2,30}$/i)), firstName: z.string().min(1).max(80), lastName: opt(z.string().max(80)),
    workEmail: opt(z.string().email().max(254)), phone: opt(z.string().regex(/^\+?[0-9]{7,15}$/)), gender: opt(z.string().max(20)), dateOfBirth: opt(ymd),
    joiningDate: ymd, probationEndDate: opt(ymd), employmentType: opt(z.enum(['full_time', 'part_time', 'contract', 'intern'])),
    departmentCode: opt(z.string()), designationCode: opt(z.string()), locationName: opt(z.string()), managerCode: opt(z.string()),
    panNumber: opt(z.string().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'invalid PAN')), uan: opt(z.string().regex(/^\d{12}$/)), esiNumber: opt(z.string().regex(/^\d{10,17}$/)),
  }),
  leave_balances: z.object({ employeeCode: z.string(), leaveTypeCode: z.string(), year: z.coerce.number().int().min(2000).max(2100), openingDays: z.coerce.number().min(0).max(365).multipleOf(0.5) }),
  salary_structures: z.object({ employeeCode: z.string(), effectiveFrom: ymd, ctcAnnual: z.coerce.number().positive(), taxRegime: z.enum(['new', 'old']).default('new') }).passthrough(),
} as const;

type RowErr = { row: number; field?: string; message: string };

function cellText(v: ExcelJS.CellValue): string | undefined {
  if (v == null || v === '') return undefined;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object' && 'text' in v) return String((v as { text: unknown }).text).trim();
  if (typeof v === 'object' && 'result' in v) return cellText((v as { result: ExcelJS.CellValue }).result);
  return String(v).trim() || undefined;
}

export async function readSheet(buf: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) return { headers: [], rows: [] };
  const headers = (ws.getRow(1).values as ExcelJS.CellValue[]).slice(1).map((h) => cellText(h) ?? '');
  const rows: { n: number; data: Record<string, string | undefined> }[] = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const vals = (row.values as ExcelJS.CellValue[]).slice(1);
    const data = Object.fromEntries(headers.map((h, i) => [h, cellText(vals[i])]));
    if (Object.values(data).some((v) => v !== undefined)) rows.push({ n, data });
  });
  return { headers, rows };
}

export async function templateFor(type: ImportType) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(type);
  ws.columns = COLUMNS[type].map((c) => ({ header: c.key, key: c.key, width: Math.max(14, c.key.length + 4) }));
  ws.getRow(1).font = { bold: true };
  const notes = wb.addWorksheet('notes');
  notes.addRows([['column', 'required', 'note'], ...COLUMNS[type].map((c) => [c.key, c.required ? 'yes' : '', c.note ?? ''])]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Validate (and, when commit=true, write) every row. Writing happens in one transaction. */
async function process(tx: Tx, type: ImportType, rows: { n: number; data: Record<string, string | undefined> }[], commit: boolean, actor: bigint) {
  const errors: RowErr[] = [];
  const emps = new Map((await tx.employee.findMany({ select: { id: true, employeeCode: true } })).map((e) => [e.employeeCode.toUpperCase(), e.id]));
  const seenCodes = new Set<string>();

  if (type === 'employees') {
    const [depts, desigs, locs, emails] = await Promise.all([
      tx.department.findMany({ select: { id: true, code: true } }), tx.designation.findMany({ select: { id: true, code: true } }),
      tx.location.findMany({ select: { id: true, name: true } }), tx.employee.findMany({ where: { workEmail: { not: null } }, select: { workEmail: true } }),
    ]);
    const dMap = new Map(depts.map((d) => [d.code.toUpperCase(), d.id])), gMap = new Map(desigs.map((d) => [d.code.toUpperCase(), d.id]));
    const lMap = new Map(locs.map((l) => [l.name.toLowerCase(), l.id])), emailSet = new Set(emails.map((e) => e.workEmail!.toLowerCase()));
    const fileCodes = new Set(rows.map((r) => r.data.employeeCode?.toUpperCase()).filter(Boolean) as string[]);
    for (const r of rows) {
      const p = SCHEMAS.employees.safeParse(r.data);
      if (!p.success) { for (const i of p.error.issues) errors.push({ row: r.n, field: String(i.path[0] ?? ''), message: i.message }); continue; }
      const b = p.data as z.infer<typeof SCHEMAS.employees>;
      const code = b.employeeCode?.toUpperCase();
      if (code && (emps.has(code) || seenCodes.has(code))) errors.push({ row: r.n, field: 'employeeCode', message: 'already exists' });
      if (code) seenCodes.add(code);
      if (b.workEmail && emailSet.has(b.workEmail.toLowerCase())) errors.push({ row: r.n, field: 'workEmail', message: 'already in use' });
      if (b.workEmail) emailSet.add(b.workEmail.toLowerCase());
      if (b.departmentCode && !dMap.has(b.departmentCode.toUpperCase())) errors.push({ row: r.n, field: 'departmentCode', message: 'unknown department' });
      if (b.designationCode && !gMap.has(b.designationCode.toUpperCase())) errors.push({ row: r.n, field: 'designationCode', message: 'unknown designation' });
      if (b.locationName && !lMap.has(b.locationName.toLowerCase())) errors.push({ row: r.n, field: 'locationName', message: 'unknown location' });
      if (b.managerCode && !emps.has(b.managerCode.toUpperCase()) && !fileCodes.has(b.managerCode.toUpperCase())) errors.push({ row: r.n, field: 'managerCode', message: 'unknown manager' });
    }
    if (!commit || errors.length) return errors;
    const created = new Map<string, bigint>();
    const pendingManagers: [bigint, string][] = [];
    for (const r of rows) {
      const b = SCHEMAS.employees.parse(r.data) as z.infer<typeof SCHEMAS.employees>;
      const e = await tx.employee.create({
        data: {
          employeeCode: b.employeeCode?.toUpperCase() ?? (await nextEmployeeCode(tx)), firstName: b.firstName, lastName: b.lastName, workEmail: b.workEmail?.toLowerCase(),
          phone: b.phone, gender: b.gender, dateOfBirth: b.dateOfBirth ? toDate(b.dateOfBirth) : undefined, joiningDate: toDate(b.joiningDate),
          probationEndDate: b.probationEndDate ? toDate(b.probationEndDate) : undefined, employmentType: b.employmentType,
          departmentId: b.departmentCode ? dMap.get(b.departmentCode.toUpperCase()) : undefined, designationId: b.designationCode ? gMap.get(b.designationCode.toUpperCase()) : undefined,
          locationId: b.locationName ? lMap.get(b.locationName.toLowerCase()) : undefined, panNumber: b.panNumber ? encrypt(b.panNumber) : undefined, panBidx: b.panNumber ? blindIndex('tax_id', b.panNumber) : undefined, uan: b.uan, esiNumber: b.esiNumber,
        },
      });
      await createChecklist(tx, e.id, 'onboarding', e.joiningDate); // FR-LTR-002
      created.set(e.employeeCode, e.id);
      if (b.managerCode) pendingManagers.push([e.id, b.managerCode.toUpperCase()]);
      await creditOnJoin(tx, e.id, b.joiningDate, actor);
    }
    for (const [id, mc] of pendingManagers) await tx.employee.update({ where: { id }, data: { managerId: emps.get(mc) ?? created.get(mc) } });
    return errors;
  }

  if (type === 'leave_balances') {
    const types = new Map((await tx.leaveType.findMany()).map((t) => [t.code.toUpperCase(), t.id]));
    const keys = new Set<string>();
    for (const r of rows) {
      const p = SCHEMAS.leave_balances.safeParse(r.data);
      if (!p.success) { for (const i of p.error.issues) errors.push({ row: r.n, field: String(i.path[0] ?? ''), message: i.message }); continue; }
      const k = `${p.data.employeeCode.toUpperCase()}|${p.data.leaveTypeCode.toUpperCase()}|${p.data.year}`;
      if (!emps.has(p.data.employeeCode.toUpperCase())) errors.push({ row: r.n, field: 'employeeCode', message: 'unknown employee' });
      if (!types.has(p.data.leaveTypeCode.toUpperCase())) errors.push({ row: r.n, field: 'leaveTypeCode', message: 'unknown leave type' });
      if (keys.has(k)) errors.push({ row: r.n, message: 'duplicate row' });
      keys.add(k);
    }
    if (!commit || errors.length) return errors;
    for (const r of rows) {
      const b = SCHEMAS.leave_balances.parse(r.data);
      const k = { employeeId: emps.get(b.employeeCode.toUpperCase())!, leaveTypeId: types.get(b.leaveTypeCode.toUpperCase())!, year: b.year };
      await lockBalance(tx, k);
      if (b.openingDays > 0) await post(tx, k, 'credit', b.openingDays, { note: 'Opening balance (import)', createdBy: actor });
    }
    return errors;
  }

  // salary structures
  const comps = new Map((await tx.salaryComponent.findMany({ where: { isActive: true } })).map((c) => [c.code.toUpperCase(), c.id]));
  const fixed = new Set(['employeeCode', 'effectiveFrom', 'ctcAnnual', 'taxRegime']);
  for (const r of rows) {
    const p = SCHEMAS.salary_structures.safeParse(r.data);
    if (!p.success) { for (const i of p.error.issues) errors.push({ row: r.n, field: String(i.path[0] ?? ''), message: i.message }); continue; }
    const code = p.data.employeeCode.toUpperCase();
    const empId = emps.get(code);
    if (!empId) errors.push({ row: r.n, field: 'employeeCode', message: 'unknown employee' });
    if (seenCodes.has(code)) errors.push({ row: r.n, field: 'employeeCode', message: 'one structure per employee per file' });
    seenCodes.add(code);
    const lines = Object.entries(r.data).filter(([k, v]) => !fixed.has(k) && v !== undefined);
    if (!lines.length) errors.push({ row: r.n, message: 'at least one component column is required' });
    for (const [k, v] of lines) {
      if (!comps.has(k.toUpperCase())) errors.push({ row: r.n, field: k, message: 'unknown salary component' });
      else if (!(Number(v) >= 0)) errors.push({ row: r.n, field: k, message: 'must be a number' });
    }
    if (empId && (await tx.salaryStructure.findFirst({ where: { employeeId: empId, effectiveFrom: { gte: toDate(p.data.effectiveFrom) } } })))
      errors.push({ row: r.n, field: 'effectiveFrom', message: 'a structure already starts on or after this date' });
  }
  if (!commit || errors.length) return errors;
  for (const r of rows) {
    const b = SCHEMAS.salary_structures.parse(r.data);
    const employeeId = emps.get(b.employeeCode.toUpperCase())!;
    const from = toDate(b.effectiveFrom);
    await tx.salaryStructure.updateMany({ where: { employeeId, effectiveTo: null }, data: { effectiveTo: new Date(from.getTime() - 86_400_000) } });
    await tx.salaryStructure.create({
      data: {
        employeeId, effectiveFrom: from, ctcAnnual: b.ctcAnnual, taxRegime: b.taxRegime, createdBy: actor,
        lines: { create: Object.entries(r.data).filter(([k, v]) => !fixed.has(k) && v !== undefined).map(([k, v]) => ({ componentId: comps.get(k.toUpperCase())!, monthlyAmount: Number(v) })) },
      },
    });
    await tx.employmentHistory.create({ data: { employeeId, field: 'salary', newValue: `CTC ${b.ctcAnnual} (import)`, effectiveFrom: from, changedBy: actor } });
  }
  return errors;
}

/** Worker entry point. Dry run → status validated; commit → completed, or failed with row errors and nothing written. */
export async function runImport(publicId: string) {
  const job = await prisma.importJob.findUnique({ where: { publicId } });
  if (!job || !['queued'].includes(job.status)) return;
  await prisma.importJob.update({ where: { id: job.id }, data: { status: 'running' } });
  let errors: RowErr[] = [];
  let total = 0;
  let skipped = 0;
  try {
    const { headers, rows } = await readSheet(await getObject(job.storageKey));
    total = rows.length;
    const missing = COLUMNS[job.type].filter((c) => c.required && !headers.includes(c.key)).map((c) => c.key);
    if (missing.length) errors = [{ row: 1, message: `missing columns: ${missing.join(', ')}` }];
    else if (!rows.length) errors = [{ row: 2, message: 'no data rows' }];
    else if (rows.length > MAX_ROWS) errors = [{ row: 1, message: `limit is ${MAX_ROWS} rows per file` }];
    else if (job.dryRun) errors = await withTx((tx) => process(tx, job.type, rows, false, job.createdBy));
    else errors = await withTx(async (tx) => {
      let todo = rows;
      if (job.skipInvalid) {
        // Re-validate inside this transaction; write only rows with no problems.
        const bad = new Set((await process(tx, job.type, rows, false, job.createdBy)).map((x) => x.row));
        todo = rows.filter((r) => !bad.has(r.n));
        skipped = rows.length - todo.length;
        if (!todo.length) throw Object.assign(new Error('rows invalid'), { rowErrors: [{ row: 0, message: 'no valid rows to write' }] });
      }
      const errs = await process(tx, job.type, todo, true, job.createdBy);
      if (errs.length) throw Object.assign(new Error('rows invalid'), { rowErrors: errs });
      await audit(tx, null, null, { action: 'import', module: `imports.${job.type}`, entityId: job.publicId, actorId: job.createdBy, newValue: { rows: todo.length, skipped, file: job.fileName } });
      return errs;
    });
  } catch (e) {
    errors = (e as { rowErrors?: RowErr[] }).rowErrors ?? [{ row: 0, message: 'could not read the file as .xlsx' }];
  }
  const failed = errors.length > 0;
  await prisma.importJob.update({
    where: { id: job.id },
    data: { status: failed ? 'failed' : job.dryRun ? 'validated' : 'completed', totalRows: total, okRows: failed ? Math.max(0, total - new Set(errors.map((x) => x.row)).size) : total - skipped, skippedRows: skipped, committedAt: !failed && !job.dryRun ? new Date() : null, errors: errors.slice(0, 1000), finishedAt: new Date() },
  });
  await withTx((tx) => notify(tx, job.createdBy, { type: 'import', title: `Import ${job.fileName}: ${failed ? `${errors.length} problem(s)` : job.dryRun ? 'ready to commit' : 'done'}`, link: '/imports', email: false }));
}
