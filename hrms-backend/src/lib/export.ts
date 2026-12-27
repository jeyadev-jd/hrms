import type { Response } from 'express';
import ExcelJS from 'exceljs';
import { pdfBuffer } from './pdf';

export interface Col { key: string; label: string; width?: number; num?: boolean }

/** Neutralise spreadsheet formula injection in user-supplied text (OWASP CSV injection). */
const cellSafe = (v: unknown) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

/** Render a table as an xlsx or pdf file (no response). Used in the request and by the export worker (FR-DLD-006). */
export async function tableFile(format: 'xlsx' | 'pdf', name: string, title: string, cols: Col[], rows: Record<string, unknown>[]) {
  const file = `${name}-${new Date().toISOString().slice(0, 10)}`;
  if (format === 'xlsx') {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'HRMS';
    const ws = wb.addWorksheet(title.slice(0, 31));
    ws.columns = cols.map((c) => ({ header: c.label, key: c.key, width: c.width ?? Math.max(12, c.label.length + 2), style: c.num ? { numFmt: '#,##0.##' } : {} }));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    for (const r of rows) ws.addRow(Object.fromEntries(cols.map((c) => [c.key, cellSafe(r[c.key])])));
    return { buf: Buffer.from(await wb.xlsx.writeBuffer()), mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', fileName: `${file}.xlsx` };
  }
  const landscape = cols.length > 6;
  const pdf = await pdfBuffer((doc) => {
    const left = landscape ? 36 : 56, width = (landscape ? 842 - 72 : 595 - 112);
    const w = width / cols.length;
    doc.font('Helvetica-Bold').fontSize(13).text(title, left).fontSize(8).font('Helvetica').fillColor('#666').text(`Generated ${new Date().toLocaleString('en-IN')}`).fillColor('#000').moveDown(0.6);
    const header = () => { const y = doc.y; doc.font('Helvetica-Bold').fontSize(8); cols.forEach((c, i) => doc.text(c.label, left + i * w, y, { width: w - 4, align: c.num ? 'right' : 'left' })); doc.moveDown(0.4); doc.font('Helvetica'); };
    header();
    for (const r of rows) {
      if (doc.y > doc.page.height - 60) { doc.addPage({ size: 'A4', layout: landscape ? 'landscape' : 'portrait', margin: landscape ? 36 : 56 }); header(); }
      const y = doc.y;
      cols.forEach((c, i) => doc.text(r[c.key] == null ? '' : String(r[c.key]), left + i * w, y, { width: w - 4, align: c.num ? 'right' : 'left', lineBreak: false, ellipsis: true }));
      doc.moveDown(0.35);
    }
  }, { landscape, margin: landscape ? 36 : 56 });
  return { buf: pdf, mime: 'application/pdf', fileName: `${file}.pdf` };
}

export async function sendTable(res: Response, format: 'json' | 'xlsx' | 'pdf', name: string, title: string, cols: Col[], rows: Record<string, unknown>[], extra: Record<string, unknown> = {}) {
  if (format === 'json') return void res.json({ columns: cols, items: rows, ...extra });
  const f = await tableFile(format, name, title, cols, rows);
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Content-Disposition', `attachment; filename="${f.fileName}"`);
  res.send(f.buf);
}
