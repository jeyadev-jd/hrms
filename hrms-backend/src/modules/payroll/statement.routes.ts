import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { parse } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { notFound } from '../../lib/errors';
import { tableFile } from '../../lib/export';
import { permit } from '../../middleware/core';
import { assertEmployeeInScope } from '../rbac/rbac.service';
import { getPack } from '../../packs/registry';
import { employeeEntityId, packCodeFor } from '../org/entities';

/**
 * FR-ESS-001: in-year tax statement the employee can download at any time (the year-end certificate comes later).
 * Rows come from finalised payslips; the entity's pack says how much of each month was taxable and what tax was taken.
 * The tax year starts in April where the pack is Indian, January otherwise.
 */
export const statementRouter = Router();

statementRouter.get('/tax-statement/:year', permit('payslips:read'), async (req, res) => {
  const { year } = parse(z.object({ year: z.coerce.number().int().min(2020).max(2100) }).strict(), req.params);
  const q = parse(z.object({ employeeId: z.string().uuid().optional(), format: z.enum(['json', 'pdf', 'xlsx']).default('json') }).strict(), req.query);
  const emp = q.employeeId ? await prisma.employee.findUnique({ where: { publicId: q.employeeId } })
    : req.auth!.employeeId ? await prisma.employee.findUnique({ where: { id: req.auth!.employeeId } }) : null;
  if (!emp) throw notFound('Employee');
  await assertEmployeeInScope(req.auth!, 'payslips:read', emp.id);
  const ent = await prisma.legalEntity.findUniqueOrThrow({ where: { id: await employeeEntityId(prisma, emp.id) } });
  const pack = getPack(packCodeFor(ent, new Date(Date.UTC(year, 11, 31))));
  const startMonth = pack.taxStatementRow && pack.country === 'IN' ? 3 : 0;
  const from = new Date(Date.UTC(year, startMonth, 1)), to = new Date(Date.UTC(year + 1, startMonth, 1));
  const slips = await prisma.payslip.findMany({
    where: { employeeId: emp.id, run: { status: { in: ['finalised', 'paid'] }, period: { gte: from, lt: to } } },
    include: { run: { select: { period: true, kind: true } } }, orderBy: { run: { period: 'asc' } },
  });
  const rows = slips.map((s) => {
    const t = pack.taxStatementRow?.(s.snapshot as Record<string, unknown>) ?? { taxable: 0, taxDeducted: 0, otherTax: 0 };
    return { month: s.run.period.toISOString().slice(0, 7) + (s.run.kind === 'off_cycle' ? ' (off-cycle)' : ''), gross: Number(s.gross), deductions: Number(s.deductions), net: Number(s.net), ...t };
  });
  const sum = (k: 'gross' | 'deductions' | 'net' | 'taxable' | 'taxDeducted' | 'otherTax') => Math.round(rows.reduce((a, r) => a + r[k], 0) * 100) / 100;
  const total = { month: 'Total', gross: sum('gross'), deductions: sum('deductions'), net: sum('net'), taxable: sum('taxable'), taxDeducted: sum('taxDeducted'), otherTax: sum('otherTax') };
  const label = startMonth ? `${year}-${String((year + 1) % 100).padStart(2, '0')}` : String(year);
  if (q.format === 'json') return void res.json({ year: label, employee: { code: emp.employeeCode, name: `${emp.firstName} ${emp.lastName ?? ''}`.trim() }, currency: pack.currency, hasIncomeTax: !!pack.taxStatementRow, rows, total });
  await audit(prisma, req.auth!, meta(req), { action: 'download', module: 'payroll.tax_statement', entityId: emp.publicId, newValue: { year } });
  const cols = [
    { key: 'month', label: 'Month', width: 18 }, { key: 'gross', label: 'Gross', num: true }, { key: 'deductions', label: 'Deductions', num: true }, { key: 'net', label: 'Net', num: true },
    ...(pack.taxStatementRow ? [{ key: 'taxable', label: 'Taxable', num: true }, { key: 'taxDeducted', label: 'Income tax', num: true }, { key: 'otherTax', label: 'Other tax', num: true }] : []),
  ];
  const f = await tableFile(q.format, `tax-statement-${emp.employeeCode}-${label}`, `Tax statement ${label} — ${emp.employeeCode} (${pack.currency})`, cols, [...rows, total]);
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Content-Disposition', `attachment; filename="${f.fileName}"`);
  res.send(f.buf);
});
