/**
 * UAE mainland pack settings (review §9). Every figure must be confirmed by a UAE payroll specialist before go-live.
 * Data only: no runtime imports.
 */
import { z } from 'zod';
import type { SettingDecl } from '../../lib/settings';

export const AE_SETTINGS: SettingDecl[] = [
  {
    key: 'ae.overtime', label: 'Overtime pay (AED)', owner: 'hr', pack: 'AE',
    help: 'Ordinary overtime on basic salary. Confirm the multiplier and divisors with payroll before deployment.',
    fields: [
      { name: 'rateMultiplier', label: 'Multiplier', type: 'number', default: 1.25, min: 1, max: 3 },
      { name: 'hoursPerDay', label: 'Hours per day', type: 'number', default: 8, min: 1, max: 24 },
      { name: 'daysPerMonth', label: 'Days per month', type: 'number', default: 30, min: 1, max: 31 },
    ],
    schema: z.object({
      rateMultiplier: z.number().min(1).max(3), hoursPerDay: z.number().min(1).max(24),
      daysPerMonth: z.number().min(1).max(31),
    }).partial().strict(),
  },
  {
    key: 'ae.pension', label: 'Pension (GPSSA / ADPF)', owner: 'hr', pack: 'AE',
    help: 'UAE nationals: employee and employer contributions on the contribution salary fixed in January. Abu Dhabi entities pay ADPF.',
    fields: [
      { name: 'employeeRate', label: 'Employee rate', type: 'number', default: 0.11, min: 0, max: 0.3 },
      { name: 'employerRate', label: 'Employer rate', type: 'number', default: 0.15, min: 0, max: 0.3 },
      { name: 'governmentShare', label: 'Government share of employer rate', type: 'number', default: 0.025, min: 0, max: 0.1 },
      { name: 'governmentShareBelow', label: 'Government share applies below (AED/month)', type: 'number', default: 20000, min: 0, max: 1000000 },
      { name: 'minSalary', label: 'Minimum contribution salary (AED)', type: 'number', default: 1000, min: 0, max: 1000000 },
      { name: 'maxSalary', label: 'Maximum contribution salary (AED)', type: 'number', default: 50000, min: 0, max: 1000000 },
      { name: 'components', label: 'Components in contribution salary', type: 'json', default: ['BASIC', 'HRA', 'CONV'], help: 'Component codes, e.g. ["BASIC","HRA"]' },
    ],
    schema: z.object({
      employeeRate: z.number().min(0).max(0.3).optional(), employerRate: z.number().min(0).max(0.3).optional(), governmentShare: z.number().min(0).max(0.1).optional(),
      governmentShareBelow: z.number().min(0).max(1000000).optional(), minSalary: z.number().min(0).max(1000000).optional(), maxSalary: z.number().min(0).max(1000000).optional(),
      components: z.array(z.string().max(20)).max(20).optional(),
    }).strict(),
  },
  {
    key: 'ae.gratuity', label: 'End-of-service gratuity', owner: 'hr', pack: 'AE',
    help: 'Federal Decree-Law 33/2021: 21 days’ basic per year for the first five years, 30 after; at least one year; capped at two years’ wages.',
    fields: [
      { name: 'daysFirstFive', label: 'Days per year (years 1-5)', type: 'number', default: 21, min: 0, max: 60 },
      { name: 'daysAfterFive', label: 'Days per year (after 5)', type: 'number', default: 30, min: 0, max: 60 },
      { name: 'minYears', label: 'Qualifying service (years)', type: 'number', default: 1, min: 0, max: 5 },
      { name: 'capMonths', label: 'Cap (months of basic)', type: 'integer', default: 24, min: 1, max: 120 },
    ],
  },
  {
    key: 'ae.savings', label: 'Alternative savings scheme', owner: 'hr', pack: 'AE',
    help: 'Voluntary scheme (since 10 Oct 2023) instead of gratuity: monthly employer contribution on basic. Chosen per legal entity.',
    fields: [
      { name: 'rateUnderFive', label: 'Rate, under 5 years', type: 'number', default: 0.0583, min: 0, max: 0.2 },
      { name: 'rateFiveAndOver', label: 'Rate, 5 years and over', type: 'number', default: 0.0833, min: 0, max: 0.2 },
    ],
  },
];

export const DIFC_SETTINGS: SettingDecl[] = [
  {
    key: 'difc.dews', label: 'DEWS (DIFC end of service)', owner: 'hr', pack: 'AE-DIFC',
    help: 'DIFC Employment Law: monthly employer contributions to DEWS or another qualifying scheme, instead of gratuity.',
    fields: [
      { name: 'rateUnderFive', label: 'Rate, under 5 years', type: 'number', default: 0.0583, min: 0, max: 0.2 },
      { name: 'rateFiveAndOver', label: 'Rate, 5 years and over', type: 'number', default: 0.0833, min: 0, max: 0.2 },
      { name: 'excludeNationalities', label: 'Not enrolled (nationalities)', type: 'json', default: ['AE', 'SA', 'KW', 'QA', 'BH', 'OM'], help: 'GCC nationals are on the pension scheme instead' },
    ],
    schema: z.object({ rateUnderFive: z.number().min(0).max(0.2).optional(), rateFiveAndOver: z.number().min(0).max(0.2).optional(), excludeNationalities: z.array(z.string().length(2)).max(20).optional() }).strict(),
  },
];
