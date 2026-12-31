import express, { Router } from 'express';
import { assertClean } from '../../lib/scan';
import { z } from 'zod';
import { listPageQuery, pageArgs, pageResult } from '../../lib/pagination';
import { prisma, withTx } from '../../lib/prisma';
import { parse, idParam, reqStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { enqueue } from '../../lib/jobs';
import { conflict, notFound } from '../../lib/errors';
import { MAX_UPLOAD, putObject, safeName, sniff, XLSX } from '../../lib/storage';
import { permit } from '../../middleware/core';
import { templateFor } from './imports';

export const importsRouter = Router();
const TYPES = ['employees', 'leave_balances', 'salary_structures'] as const;

const dto = (j: { publicId: string; type: string; status: string; dryRun: boolean; fileName: string; totalRows: number; okRows: number; errors: unknown; createdAt: Date; finishedAt: Date | null; committedAt: Date | null; skipInvalid: boolean; skippedRows: number }) => {
  const errorRows = new Set(Array.isArray(j.errors) ? (j.errors as { row: number }[]).map(e => e.row) : []);
  const invalid = errorRows.has(0) || errorRows.has(1) ? j.totalRows : Math.min(errorRows.size, j.totalRows);
  return {
    id: j.publicId, type: j.type, status: j.status, dryRun: j.dryRun, fileName: j.fileName, totalRows: j.totalRows, okRows: j.okRows, errors: j.errors,
    createdAt: j.createdAt, finishedAt: j.finishedAt,
    // C-06: totals and commit time in every reply.
    totals: { total: j.totalRows, valid: Math.max(0, j.totalRows - invalid), invalid, skipped: j.skippedRows },
    committedAt: j.committedAt, skipInvalid: j.skipInvalid,
  };
};

importsRouter.get('/imports/templates/:type', permit('imports:create'), async (req, res) => {
  const { type } = parse(z.object({ type: z.enum(TYPES) }).strict(), req.params);
  res.setHeader('Content-Type', XLSX);
  res.setHeader('Content-Disposition', `attachment; filename="${type}-template.xlsx"`);
  res.send(await templateFor(type));
});

/** Upload starts a dry run (FR-DIM-002). */
importsRouter.post('/imports', permit('imports:create'), express.raw({ type: '*/*', limit: MAX_UPLOAD + 1 }), async (req, res) => {
  const q = parse(z.object({ type: z.enum(TYPES), fileName: reqStr(200) }).strict(), req.query);
  const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const fileName = safeName(q.fileName);
  sniff(data, fileName, [XLSX]);
  await assertClean(data, fileName); // virus scan before anything is stored
  const key = await putObject('imports', data);
  const j = await withTx(async (tx) => {
    const row = await tx.importJob.create({ data: { type: q.type, fileName, storageKey: key, createdBy: req.auth!.userId } });
    await enqueue(tx, 'import.run', { importId: row.publicId });
    await audit(tx, req.auth!, meta(req), { action: 'upload', module: 'imports', entityId: row.publicId, newValue: { type: q.type, fileName, size: data.length } });
    return row;
  });
  res.status(202).json(dto(j));
});

importsRouter.get('/imports', permit('imports:read'), async (req, res) => {
  const q = parse(z.object(listPageQuery).strict(), req.query);
  const [rows, total] = await Promise.all([prisma.importJob.findMany({ orderBy: { id: 'desc' }, ...pageArgs(q) }), prisma.importJob.count()]);
  res.json(pageResult(rows.map((j) => ({ ...dto(j), errors: undefined, errorCount: Array.isArray(j.errors) ? j.errors.length : 0 })), total, q));
});

importsRouter.get('/imports/:id', permit('imports:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const j = await prisma.importJob.findUnique({ where: { publicId: id } });
  if (!j) throw notFound('Import');
  res.json(dto(j));
});

/** Commit a validated dry run: same file, re-validated and written in one transaction. */
importsRouter.post('/imports/:id/commit', permit('imports:create'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  // skipInvalid: write the valid rows of a dry run that found problems, and skip the rest.
  const b = parse(z.object({ skipInvalid: z.boolean().default(false) }).strict(), req.body ?? {});
  const j = await withTx(async (tx) => {
    // Serialize commit and recheck before either can enqueue another worker.
    await tx.$queryRaw`SELECT id FROM import_jobs WHERE public_id = ${id}::uuid FOR UPDATE`;
    const job = await tx.importJob.findUnique({ where: { publicId: id } });
    if (!job) throw notFound('Import');
    const okDry = !job.committedAt && job.dryRun && (job.status === 'validated' || (b.skipInvalid && job.status === 'failed' && job.okRows > 0));
    if (!okDry) throw conflict(b.skipInvalid ? 'Only a dry run with at least one valid row can be committed' : 'Only a validated dry run can be committed');
    const row = await tx.importJob.update({ where: { id: job.id }, data: { dryRun: false, status: 'queued', startedAt: null, finishedAt: null, skipInvalid: b.skipInvalid } });
    await enqueue(tx, 'import.run', { importId: id });
    await audit(tx, req.auth!, meta(req), { action: 'commit', module: 'imports', entityId: id, newValue: { skipInvalid: b.skipInvalid } });
    return row;
  });
  res.status(202).json(dto(j));
});

/** Re-check a file as a dry run again (e.g. after fixing master data the rows referred to). */
importsRouter.post('/imports/:id/recheck', permit('imports:create'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const j = await withTx(async (tx) => {
    // Serialize commit and recheck before either can enqueue another worker.
    await tx.$queryRaw`SELECT id FROM import_jobs WHERE public_id = ${id}::uuid FOR UPDATE`;
    const job = await tx.importJob.findUnique({ where: { publicId: id } });
    if (!job) throw notFound('Import');
    if (job.committedAt || !['validated', 'failed'].includes(job.status)) throw conflict('Only a finished dry run or a failed import can be re-checked');
    const row = await tx.importJob.update({ where: { id: job.id }, data: { dryRun: true, status: 'queued', startedAt: null, finishedAt: null, skipInvalid: false, skippedRows: 0, errors: [] } });
    await enqueue(tx, 'import.run', { importId: id });
    await audit(tx, req.auth!, meta(req), { action: 'recheck', module: 'imports', entityId: id });
    return row;
  });
  res.status(202).json(dto(j));
});
