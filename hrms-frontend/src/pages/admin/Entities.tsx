import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { Button, Input, Select, Field, Card, Badge, Status, Table, Modal, ErrorText } from '../../components/ui';
import { toast } from '../../components/toast';
import { tt } from '../../lib/i18n';

type Pack = { code: string; name: string; country: string; currency: string; version: string; settlementDue: { days: number; workingDays: boolean }; claimTax: { label: string } | null; files: { code: string; label: string }[]; calculators: { code: string; label: string; obligation: string | null; isDefault: boolean }[] };
type Entity = { version: number; id: string; code: string; name: string; country: string; pack: string; packFrom: string; currency: string; weekendDays: number[]; registrations: Record<string, string>; calculatorChoices: Record<string, string>; isActive: boolean };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Registration fields each pack asks for. Free keys are allowed too. */
const REG_FIELDS: Record<string, [string, string][]> = {
  IN: [['gstin', 'GSTIN'], ['pfCode', 'PF establishment code'], ['esiCode', 'ESI code'], ['tan', 'TAN']],
  AE: [['molEstablishmentId', 'MOL establishment ID'], ['bankRoutingCode', 'Bank routing code'], ['trn', 'VAT TRN']],
  'AE-DIFC': [['difcRegistration', 'DIFC registration'], ['molEstablishmentId', 'MOL establishment ID'], ['bankRoutingCode', 'Bank routing code'], ['trn', 'VAT TRN']],
  'AE-ADGM': [['adgmRegistration', 'ADGM registration'], ['molEstablishmentId', 'MOL establishment ID'], ['bankRoutingCode', 'Bank routing code'], ['trn', 'VAT TRN']],
};

/** Alternatives per obligation (FR-PEN-003). */
const choicesOf = (p?: Pack) => {
  const g: Record<string, Pack['calculators']> = {};
  for (const c of p?.calculators ?? []) if (c.obligation) (g[c.obligation] ??= []).push(c);
  return Object.entries(g).filter(([, l]) => l.length > 1);
};

/** FR-JUR-001/003: legal entities and the jurisdiction pack each one runs. */
export default function Entities() {
  const qc = useQueryClient();
  const can = useCan();
  const packs = useQuery({ queryKey: ['packs'], queryFn: () => api<{ items: Pack[] }>('/packs') });
  const ents = useQuery({ queryKey: ['legal-entities'], queryFn: () => api<{ items: Entity[] }>('/legal-entities') });
  const [edit, setEdit] = useState<Entity | 'new' | null>(null);
  const packOf = (c: string) => packs.data?.items.find((p) => p.code === c);
  return (
    <div className="space-y-4">
      <Card pad={false} title={tt("Legal entities")} action={can('org:create', 'all') && <Button size="sm" variant="primary" onClick={() => setEdit('new')}><Plus className="size-3.5" />{tt("Add")}</Button>}>
        <Table head={['Code', 'Name', 'Pack', 'Currency', 'Weekend', 'Status', '']}>
          {ents.data?.items.map((e) => <tr key={e.id}>
            <td className="font-semibold">{e.code}</td><td>{e.name}</td><td>{packOf(e.pack)?.name ?? e.pack} <span className="text-muted">from {e.packFrom}</span></td>
            <td>{e.currency}</td><td>{e.weekendDays.map((d) => DAYS[d]).join(', ')}</td><td><Status value={e.isActive ? 'active' : 'inactive'} /></td>
            <td className="text-end">{can('org:update', 'all') && <Button size="sm" variant="ghost" onClick={() => setEdit(e)}>{tt("Edit")}</Button>}</td>
          </tr>)}
        </Table>
      </Card>
      <Card pad={false} title={tt("Jurisdiction packs")}>
        <Table head={['Pack', 'Version', 'Calculators', 'Claim tax', 'Final dues', 'Files']}>
          {packs.data?.items.map((p) => <tr key={p.code}>
            <td className="font-semibold">{p.name} <Badge>{p.code}</Badge></td><td>{p.version}</td>
            <td className="text-label">{p.calculators.map((c) => c.label).join(' · ')}</td>
            <td>{p.claimTax?.label ?? '—'}</td><td>{p.settlementDue.days} {p.settlementDue.workingDays ? 'working days' : 'days'}</td>
            <td>{p.files.map((f) => f.label).join(', ') || 'Built-in'}</td>
          </tr>)}
        </Table>
      </Card>
      {edit && <EntityModal entity={edit === 'new' ? null : edit} packs={packs.data?.items ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); qc.invalidateQueries({ queryKey: ['legal-entities'] }); }} />}
    </div>
  );
}

