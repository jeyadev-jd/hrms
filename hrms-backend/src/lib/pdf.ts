import PDFDocument from 'pdfkit';
import { prisma } from './prisma';

export const companyName = async () =>
  ((await prisma.setting.findUnique({ where: { key: 'company.profile' } }))?.value as { name?: string } | undefined)?.name ?? 'Company';

/** Render a PDF into a Buffer. */
export function pdfBuffer(draw: (doc: PDFKit.PDFDocument) => void, opts: { landscape?: boolean; margin?: number } = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: opts.landscape ? 'landscape' : 'portrait', margin: opts.margin ?? 56, info: { Producer: 'HRMS', Creator: 'HRMS' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    draw(doc);
    doc.end();
  });
}

/** Simple letterhead + body paragraphs (blank lines split paragraphs). */
export function letterPdf(company: string, title: string, body: string) {
  return pdfBuffer((doc) => {
    doc.font('Helvetica-Bold').fontSize(15).fillColor('#0b0d0c').text(company);
    doc.moveTo(56, doc.y + 6).lineTo(539, doc.y + 6).lineWidth(2).strokeColor('#7dbf78').stroke();
    doc.moveDown(2).font('Helvetica-Bold').fontSize(12).text(title.toUpperCase(), { align: 'center' }).moveDown(1.5);
    doc.font('Helvetica').fontSize(10.5).fillColor('#222');
    for (const para of body.split(/\n\s*\n/)) doc.text(para.trim(), { align: 'justify', lineGap: 2 }).moveDown(0.8);
  });
}
