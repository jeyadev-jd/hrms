/** FR-CLM-001: India claim tax (GST). Place-of-supply and ITC rules stay in ./gst.ts. */
import type { ClaimTax } from '../types';
import { GST_STATE_CODES, VALID_GST_RATES, validateGstin } from './gst';

const STATE_BY_CODE = Object.fromEntries(Object.entries(GST_STATE_CODES).map(([name, code]) => [code, name]));
export const GST_CLAIM_TAX: ClaimTax = {
  kind: 'gst', label: 'GST', rates: VALID_GST_RATES,
  validateTaxId(id) { const r = validateGstin(id); return { ok: r.ok, reason: r.reason, region: r.stateCode ? STATE_BY_CODE[r.stateCode] ?? null : null }; },
};