function EntityModal({ entity, packs, onClose, onSaved }: { entity: Entity | null; packs: Pack[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    code: entity?.code ?? '', name: entity?.name ?? '', pack: entity?.pack ?? 'IN', packFrom: entity?.packFrom ?? '',
    weekendDays: entity?.weekendDays ?? [0], registrations: entity?.registrations ?? {}, calculatorChoices: entity?.calculatorChoices ?? {}, isActive: entity?.isActive ?? true,
  });
  const [err, setErr] = useState<unknown>(null);
  const pack = packs.find((p) => p.code === f.pack);
  const setPack = (code: string) => setF({ ...f, pack: code, calculatorChoices: {}, weekendDays: entity ? f.weekendDays : code.startsWith('AE') ? [0, 6] : [0] });
  const save = async () => {
    setErr(null);
    const registrations = Object.fromEntries(Object.entries(f.registrations).filter(([, v]) => v));
    const body = entity
      ? { version: entity.version, name: f.name, ...(f.pack !== entity.pack ? { pack: f.pack, packFrom: f.packFrom } : {}), weekendDays: f.weekendDays, registrations, calculatorChoices: f.calculatorChoices, isActive: f.isActive }
      : { code: f.code, name: f.name, pack: f.pack, ...(f.packFrom ? { packFrom: f.packFrom } : {}), weekendDays: f.weekendDays, registrations, calculatorChoices: f.calculatorChoices };
    try { await api(entity ? `/legal-entities/${entity.id}` : '/legal-entities', { method: entity ? 'PATCH' : 'POST', body }); toast.ok('Saved'); onSaved(); } catch (e) { setErr(e); }
  };
  return (
    <Modal open title={entity ? `Edit ${entity.code}` : 'Add legal entity'} onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2">
        {!entity && <Field label={tt("Code")}><Input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} placeholder={tt("GM-DXB")} /></Field>}
        <Field label={tt("Name")} className={entity ? 'sm:col-span-2' : ''}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={tt("Pack")}><Select value={f.pack} onChange={(e) => setPack(e.target.value)}>{packs.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</Select></Field>
        <Field label={tt("Applies from")}><Input type="date" value={f.packFrom} onChange={(e) => setF({ ...f, packFrom: e.target.value })} /></Field>
        <Field label={tt("Weekend")} className="sm:col-span-2">
          <div className="flex flex-wrap gap-3">{DAYS.map((d, i) => <label key={d} className="flex items-center gap-1.5 text-label"><input type="checkbox" className="size-4 accent-brand-600" checked={f.weekendDays.includes(i)} onChange={(e) => setF({ ...f, weekendDays: e.target.checked ? [...f.weekendDays, i].sort() : f.weekendDays.filter((x) => x !== i) })} />{d}</label>)}</div>
        </Field>
        {(REG_FIELDS[f.pack] ?? []).map(([k, l]) => <Field key={k} label={l}><Input value={f.registrations[k] ?? ''} onChange={(e) => setF({ ...f, registrations: { ...f.registrations, [k]: e.target.value } })} /></Field>)}
        {choicesOf(pack).map(([ob, list]) => <Field key={ob} label={ob.replace(/_/g, ' ')} className="sm:col-span-2">
          <Select value={f.calculatorChoices[ob] ?? list.find((c) => c.isDefault)?.code ?? ''} onChange={(e) => setF({ ...f, calculatorChoices: { ...f.calculatorChoices, [ob]: e.target.value } })}>{list.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</Select>
        </Field>)}
        {entity && <label className="flex items-center gap-1.5 text-label"><input type="checkbox" className="size-4 accent-brand-600" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} />{tt("Active")}</label>}
      </div>
      <ErrorText error={err} />
      <div className="mt-3 flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>{tt("Cancel")}</Button><Button variant="primary" onClick={save} disabled={!f.name || (!entity && !f.code)}>{tt("Save")}</Button></div>
    </Modal>
  );
}
