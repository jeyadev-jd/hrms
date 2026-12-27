/**
 * ADGM pack v0.1 (review §9 "Later"): Abu Dhabi Global Market free zone.
 * - ADGM Employment Regulations 2019: end-of-service gratuity (same day rates as mainland by default),
 *   or a qualifying alternative scheme the employer chooses (savingsScheme calculator, FR-PEN-003).
 * - Pension: UAE nationals always contribute to the Abu Dhabi Pension Fund (ADPF), not GPSSA.
 * - ADGM Data Protection Regulations 2021 replace the federal PDPL.
 * WPS, VAT, documents and calendars are shared with the UAE mainland pack. Figures need specialist sign-off.
 */
import type { Calculator, JurisdictionPack } from '../types';
import { UAE } from '../ae';
import { gratuity, pension, savingsScheme } from '../ae/calculators';

/** Pension routed to ADPF: ADGM sits in Abu Dhabi whatever the work-location record says. */
export const adgmPension: Calculator = {
  ...pension,
  code: 'adgm.pension', label: 'Pension (ADPF / GCC extension)',
  run: (ctx) => pension.run({ ...ctx, employee: { ...ctx.employee, region: 'Abu Dhabi' } }),
};

export const ADGM: JurisdictionPack = {
  ...UAE,
  code: 'AE-ADGM', name: 'UAE - ADGM', version: '0.1.0',
  settings: [], // uses the UAE mainland settings (ae.pension, ae.gratuity, ae.savings)
  calculators: [adgmPension, gratuity, savingsScheme],
  retention: {
    employeeRecordYears: 2, payrollYears: 5, breachNotifyHours: 72,
    sources: ['ADGM Employment Regulations 2019 s.11 (records 2 years after termination); 2024 Regulations defer to the Data Protection Regulations', 'ADGM Data Protection Regulations 2021 (breach notice to the Commissioner; 72 h)', 'UAE VAT law (tax records 5 years)'],
    verified: false,
  },
};
