/**
 * UAE WPS Salary Information File (SIF), MoHRE format: one EDR line per employee, one SCR control line.
 * EDR: EDR,<labour card / person id>,<agent routing code>,<IBAN>,<start>,<end>,<days>,<fixed>,<variable>,<leave days>
 * SCR: SCR,<employer MOL id>,<employer bank routing>,<file date>,<file time>,<salary month MMYYYY>,<records>,<total>,AED,<reference>
 * The bank or exchange house must confirm the exact layout for the client before go-live.
 */
import type { PackFile } from '../types';

const d = (x: Date) => x.toISOString().slice(0, 10);
export const WPS_SIF: PackFile = {
  code: 'wps_sif', label: 'WPS salary file (SIF)',
  build({ run, slips, entity }) {
    const reg = entity.registrations as { molEstablishmentId?: string; bankRoutingCode?: string };
    const start = new Date(run.period); const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
    // FR-PAY-010 / NK-3: reconcile the actual exported amounts in integer fils.
    let total = 0;
    const rows = slips.map((s) => {
      const e = (s.snapshot as { employee?: { statutoryIds?: { molPersonId?: string; agentRoutingCode?: string }; iban?: string } }).employee ?? {};
      const days = Number((s.snapshot as { days?: { forSalary?: number } }).days?.forSalary ?? 0);
      const net = Math.round(s.net * 100);
      if (!Number.isSafeInteger(net) || net < 0) throw new Error('Invalid net pay for salary file');
      const earnings = s.lines.filter((l) => l.kind === 'earning' && ['BASIC', 'HRA', 'CONV', 'TRANSPORT'].includes(l.code)).reduce((a, l) => a + l.amount, 0);
      const fixedFils = Math.min(net, Math.max(0, Math.round(earnings * 100)));
      const fixed = fixedFils / 100;
      const variable = (net - fixedFils) / 100;
      total += net;
      return ['EDR', e.statutoryIds?.molPersonId ?? '', e.statutoryIds?.agentRoutingCode ?? '', e.iban ?? '', d(start), d(end), days, fixed.toFixed(2), variable.toFixed(2), 0].join(',');
    });
    const now = new Date();
    const mm = String(start.getUTCMonth() + 1).padStart(2, '0') + start.getUTCFullYear();
    rows.push(['SCR', reg.molEstablishmentId ?? '', reg.bankRoutingCode ?? '', d(now), now.toISOString().slice(11, 16).replace(':', ''), mm, slips.length, (total / 100).toFixed(2), 'AED', run.publicId.slice(0, 8)].join(','));
    return { name: `${reg.molEstablishmentId ?? 'EMPLOYER'}${now.toISOString().slice(2, 10).replace(/-/g, '')}${now.toISOString().slice(11, 19).replace(/:/g, '')}.SIF`, mime: 'text/plain', body: rows.join('\r\n') + '\r\n' };
  },
};
