/**
 * DIFC pack v0.1 (review §9): DIFC Employment Law No. 2 of 2019; DEWS replaces the gratuity lump sum.
 * Pension, WPS, VAT and documents are shared with the UAE mainland pack. Figures need specialist sign-off.
 */
import { getSetting } from '../../lib/settings';
import type { JurisdictionPack } from '../types';
import { UAE, uaeBase } from '../ae';
import { DIFC_SETTINGS } from '../ae/settings';
import { dews, pension } from '../ae/calculators';

export const DIFC: JurisdictionPack = {
  ...UAE,
  code: 'AE-DIFC', name: 'UAE - DIFC', version: '0.1.0',
  retention: {
    employeeRecordYears: 6, payrollYears: 6, breachNotifyHours: 72,
    sources: ['DIFC Employment Law No. 2 of 2019 (records)', 'DIFC Data Protection Law No. 5 of 2020 (breach notice as soon as practicable; 72 h used as target)'],
    verified: false,
  },
  settings: DIFC_SETTINGS,
  prepare: async () => ({ ...(await uaeBase()), dews: await getSetting('difc.dews') }),
  calculators: [pension, dews],
  totals: { pension: ['pensionEmployee', 'pensionEmployer'] },
};
