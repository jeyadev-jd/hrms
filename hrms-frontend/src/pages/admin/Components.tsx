import { Fragment, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { inr, titleCase } from '../../lib/format';
import { Button, Card, Table, Field, Input, Select, Modal, ErrorText, Badge, SkeletonRows } from '../../components/ui';
import { toast } from '../../components/toast';
import { tt } from '../../lib/i18n';

type Comp = { version: number; id: string; code: string; name: string; kind: string; calc: 'fixed' | 'percent_of_basic' | 'balance' | 'formula'; formula: string | null; percent: number | null; sortOrder: number; isActive: boolean };

/**
 * FR-CFG-003: company salary components and their rules. A formula may use CTC, CTC_M (CTC / 12) and components
 * earlier in the order, with + - * / ( ), min, max and round. Statutory amounts are never set here.
 */
export default function Components() {
  const can = useCan();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['components'], queryFn: () => api<{ items: Comp[] }>('/salary-components') });
  const [edit, setEdit] = useState<Comp | null>(null);
  const [ctc, setCtc] = useState(600000);
  const pv = useQuery({ queryKey: ['components-preview', ctc, q.dataUpdatedAt], enabled: ctc > 0 && !!q.data, retry: false,
    queryFn: () => api<{ lines: { code: string; monthly: number }[]; monthlyTotal: number }>('/salary-components/preview', { method: 'POST', body: { ctcAnnual: ctc } }) });
  const rule = (c: Comp) => c.calc === 'formula' ? <code className="text-xs">{c.formula}</code> : c.calc === 'percent_of_basic' ? `${c.percent}% ${tt('of basic')}` : c.calc === 'balance' ? tt('Rest of CTC / 12') : tt('Amount per employee');

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_22rem]">
      <Card pad={false} title={tt("Salary components")}>
        <Table head={['Order', 'Component', 'Kind', 'Rule', '']}>
          {q.isLoading ? <SkeletonRows rows={6} cols={5} /> : q.data?.items.map((c) => (
            <tr key={c.id} className={c.isActive ? '' : 'opacity-50'}>
              <td className="num">{c.sortOrder}</td>
              <td className="font-semibold">{c.name} <span className="font-mono text-xs font-normal text-muted">{c.code}</span></td>
              <td>{tt(titleCase(c.kind))}</td>
              <td>{rule(c)}</td>
              <td className="text-end">{can('payroll_config:update', 'all') && <Button size="sm" variant="ghost" onClick={() => setEdit(c)}>{tt("Edit")}</Button>}</td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title={tt("Preview")}>
        <Field label={tt("CTC / year")}><Input type="number" min="1" value={ctc} onChange={(e) => setCtc(+e.target.value)} className="num" /></Field>
        {pv.error ? <div className="mt-3"><ErrorText error={pv.error} /></div> : pv.data && (
          <dl className="mt-3 grid grid-cols-[1fr_auto] gap-y-1">
            {pv.data.lines.map((l) => <Fragment key={l.code}><dt className="text-muted">{l.code}</dt><dd className="num text-end">{inr(l.monthly)}</dd></Fragment>)}
            <dt className="border-t border-line pt-1 font-semibold">{tt("Monthly total")}</dt><dd className="num border-t border-line pt-1 text-end font-semibold">{inr(pv.data.monthlyTotal)}</dd>
          </dl>
        )}
        <p className="mt-3 text-xs text-muted">{tt("Used when a salary is revised with “Company rules”. Fixed components are entered per employee.")}</p>
      </Card>
      {edit && <EditComponent c={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); qc.invalidateQueries({ queryKey: ['components'] }); }} />}
    </div>
  );
}

function EditComponent({ c, onClose, onSaved }: { c: Comp; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: c.name, calc: c.calc, formula: c.formula ?? '', percent: c.percent ?? 0, sortOrder: c.sortOrder, isActive: c.isActive });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      await api(`/salary-components/${c.id}`, { method: 'PATCH', body: {
        version: c.version, name: f.name, calc: f.calc, sortOrder: f.sortOrder, isActive: f.isActive,
        formula: f.calc === 'formula' ? f.formula : null, percent: f.calc === 'percent_of_basic' ? f.percent : null,
      } });
      toast.ok('Saved'); onSaved();
    } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`${tt("Edit")} ${c.code}`}>
      <form onSubmit={save} className="space-y-3">
        <Field label={tt("Name")}><Input required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tt("Rule")}><Select value={f.calc} onChange={(e) => setF({ ...f, calc: e.target.value as Comp['calc'] })}>
            <option value="fixed">{tt("Amount per employee")}</option><option value="percent_of_basic">{tt("% of basic")}</option>
            <option value="formula">{tt("Formula")}</option><option value="balance">{tt("Rest of CTC / 12")}</option>
          </Select></Field>
          <Field label={tt("Order")}><Input type="number" min="0" max="999" value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: +e.target.value })} className="num" /></Field>
        </div>
        {f.calc === 'formula' && <Field label={tt("Formula")} hint={tt("CTC, CTC_M, earlier codes; + - * / ( ) min max round")}><Input required maxLength={200} value={f.formula} onChange={(e) => setF({ ...f, formula: e.target.value })} placeholder="min(round(BASIC * 0.4), 20000)" className="font-mono" /></Field>}
        {f.calc === 'percent_of_basic' && <Field label={tt("% of basic")}><Input type="number" min="0" max="100" step="0.01" value={f.percent} onChange={(e) => setF({ ...f, percent: +e.target.value })} className="num" /></Field>}
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-600" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} />{tt("Active")}</label>
        {!f.isActive && <Badge tone="amber">{tt("Not used for new salaries")}</Badge>}
        <ErrorText error={err} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>{tt("Cancel")}</Button><Button variant="primary" loading={busy}>{tt("Save")}</Button></div>
      </form>
    </Modal>
  );
}
