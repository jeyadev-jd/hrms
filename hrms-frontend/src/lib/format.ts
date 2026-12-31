import { lang } from './i18n';

/** Dates follow the interface language; digits stay Western (FR-LOC-001). */
export const DL = lang === 'ar' ? 'ar-AE-u-nu-latn' : 'en-IN';
export const inr = (n: number | null | undefined) =>
  n == null ? '—' : `₹${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
export const date = (s: string | null | undefined) =>
  s ? new Date(s.length === 10 ? `${s}T00:00:00` : s).toLocaleDateString(DL, { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
export const time = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleTimeString(DL, { hour: '2-digit', minute: '2-digit' }) : '—';
export const hm = (min: number) => `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
export const today = () => new Date().toLocaleDateString('en-CA');
export const monthLabel = (period: string) => {
  const month = /^\d{4}-(?:0[1-9]|1[0-2])(?=$|-)/.exec(period)?.[0];
  return month ? new Date(`${month}-01T00:00:00`).toLocaleDateString(DL, { month: 'long', year: 'numeric' }) : '—';
};
export const titleCase = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
/** FR-PEN-005 / FR-LOC-001: amount in its own currency; INR keeps lakh grouping. */
export const money = (n: number | null | undefined, currency = 'INR') =>
  n == null ? '—' : currency === 'INR' ? inr(n) : `${currency} ${Number(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
