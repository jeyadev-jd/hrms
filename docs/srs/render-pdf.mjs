import { marked } from 'marked';
import { chromium } from 'playwright-core';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
const DOCS = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let md = readFileSync(`${DOCS}/HRMS_SRS_v0.3.md`, 'utf8').replace(/^---[\s\S]*?---\n/, '');
const body = marked.parse(md);
const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><base href="file://${DOCS}/"><title>HRMS SRS v0.3</title><style>
@page { size: A4; margin: 16mm 14mm 18mm; }
body { font: 10.5pt/1.45 system-ui, -apple-system, 'Segoe UI', sans-serif; color: #0b0d0c; }
h1 { font-size: 22pt; border-bottom: 3px solid #7dbf78; padding-bottom: 6px; }
h2 { font-size: 15pt; margin-top: 22px; border-bottom: 1px solid #e3e6e4; padding-bottom: 3px; page-break-after: avoid; }
h3 { font-size: 12pt; margin-top: 16px; page-break-after: avoid; }
table { border-collapse: collapse; width: 100%; margin: 8px 0; font-size: 8.8pt; page-break-inside: auto; }
tr { page-break-inside: avoid; }
th, td { border: 1px solid #dde1de; padding: 4px 6px; vertical-align: top; text-align: left; }
th { background: #f1f7f0; }
td:first-child { white-space: nowrap; font-family: ui-monospace, monospace; font-size: 8.2pt; }
code { font-size: 9pt; background: #f4f5f4; padding: 0 3px; border-radius: 3px; }
img { max-width: 100%; border: 1px solid #dde1de; border-radius: 4px; page-break-inside: avoid; }
strong { font-weight: 650; }
hr { border: 0; border-top: 1px solid #e3e6e4; margin: 18px 0; }
</style></head><body>${body}</body></html>`;
writeFileSync(`${DOCS}/srs/.srs.html`, html);
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--allow-file-access-from-files'] });
const p = await b.newPage();
await p.goto(`file://${DOCS}/srs/.srs.html`, { waitUntil: 'load' });
await p.pdf({ path: `${DOCS}/HRMS_SRS_v0.3.pdf`, format: 'A4', printBackground: true, displayHeaderFooter: true,
  headerTemplate: '<div style="font-size:7pt;width:100%;padding:0 14mm;color:#6b736d">HRMS · Software Requirements Specification · v0.3</div>',
  footerTemplate: '<div style="font-size:7pt;width:100%;padding:0 14mm;color:#6b736d;text-align:right">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
  margin: { top: '18mm', bottom: '18mm', left: '14mm', right: '14mm' } });
await b.close();
console.log('pdf ok');
