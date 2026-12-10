import express, { Router } from 'express';
import { z } from 'zod';
import { prisma, withTx } from '../../lib/prisma';
import { parse, idParam, optStr, reqStr, ymdStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { notify } from '../../lib/jobs';
import { badRequest, forbidden, notFound } from '../../lib/errors';
import { toDate, ymd } from '../../lib/dates';
import { companyName, letterPdf } from '../../lib/pdf';
import { DOC_TYPES, MAX_UPLOAD, putObject, removeObject, safeName, signDownload, sniff, streamObject, verifyDownload } from '../../lib/storage';
import { permit } from '../../middleware/core';
import { assertEmployeeInScope, can, employeeScopeWhere } from '../rbac/rbac.service';

export const documentsRouter = Router();
export const fileRouter = Router();

export const DOC_KINDS = ['id_proof', 'address_proof', 'pan', 'aadhaar', 'offer_letter', 'appointment_letter', 'experience_letter', 'relieving_letter', 'confirmation_letter', 'education', 'payslip', 'policy', 'other'] as const;
const NON_SENSITIVE = new Set(['offer_letter', 'appointment_letter', 'confirmation_letter', 'experience_letter', 'relieving_letter', 'policy']);

const docDto = (d: { publicId: string; type: string; fileName: string; mime: string; size: number; expiryDate: Date | null; isSensitive: boolean; createdAt: Date }) => ({
  id: d.publicId, type: d.type, fileName: d.fileName, mime: d.mime, size: d.size, expiryDate: d.expiryDate ? ymd(d.expiryDate) : null, isSensitive: d.isSensitive, createdAt: d.createdAt,
});

async function employeeFor(ctx: Express.Request['auth'], publicId: string, perm: string) {
  const e = await prisma.employee.findUnique({ where: { publicId }, select: { id: true, userId: true, firstName: true } });
  if (!e) throw notFound('Employee');
  await assertEmployeeInScope(ctx!, perm, e.id);
  return e;
}

/** FR-DOC-001/002: raw body upload; metadata in the query string. */
documentsRouter.post('/employees/:id/documents', permit('documents:create'), express.raw({ type: '*/*', limit: MAX_UPLOAD + 1 }), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const q = parse(z.object({ type: z.enum(DOC_KINDS), fileName: reqStr(200), expiryDate: ymdStr.optional() }).strict(), req.query);
  const e = await employeeFor(req.auth, id, 'documents:create');
  const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const fileName = safeName(q.fileName);
  const mime = sniff(data, fileName, DOC_TYPES);
  const key = await putObject('documents', data);
  try {
    const d = await withTx(async (tx) => {
      const row = await tx.document.create({
        data: { employeeId: e.id, type: q.type, storageKey: key, fileName, mime, size: data.length, expiryDate: q.expiryDate ? toDate(q.expiryDate) : null, isSensitive: !NON_SENSITIVE.has(q.type), uploadedBy: req.auth!.userId },
      });
      await audit(tx, req.auth!, meta(req), { action: 'upload', module: 'documents', entityId: row.publicId, newValue: { type: q.type, fileName, size: data.length } });
      return row;
    });
    res.status(201).json(docDto(d));
  } catch (err) {
    await removeObject(key);
    throw err;
  }
});

documentsRouter.get('/employees/:id/documents', permit('documents:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const e = await employeeFor(req.auth, id, 'documents:read');
  const rows = await prisma.document.findMany({ where: { employeeId: e.id, deletedAt: null }, orderBy: { createdAt: 'desc' } });
  res.json({ items: rows.map(docDto) });
});

/** FR-DOC-003/005: short-lived signed link; every issue of a link is audited. */
documentsRouter.post('/documents/:id/link', permit('documents:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const d = await prisma.document.findUnique({ where: { publicId: id } });
  if (!d || d.deletedAt) throw notFound('Document');
  await assertEmployeeInScope(req.auth!, 'documents:read', d.employeeId);
  await audit(prisma, req.auth!, meta(req), { action: d.isSensitive ? 'view_sensitive' : 'view', module: 'documents', entityId: d.publicId });
  res.json({ url: `/api/v1/files/${signDownload(d.storageKey, d.fileName, d.mime)}`, expiresInSec: 300 });
});

documentsRouter.delete('/documents/:id', permit('documents:delete'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  await withTx(async (tx) => {
    const d = await tx.document.findUnique({ where: { publicId: id } });
    if (!d || d.deletedAt) throw notFound('Document');
    await assertEmployeeInScope(req.auth!, 'documents:delete', d.employeeId);
    await tx.document.update({ where: { id: d.id }, data: { deletedAt: new Date() } }); // soft delete; file purged by retention job
    await audit(tx, req.auth!, meta(req), { action: 'delete', module: 'documents', entityId: id });
  });
  res.status(204).end();
});

/** Expiring documents for HR (FR-DOC-004). */
documentsRouter.get('/documents/expiring', permit('documents:read'), async (req, res) => {
  const q = parse(z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }).strict(), req.query);
  const scope = await employeeScopeWhere(req.auth!, 'documents:read');
  const rows = await prisma.document.findMany({
    where: { deletedAt: null, expiryDate: { lte: new Date(Date.now() + q.days * 86_400_000) }, employee: scope },
    include: { employee: { select: { publicId: true, firstName: true, lastName: true, employeeCode: true } } }, orderBy: { expiryDate: 'asc' }, take: 500,
  });
  res.json({ items: rows.map((d) => ({ ...docDto(d), employee: { id: d.employee.publicId, code: d.employee.employeeCode, name: [d.employee.firstName, d.employee.lastName].filter(Boolean).join(' ') } })) });
});

