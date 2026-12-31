import { Router, type Request, type Response } from 'express';
import { prisma, withTx } from '../../lib/prisma';
import { env } from '../../config/env';
import { logger } from '../../lib/logger';
import { audit } from '../../lib/audit';
import { meta } from '../../lib/context';
import { enqueue, notify } from '../../lib/jobs';
import { parse, idParam } from '../../lib/validate';
import { notFound, unprocessable } from '../../lib/errors';
import { getObject, putObject, removeObject, signDownload } from '../../lib/storage';
import { sendTable, tableFile, type Col } from '../../lib/export';

/**
 * FR-DLD-006: a report export with more than EXPORT_SYNC_MAX rows is not rendered in the request.
 * The rows are stored, the worker renders the file, and the requester gets a notice and a download link (7 days).
 */
export const exportsRouter = Router();
const KEEP_DAYS = 7;

export async function sendReport(req: Request, res: Response, format: 'json' | 'xlsx' | 'pdf', name: string, title: string, cols: Col[], rows: Record<string, unknown>[]) {
  if (format === 'json' || rows.length <= env.EXPORT_SYNC_MAX) return sendTable(res, format, name, title, cols, rows);
  const rowsKey = await putObject('exports-src', Buffer.from(JSON.stringify(rows)));
  const out = await withTx(async (tx) => {
    const e = await tx.exportFile.create({ data: { userId: req.auth!.userId, report: name, format, rows: rows.length, expiresAt: new Date(Date.now() + KEEP_DAYS * 86_400_000) } });
    await enqueue(tx, 'export.render', { exportId: e.id.toString(), rowsKey, name, title, cols: cols as unknown as Record<string, unknown>[] });
    await audit(tx, req.auth!, meta(req), { action: 'export_queued', module: 'reports', entityId: e.publicId, newValue: { report: name, format, rows: rows.length } });
    return e;
  }).catch(async (err) => { await removeObject(rowsKey).catch(() => undefined); throw err; });
  res.status(202).json({ exportId: out.publicId, status: 'queued', rows: rows.length, message: 'Large export: you will get a notice when the file is ready.' });
}

/**
 * Worker job: render the stored rows and keep the file. AS-4: until the last attempt a failure leaves the export
 * queued and its rows in place, so the retry has something to render.
 */
export async function renderExport(p: Record<string, unknown>, final = true) {
  const e = await prisma.exportFile.findUnique({ where: { id: BigInt(p.exportId as string) } });
  if (!e) return;
  if (e.status !== 'queued') { await removeObject(p.rowsKey as string).catch(() => undefined); return; }
  let key: string | null = null;
  try {
    const rows = JSON.parse((await getObject(p.rowsKey as string)).toString()) as Record<string, unknown>[];
    const f = await tableFile(e.format as 'xlsx' | 'pdf', p.name as string, p.title as string, p.cols as unknown as Col[], rows);
    const stored = key = await putObject('exports', f.buf);
    await withTx(async (tx) => {
      await tx.exportFile.update({ where: { id: e.id }, data: { status: 'ready', storageKey: stored, fileName: f.fileName, readyAt: new Date() } });
      await notify(tx, e.userId, { type: 'export', title: `Your ${e.report} export is ready (${e.rows} rows)`, link: '/exports', email: false });
    });
  } catch (err) {
    if (key) await removeObject(key).catch(() => undefined);
    if (final) await failExport(p, String((err as Error).message));
    throw err;
  }
  await removeObject(p.rowsKey as string).catch(() => undefined);
}

/** No attempts left: tell the requester and drop the stored rows (they hold personal data). */
export async function failExport(p: Record<string, unknown>, error: string) {
  await withTx(async (tx) => {
    const id = BigInt(p.exportId as string);
    const r = await tx.exportFile.updateMany({ where: { id, status: 'queued' }, data: { status: 'failed', error: error.slice(0, 500) } });
    if (!r.count) return;
    const e = await tx.exportFile.findUniqueOrThrow({ where: { id } });
    await notify(tx, e.userId, { type: 'export', title: `Your ${e.report} export could not be made. Please try again.`, link: '/exports', email: false });
  });
  await removeObject(p.rowsKey as string).catch(() => undefined);
}

/** Maintenance: drop expired export files. A file that cannot be deleted keeps its key and is tried again next time. */
export async function purgeExports() {
  let purged = 0, after = 0n;
  for (;;) {
    const old = await prisma.exportFile.findMany({ where: { id: { gt: after }, expiresAt: { lt: new Date() }, storageKey: { not: null } }, orderBy: { id: 'asc' }, take: 500 });
    if (!old.length) return { purged };
    after = old[old.length - 1].id;
    for (const e of old) {
      try { await removeObject(e.storageKey!); } catch (err) { logger.warn({ err: (err as Error).message, exportId: e.publicId }, 'export file not deleted'); continue; }
      await prisma.exportFile.update({ where: { id: e.id }, data: { storageKey: null } });
      purged++;
    }
  }
}

const out = (e: { publicId: string; report: string; format: string; rows: number; status: string; createdAt: Date; readyAt: Date | null; expiresAt: Date; storageKey: string | null; error: string | null }) => ({
  id: e.publicId, report: e.report, format: e.format, rows: e.rows, status: e.status === 'ready' && (!e.storageKey || e.expiresAt <= new Date()) ? 'expired' : e.status,
  createdAt: e.createdAt, readyAt: e.readyAt, expiresAt: e.expiresAt, error: e.status === 'failed' ? 'The file could not be made. Try again.' : null,
});
exportsRouter.get('/me/exports', async (req, res) => {
  const rows = await prisma.exportFile.findMany({ where: { userId: req.auth!.userId }, orderBy: { createdAt: 'desc' }, take: 50 });
  res.json({ items: rows.map(out) });
});
// Only the person who asked can download it.
exportsRouter.post('/me/exports/:id/link', async (req, res) => {
  const { id } = parse(idParam, req.params);
  const e = await prisma.exportFile.findUnique({ where: { publicId: id } });
  if (!e || e.userId !== req.auth!.userId) throw notFound('Export');
  if (e.status !== 'ready' || !e.storageKey || !e.fileName || e.expiresAt <= new Date()) throw unprocessable('The file is not ready or has expired', 'NOT_READY');
  await audit(prisma, req.auth!, meta(req), { action: 'export_download', module: 'reports', entityId: e.publicId });
  const mime = e.format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  res.json({ url: `/api/v1/files/${signDownload(e.storageKey, e.fileName, mime)}`, expiresInSec: 300 });
});
