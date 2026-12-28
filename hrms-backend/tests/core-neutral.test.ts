/**
 * FR-JUR-004 (review §5 layer rule): core code names no statutory scheme. Country rules live in src/packs/<code>/.
 * LEGACY lists core files that still hold India-specific code from v0.3, with the most mentions allowed.
 * The list may only shrink: move code into a pack and lower or remove the entry. A new file or a higher count fails.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';

const TERMS = /\b(PF|EPF|EPS|ESI|ESIC|GST|GSTIN|TDS|WPS|GPSSA|ADPF|DEWS|PAN|Aadhaar|UAN|IGST|CGST|SGST|LWF|gratuity|Form 16|Form 130|Form 138|24Q|Emirates ID|TRN)\b/gi;
const LEGACY: Record<string, number> = {
  'src/modules/payroll/reimbursement.routes.ts': 58, // GST claim branch -> India pack claimTax
  'src/modules/payroll/payroll-files.routes.ts': 36, // ECR, ESI, PT, NEFT, Form 16/130 files -> India pack files[]
  'src/modules/employees/employees.routes.ts': 9, // PAN / Aadhaar / UAN fields -> pack document types
  'src/modules/payroll/engine.ts': 6, // v0.3 India adapter
  'src/modules/imports/imports.ts': 5,
  'src/modules/employees/employees.service.ts': 5,
  'src/modules/privacy/privacy.routes.ts': 4,
  'src/modules/payroll/payroll.service.ts': 3,
  'src/modules/payroll/payroll.routes.ts': 3, // PF/ESI/PT/tax slab screens -> pack settings
  'src/modules/payroll/declaration.routes.ts': 3, // Indian tax declaration -> India pack
  'src/modules/documents/documents.routes.ts': 2,
  'src/modules/employees/employees.dto.ts': 2,
  'src/lib/audit.ts': 1,
  'src/modules/gst/gst.ts': 1, // re-export shim
  'src/modules/payroll/tds.ts': 1, // re-export shim
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : []; });
}

describe('core is country-neutral (FR-JUR-004)', () => {
  it('no statutory terms outside src/packs beyond the shrinking legacy list', () => {
    const over: string[] = [];
    for (const file of files('src')) {
      const f = file.split(sep).join('/');
      if (f.startsWith('src/packs/')) continue;
      const n = (readFileSync(file, 'utf8').match(TERMS) ?? []).length;
      if (n > (LEGACY[f] ?? 0)) over.push(`${f}: ${n} mention(s), allowed ${LEGACY[f] ?? 0}`);
    }
    expect(over).toEqual([]);
  });
});