/** Token-authenticated file stream (no session needed, link expires in 5 minutes). */
fileRouter.get('/files/:token', async (req, res) => {
  const v = verifyDownload(String(req.params.token));
  if (!v) throw forbidden('Link expired or invalid');
  res.setHeader('Content-Type', v.m);
  res.setHeader('Content-Disposition', `attachment; filename="${v.n.replace(/"/g, '')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  streamObject(v.k).on('error', () => res.status(404).end()).pipe(res);
});

// ---------------- letter templates (FR-LET-001/002, FR-DOC-006) ----------------
const BASE_PLACEHOLDERS = ['employee.name', 'employee.firstName', 'employee.code', 'employee.designation', 'employee.department', 'employee.location', 'employee.joiningDate', 'employee.lastWorkingDate', 'employee.probationEndDate', 'employee.ctcAnnual', 'company.name', 'today'];

documentsRouter.get('/letter-templates', permit('letters:read'), async (_req, res) => {
  const rows = await prisma.letterTemplate.findMany({ orderBy: { name: 'asc' } });
  res.json({ placeholders: [...BASE_PLACEHOLDERS, 'extra.<name>'], items: rows.map((t) => ({ id: t.publicId, code: t.code, name: t.name, docType: t.docType, body: t.body, isActive: t.isActive })) });
});

documentsRouter.put('/letter-templates/:code', permit('letters:update'), async (req, res) => {
  const { code } = parse(z.object({ code: z.string().regex(/^[a-z0-9_]{2,40}$/) }).strict(), req.params);
  const b = parse(z.object({ name: reqStr(120), body: reqStr(20000), docType: z.enum(DOC_KINDS).default('other'), isActive: z.boolean().default(true) }).strict(), req.body);
  const unknown = [...b.body.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]).filter((p) => !BASE_PLACEHOLDERS.includes(p) && !/^extra\.\w+$/.test(p));
  if (unknown.length) throw badRequest(`Unknown placeholders: ${unknown.join(', ')}`);
  const t = await withTx(async (tx) => {
    const row = await tx.letterTemplate.upsert({ where: { code }, create: { code, ...b }, update: b });
    await audit(tx, req.auth!, meta(req), { action: 'upsert', module: 'letters.template', entityId: code });
    return row;
  });
  res.json({ id: t.publicId, code: t.code });
});

const fmtDate = (d: Date | null | undefined) => (d ? d.toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');

/** Render a template for one employee into a PDF stored in their document vault. */
documentsRouter.post('/employees/:id/letters', permit('letters:create'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ templateCode: z.string().max(40), preview: z.boolean().default(false), extra: z.record(z.string().max(40), z.string().max(500)).optional(), title: optStr(120) }).strict(), req.body);
  if (!can(req.auth!, 'letters:create', 'all')) throw forbidden();
  const t = await prisma.letterTemplate.findUnique({ where: { code: b.templateCode } });
  if (!t || !t.isActive) throw notFound('Template');
  const e = await prisma.employee.findUnique({
    where: { publicId: id },
    include: { designation: true, department: true, location: true, salaryStructures: { where: { effectiveTo: null }, take: 1 } },
  });
  if (!e) throw notFound('Employee');
  const company = await companyName();
  const values: Record<string, string> = {
    'employee.name': [e.firstName, e.lastName].filter(Boolean).join(' '), 'employee.firstName': e.firstName, 'employee.code': e.employeeCode,
    'employee.designation': e.designation?.name ?? '', 'employee.department': e.department?.name ?? '', 'employee.location': e.location?.name ?? '',
    'employee.joiningDate': fmtDate(e.joiningDate), 'employee.lastWorkingDate': fmtDate(e.lastWorkingDate), 'employee.probationEndDate': fmtDate(e.probationEndDate),
    'employee.ctcAnnual': e.salaryStructures[0] ? `Rs ${Number(e.salaryStructures[0].ctcAnnual).toLocaleString('en-IN')}` : '',
    'company.name': company, today: fmtDate(new Date()), ...Object.fromEntries(Object.entries(b.extra ?? {}).map(([k, v]) => [`extra.${k}`, v])),
  };
  const text = t.body.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, k: string) => values[k] ?? '');
  if (b.preview) return void res.json({ text });
  const pdf = await letterPdf(company, b.title ?? t.name, text);
  const key = await putObject('documents', pdf);
  const d = await withTx(async (tx) => {
    const row = await tx.document.create({ data: { employeeId: e.id, type: t.docType, storageKey: key, fileName: `${t.code}-${e.employeeCode}.pdf`, mime: 'application/pdf', size: pdf.length, isSensitive: false, uploadedBy: req.auth!.userId } });
    await audit(tx, req.auth!, meta(req), { action: 'generate', module: 'letters', entityId: row.publicId, newValue: { template: t.code, employee: e.employeeCode } });
    await notify(tx, e.userId, { type: 'document', title: `${t.name} added to your documents`, link: '/profile' });
    return row;
  });
  res.status(201).json(docDto(d));
});
