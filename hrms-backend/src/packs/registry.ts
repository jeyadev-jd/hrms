/**
 * Jurisdiction pack registry (FR-JUR-003). Adding a country = one folder under src/packs/<code>/ plus one line here.
 * ADGM and other countries follow through the same interface (review §9).
 */
import type { JurisdictionPack } from './types';
import { INDIA } from './in';
import { UAE } from './ae';
import { DIFC } from './ae-difc';

export const PACKS: Record<string, JurisdictionPack> = Object.fromEntries([INDIA, UAE, DIFC].map((p) => [p.code, p]));

export function getPack(code: string): JurisdictionPack {
  const p = PACKS[code];
  if (!p) throw new Error(`Unknown jurisdiction pack ${code}`);
  return p;
}
