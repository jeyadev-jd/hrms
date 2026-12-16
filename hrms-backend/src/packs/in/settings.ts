/** India pack settings (FR-CFG-002). Keys keep their v0.3 names so saved values still apply. Data only: no runtime imports. */
import { z } from 'zod';
import type { SettingDecl } from '../../lib/settings';

const lwfRule = z.object({ state: z.string().max(60), months: z.array(z.number().int().min(1).max(12)).min(1), employee: z.number().min(0), employer: z.number().min(0) }).strict();

export const IN_SETTINGS: SettingDecl[] = [
  {
    key: 'payroll.settlement', label: 'Final settlement', owner: 'hr', pack: 'IN', help: 'Code on Wages: final dues within 2 working days of separation (confirm with counsel).',
    fields: [{ name: 'dueWorkingDays', label: 'Due within (working days)', type: 'integer', default: 2, min: 1, max: 60 }],
  },
  {
    key: 'payroll.wageRule', label: 'Wage definition', owner: 'hr', pack: 'IN', help: 'Labour Codes (from 21 Nov 2025): Basic + DA + retaining allowance at least half of pay for PF and gratuity.',
    fields: [
      { name: 'enabled', label: 'Apply the 50% rule', type: 'boolean', default: true },
      { name: 'minShare', label: 'Minimum share', type: 'number', default: 0.5, min: 0, max: 1 },
    ],
  },
  {
    key: 'payroll.gratuity', label: 'Gratuity', owner: 'hr', pack: 'IN', help: '15 days’ wages per year of service, paid in the final settlement. Limits await the Code rules: confirm.',
    fields: [
      { name: 'enabled', label: 'Pay gratuity', type: 'boolean', default: true },
      { name: 'minYears', label: 'Qualifying years (permanent)', type: 'number', default: 5, min: 0, max: 10 },
      { name: 'fixedTermMinYears', label: 'Qualifying years (fixed-term)', type: 'number', default: 1, min: 0, max: 10 },
      { name: 'daysPerYear', label: 'Days per year', type: 'number', default: 15, min: 1, max: 60 },
      { name: 'divisor', label: 'Month divisor', type: 'integer', default: 26, min: 20, max: 31 },
      { name: 'cap', label: 'Maximum (₹)', type: 'number', default: 2000000, min: 0, max: 100000000 },
    ],
  },
  {
    key: 'payroll.bonus', label: 'Statutory bonus', owner: 'hr', pack: 'IN', help: 'Code on Wages bonus, paid monthly when on. Thresholds await notification: confirm.',
    fields: [
      { name: 'enabled', label: 'Pay statutory bonus monthly', type: 'boolean', default: false },
      { name: 'rate', label: 'Rate (share)', type: 'number', default: 0.0833, min: 0.0833, max: 0.2 },
      { name: 'eligibilityCeiling', label: 'Eligible if wages ≤ (₹/month)', type: 'number', default: 21000, min: 0, max: 1000000 },
      { name: 'calcCeiling', label: 'Calculated on at most (₹/month)', type: 'number', default: 7000, min: 0, max: 1000000 },
    ],
  },
  {
    key: 'payroll.lwf', label: 'Labour Welfare Fund', owner: 'hr', pack: 'IN', help: 'State flat amounts in the listed months. Confirm with finance.',
    fields: [
      { name: 'disabled', label: 'Switch LWF off', type: 'boolean', default: false },
      { name: 'rules', label: 'State rules', type: 'json', default: null, help: '[{state, months, employee, employer}] - empty uses the built-in list' },
    ],
    schema: z.object({ disabled: z.boolean().default(false), rules: z.array(lwfRule).max(40).nullable().default(null) }).strict(),
  },
  {
    key: 'company.gst', label: 'GST registrations', owner: 'system', pack: 'IN', help: 'Invoices must name one of these GSTINs for input tax credit.',
    fields: [
      { name: 'gstin', label: 'Primary GSTIN', type: 'string', default: '', max: 15 },
      { name: 'legalName', label: 'Legal name', type: 'string', default: '', max: 200 },
      { name: 'additionalGstins', label: 'Other state GSTINs', type: 'json', default: [], help: '["33ABCDE1234F1Z5", ...]' },
    ],
    schema: z.object({ gstin: z.string().length(15).or(z.literal('')), legalName: z.string().max(200), additionalGstins: z.array(z.string().length(15)).max(40).default([]) }).strict(),
  },
];
