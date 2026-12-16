/**
 * GST helpers (CGST Act 2017 / IGST Act 2017). Ported from the ASPCV CRM tax engine.
 * Salary is not a supply under GST (Schedule III, entry 1), so payroll itself carries no GST;
 * this is used for GST invoices behind reimbursement claims and any vendor bills.
 */

export const GST_STATE_CODES: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya',
  '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa',
  '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory', '96': 'Foreign Country',
};
export const stateCodeOf = (stateName: string | null | undefined) =>
  Object.entries(GST_STATE_CODES).find(([, n]) => n.toLowerCase() === stateName?.trim().toLowerCase())?.[0] ?? null;

export const VALID_GST_RATES = [0, 0.25, 3, 5, 12, 18, 28, 40] as const;

const CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** GSTIN: 2-digit state + PAN + entity no. + 'Z' + check character (mod-36 checksum). */
export function validateGstin(gstin: string): { ok: boolean; reason?: string; stateCode?: string; pan?: string } {
  const g = gstin.trim().toUpperCase();
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return { ok: false, reason: 'format' };
  if (!GST_STATE_CODES[g.slice(0, 2)]) return { ok: false, reason: 'state code' };
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = CHARSET.indexOf(g[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(v / 36) + (v % 36);
  }
  const check = CHARSET[(36 - (sum % 36)) % 36];
  if (check !== g[14]) return { ok: false, reason: 'checksum' };
  return { ok: true, stateCode: g.slice(0, 2), pan: g.slice(2, 12) };
}

export type TaxType = 'IntraState' | 'InterState' | 'Unregistered';

/** Banker's rounding to paise, as the CRM invoice engine does. */
export function roundHalfEven(value: number, decimals = 2): number {
  const f = 10 ** decimals;
  const shifted = Number((value * f).toFixed(8));
  const floored = Math.floor(shifted);
  const diff = shifted - floored;
  if (diff > 0.5) return (floored + 1) / f;
  if (diff < 0.5) return floored / f;
  return (floored % 2 === 0 ? floored : floored + 1) / f;
}

/** Same state of supplier and place of supply -> CGST + SGST (half each); otherwise IGST. */
export function computeGst(taxableValue: number, gstRate: number, supplierState: string | null, placeOfSupply: string | null) {
  if (!supplierState || gstRate === 0) return { taxType: 'Unregistered' as TaxType, cgst: 0, sgst: 0, igst: 0, totalTax: 0, total: roundHalfEven(taxableValue) };
  const intra = supplierState === (placeOfSupply ?? supplierState);
  const cgst = intra ? roundHalfEven((taxableValue * gstRate) / 200) : 0;
  const sgst = intra ? roundHalfEven((taxableValue * gstRate) / 200) : 0;
  const igst = intra ? 0 : roundHalfEven((taxableValue * gstRate) / 100);
  const totalTax = roundHalfEven(cgst + sgst + igst);
  return { taxType: (intra ? 'IntraState' : 'InterState') as TaxType, cgst, sgst, igst, totalTax, total: roundHalfEven(taxableValue + totalTax) };
}

export type SupplyKind = 'goods' | 'service' | 'hotel' | 'restaurant';

/**
 * CR-07 / D22: place of supply.
 * - Hotel stays and restaurant meals: where the property is (IGST Act s.12(3), s.12(4)), i.e. the supplier's state,
 *   so the invoice carries CGST + SGST of that state even for an employee from elsewhere.
 * - Other services to a registered buyer (company GSTIN on the invoice): the buyer's state (s.12(2)(a)).
 * - Other services and goods otherwise: the stated place of supply, else the employee's work state.
 */
export function placeOfSupply(p: { kind: SupplyKind; supplierState: string | null; buyerState: string | null; stated: string | null; employeeState: string | null }) {
  if (p.kind === 'hotel' || p.kind === 'restaurant') return p.supplierState;
  if (p.kind === 'service' && p.buyerState) return p.buyerState;
  return p.stated ?? p.employeeState ?? p.supplierState;
}

/** Claim categories whose input tax credit is blocked under CGST Act s.17(5) (food, beverages, health, beauty, clubs). */
export const BLOCKED_CATEGORIES = new Set(['food', 'medical']);

/**
 * CR-07 / D23: system checks for input tax credit. Finance makes the final call; these only say whether credit is
 * possible at all. Returns null when credit is possible, otherwise the reason it is not.
 */
export function itcBlocker(p: { category: string; kind: SupplyKind; buyerGstin: string | null; companyGstins: string[]; taxType: TaxType; placeOfSupply: string | null; gstRate: number }): string | null {
  if (p.gstRate === 0 || p.taxType === 'Unregistered') return 'No GST charged on the invoice';
  if (BLOCKED_CATEGORIES.has(p.category) || p.kind === 'restaurant') return 'Blocked credit: food, beverages or health services (s.17(5))';
  if (!p.buyerGstin) return 'Invoice does not carry the company GSTIN';
  const g = p.buyerGstin.toUpperCase();
  if (!p.companyGstins.map((x) => x.toUpperCase()).includes(g)) return 'GSTIN on the invoice is not one of the company registrations';
  if (p.taxType === 'IntraState' && p.placeOfSupply && g.slice(0, 2) !== p.placeOfSupply) return 'CGST + SGST of a state where the company is not registered';
  return null;
}

/** Tax lines as printed must match the rate within ₹1 and use the right type for the place of supply. */
export function checkPrintedTax(expected: ReturnType<typeof computeGst>, printed: { cgst: number; sgst: number; igst: number }): string | null {
  const off = (a: number, b: number) => Math.abs(a - b) > 1;
  if (expected.taxType === 'IntraState' && printed.igst > 0) return 'This supply is intra-state: the invoice should show CGST + SGST, not IGST';
  if (expected.taxType === 'InterState' && (printed.cgst > 0 || printed.sgst > 0)) return 'This supply is inter-state: the invoice should show IGST';
  if (off(printed.cgst, expected.cgst) || off(printed.sgst, expected.sgst) || off(printed.igst, expected.igst)) return 'Tax amounts do not match the GST rate on the taxable value';
  return null;
}

// Amount in words, Indian numbering (lakh / crore) - used on payslips.
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function words(n: number): string {
  if (n === 0) return 'Zero';
  let s = '';
  if (n >= 1e7) { s += `${words(Math.floor(n / 1e7))} Crore `; n %= 1e7; }
  if (n >= 1e5) { s += `${words(Math.floor(n / 1e5))} Lakh `; n %= 1e5; }
  if (n >= 1000) { s += `${words(Math.floor(n / 1000))} Thousand `; n %= 1000; }
  if (n >= 100) { s += `${ONES[Math.floor(n / 100)]} Hundred `; n %= 100; }
  if (n >= 20) { s += `${TENS[Math.floor(n / 10)]} `; n %= 10; }
  if (n > 0) s += `${ONES[n]} `;
  return s.trim();
}
export function amountInWords(total: number): string {
  const rupees = Math.floor(Math.abs(total));
  const paise = Math.round((Math.abs(total) - rupees) * 100);
  return `Indian Rupees ${words(rupees)}${paise ? ` and ${words(paise)} Paise` : ''} Only`;
}

/** Indian digit grouping: 12,34,567.89 */
export const inr = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
