import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api } from '../lib/api';
import { date, titleCase } from '../lib/format';
import { Button, Input, Field, Card, Table, Modal, ErrorText, Empty, Badge } from '../components/ui';
import { EmployeeSelect } from '../components/EmployeeSelect';
import { toast } from '../components/toast';
import { call } from '../lib/api-client';
import { tt } from '../lib/i18n';

type Del = { id: string; startsOn: string; endsOn: string; requestTypes: string[]; reason: string; revokedAt: string | null; to: { employeeId: string | null; name: string } };
const TYPES = ['leave', 'regularisation', 'overtime', 'comp_off', 'reimbursement', 'profile_change', 'probation', 'separation'];
const today = () => new Date().toLocaleDateString('en-CA');

/** FR-APR-005: hand your approvals to someone for a date range (e.g. while on leave). You keep your own right to act. */
export function Delegations() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['delegations'], queryFn: () => call('/me/delegations', 'get') });
  const [form, setForm] = useState<{ toEmployeeId: string; startsOn: string; endsOn: string; reason: string; requestTypes: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['delegations'] });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (!form) return; setBusy(true); setErr(null);
    try { await api('/me/delegations', { method: 'POST', idempotent: true, body: form }); toast.ok('Delegation set'); refresh(); setForm(null); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const revoke = async (d: Del) => {
    try { await call('/me/delegations/{id}', 'delete', { path: { id: d.id } }); toast.ok('Delegation ended'); refresh(); } catch (e) { toast.err(e); }
  };
  const live = (d: Del) => !d.revokedAt && d.endsOn >= today();
  return (
    <Card pad={false} className="mt-4" title={tt("Delegate my approvals")}
      action={<Button size="sm" variant="primary" onClick={() => setForm({ toEmployeeId: '', startsOn: today(), endsOn: today(), reason: '', requestTypes: [] })}><Plus className="size-3.5" />{tt("Delegate")}</Button>}>
      {!data?.items.length ? <Empty text="No delegations." /> : (
        <Table head={['To', 'From', 'Until', 'Covers', 'Status', '']}>
          {data.items.map((d) => (
            <tr key={d.id}>
              <td className="font-semibold">{d.to.name}<div className="max-w-xs truncate text-xs font-normal text-muted">{d.reason}</div></td>
              <td>{date(d.startsOn)}</td><td>{date(d.endsOn)}</td>
              <td className="space-x-1">{d.requestTypes.length ? d.requestTypes.map((t) => <Badge key={t}>{titleCase(t)}</Badge>) : <span className="text-muted">{tt("All requests")}</span>}</td>
              <td>{d.revokedAt ? <span className="text-muted">{tt("Ended")}</span> : live(d) ? <Badge tone="green">{tt("Active")}</Badge> : <span className="text-muted">{tt("Expired")}</span>}</td>
              <td className="text-end">{live(d) && <Button size="sm" variant="ghost" onClick={() => revoke(d)}>{tt("End")}</Button>}</td>
            </tr>
          ))}
        </Table>
      )}
      <Modal open={!!form} onClose={() => setForm(null)} title={tt("Delegate my approvals")} width="max-w-lg">
        {form && <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
          <Field label={tt("Person")} className="col-span-full"><EmployeeSelect required value={form.toEmployeeId} onChange={(toEmployeeId) => setForm((f) => f && { ...f, toEmployeeId })} status="active" /></Field>
          <Field label={tt("From")}><Input type="date" required min={today()} value={form.startsOn} onChange={(e) => setForm({ ...form, startsOn: e.target.value })} /></Field>
          <Field label={tt("Until")}><Input type="date" required min={form.startsOn} value={form.endsOn} onChange={(e) => setForm({ ...form, endsOn: e.target.value })} /></Field>
          <fieldset className="col-span-full">
            <legend className="mb-1.5 text-label font-medium">{tt("Covers")} <span className="font-normal text-muted">(none ticked = all)</span></legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {TYPES.map((t) => <label key={t} className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-600" checked={form.requestTypes.includes(t)}
                onChange={(e) => setForm({ ...form, requestTypes: e.target.checked ? [...form.requestTypes, t] : form.requestTypes.filter((x) => x !== t) })} />{titleCase(t)}</label>)}
            </div>
          </fieldset>
          <Field label={tt("Reason")} className="col-span-full"><Input required maxLength={500} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
          <div className="col-span-full"><ErrorText error={err} /></div>
          <div className="col-span-full flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setForm(null)}>{tt("Cancel")}</Button><Button variant="primary" loading={busy}>{tt("Save")}</Button></div>
        </form>}
      </Modal>
    </Card>
  );
}

type Res = { id: string; lastWorkingDate: string; reason: string; status: string; createdAt: string };

/** N-02: resign; the request goes to the manager, then HR. Withdraw while it is pending. */
export function Resignation() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['resignation'], queryFn: () => call('/me/resignation', 'get') });
  const [form, setForm] = useState<{ lastWorkingDate: string; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['resignation'] });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); if (!form) return; setBusy(true); setErr(null);
    try { await call('/me/resignation', 'post', { body: form, idempotent: true }); toast.ok('Resignation sent for approval'); refresh(); setForm(null); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const withdraw = async (r: Res) => {
    try { await call('/me/resignation/{id}', 'delete', { path: { id: r.id } }); toast.ok('Withdrawn'); refresh(); } catch (e) { toast.err(e); }
  };
  const open = data?.items.find((r) => r.status === 'pending' || r.status === 'approved');
  return (
    <Card title={tt("Resignation")} action={!open && <Button size="sm" onClick={() => setForm({ lastWorkingDate: '', reason: '' })}>{tt("Resign")}</Button>}>
      {!data?.items.length ? <p className="text-muted">{tt("No resignation on file.")}</p> : (
        <ul className="divide-y divide-line/70">
          {data.items.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>{tt("Last day")} <span className="font-semibold">{date(r.lastWorkingDate)}</span> <span className="text-muted">· {titleCase(r.status)}</span></span>
              {r.status === 'pending' && <Button size="sm" variant="ghost" onClick={() => withdraw(r)}>{tt("Withdraw")}</Button>}
            </li>
          ))}
        </ul>
      )}
      <Modal open={!!form} onClose={() => setForm(null)} title={tt("Resign")}>
        {form && <form onSubmit={submit} className="space-y-3">
          <Field label={tt("Proposed last working day")}><Input type="date" required min={today()} value={form.lastWorkingDate} onChange={(e) => setForm({ ...form, lastWorkingDate: e.target.value })} /></Field>
          <Field label={tt("Reason")}><Input required maxLength={1000} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
          <p className="text-xs text-muted">{tt("Your manager, then HR, approve it. You can withdraw it until then.")}</p>
          <ErrorText error={err} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setForm(null)}>{tt("Cancel")}</Button><Button variant="danger" loading={busy}>{tt("Send")}</Button></div>
        </form>}
      </Modal>
    </Card>
  );
}
