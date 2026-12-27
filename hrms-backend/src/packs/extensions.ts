/**
 * FR-EXT-001 / review R7: client-specific behaviour is a client extension built on a jurisdiction pack through the same
 * interfaces, never a fork of the core. An extension may add calculators (run after the base pack's), replace a base
 * calculator by code, and add settings and document types. Everything else (law, files, retention, deadlines) stays
 * the base pack's. The result is a normal JurisdictionPack registered as "<BASE>+<CLIENT>", e.g. "IN+ACME".
 */
import type { Calculator, DocumentTypeDecl, JurisdictionPack } from './types';
import type { SettingDecl } from '../lib/settings';

export interface ClientExtension {
  code: string;      // client code, A-Z0-9, e.g. 'ACME'
  name: string;
  base: string;      // jurisdiction pack code it builds on, e.g. 'IN'
  version: string;
  addCalculators?: Calculator[];
  replaceCalculators?: Record<string, Calculator>;
  settings?: SettingDecl[];
  documentTypes?: DocumentTypeDecl[];
}

export function extendPack(base: JurisdictionPack, ext: ClientExtension): JurisdictionPack {
  if (!/^[A-Z0-9]{2,10}$/.test(ext.code)) throw new Error(`client extension code ${ext.code}: 2-10 capitals or digits`);
  const code = `${base.code}+${ext.code}`;
  if (code.length > 20) throw new Error(`pack code ${code} longer than 20 characters`);
  const unknown = Object.keys(ext.replaceCalculators ?? {}).filter((c) => !base.calculators.some((x) => x.code === c));
  if (unknown.length) throw new Error(`${code}: cannot replace unknown calculators ${unknown.join(', ')}`);
  const clash = (ext.addCalculators ?? []).filter((c) => base.calculators.some((x) => x.code === c.code)).map((c) => c.code);
  if (clash.length) throw new Error(`${code}: added calculators clash with base codes ${clash.join(', ')} (use replaceCalculators)`);
  return {
    ...base,
    code,
    name: `${base.name} · ${ext.name}`,
    version: `${base.version}+${ext.code.toLowerCase()}.${ext.version}`,
    calculators: [...base.calculators.map((c) => ext.replaceCalculators?.[c.code] ?? c), ...(ext.addCalculators ?? [])],
    settings: [...base.settings, ...(ext.settings ?? [])],
    documentTypes: [...base.documentTypes, ...(ext.documentTypes ?? [])],
  };
}
