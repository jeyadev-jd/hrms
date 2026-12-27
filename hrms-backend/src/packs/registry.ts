/**
 * Jurisdiction pack registry (FR-JUR-003). Adding a country = one folder under src/packs/<code>/ plus one line here.
 * Other countries follow through the same interface (review §9).
 */
import type { JurisdictionPack } from './types';
import { INDIA } from './in';
import { UAE } from './ae';
import { DIFC } from './ae-difc';
import { ADGM } from './ae-adgm';
import { extendPack } from './extensions';
import { CLIENT_EXTENSIONS } from './clients';

const BASE = [INDIA, UAE, DIFC, ADGM];
const byCode = Object.fromEntries(BASE.map((p) => [p.code, p]));
/** FR-EXT-001: client extensions are registered next to the packs they build on. */
const EXTENDED = CLIENT_EXTENSIONS.map((x) => {
  if (!byCode[x.base]) throw new Error(`client extension ${x.code}: unknown base pack ${x.base}`);
  return extendPack(byCode[x.base], x);
});
export const PACKS: Record<string, JurisdictionPack> = Object.fromEntries([...BASE, ...EXTENDED].map((p) => [p.code, p]));

export function getPack(code: string): JurisdictionPack {
  const p = PACKS[code];
  if (!p) throw new Error(`Unknown jurisdiction pack ${code}`);
  return p;
}
