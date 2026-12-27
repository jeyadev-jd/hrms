/**
 * FR-LOC-001: interface language and text direction.
 * English strings are the keys; lib/i18n-ar.ts holds the Arabic text. Missing keys fall back to English.
 * The choice is a display preference only (no personal data), kept in localStorage. Switching reloads the page
 * so every label, including module-level ones, is rebuilt; the session survives through the refresh cookie.
 */
import { AR } from './i18n-ar';

export type Lang = 'en' | 'ar';
const KEY = 'hrms_lang';

export const lang: Lang = (() => {
  try { return localStorage.getItem(KEY) === 'ar' ? 'ar' : 'en'; } catch { return 'en'; }
})();

export function tt(s: string): string {
  return lang === 'ar' ? AR[s] ?? s : s;
}

export function setLang(l: Lang) {
  try { localStorage.setItem(KEY, l); } catch { /* private mode: stays English */ }
  location.reload();
}

/** Sets <html lang dir> before first render. */
export function applyLang() {
  document.documentElement.lang = lang === 'ar' ? 'ar' : 'en';
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
}
