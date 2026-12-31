import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Plus, Upload } from 'lucide-react';
import { api } from '../lib/api';
import { call } from '../lib/api-client';
import { Button, Input, Select, Textarea, Field, Card, Table, Modal, ErrorText, Empty, Badge, PageHeader, Status, Skeleton } from '../components/ui';
import { toast } from '../components/toast';
import { tt } from '../lib/i18n';

// ---------- FR-EMP-009: organisation chart ----------
type Node = { id: string; code: string; name: string; designation: string | null; department: string | null; managerId: string | null };

function Branch({ node, kids, depth }: { node: Node; kids: Map<string, Node[]>; depth: number }) {
  const children = kids.get(node.id) ?? [];
  const [open, setOpen] = useState(depth < 2);
  return (
    <li>
      <div className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-surface-2">
        {children.length
          ? <button type="button" className="grid size-6 place-items-center rounded hover:bg-white" onClick={() => setOpen(!open)} aria-label={open ? tt('Collapse') : tt('Expand')}>
              {open ? <ChevronDown className="size-4 rtl-flip" /> : <ChevronRight className="size-4 rtl-flip" />}</button>
          : <span className="size-6" />}
        <span className="font-semibold">{node.name}</span>
        <span className="text-xs text-muted">{[node.designation, node.department, node.code].filter(Boolean).join(' · ')}</span>
        {children.length > 0 && <Badge>{children.length}</Badge>}
      </div>
      {open && children.length > 0 && (
        <ul className="ms-5 border-s border-line ps-2">{children.map((c) => <Branch key={c.id} node={c} kids={kids} depth={depth + 1} />)}</ul>
      )}
    </li>
  );
}

/** FR-EMP-009: who reports to whom, built from the manager chain and limited to what you may see. */
export function OrgChart() {
  const q = useQuery({ queryKey: ['org-chart'], queryFn: () => call('/employees/org-chart', 'get') });
  const [find, setFind] = useState('');
  const { roots, kids, hits } = useMemo(() => {
    const items = (q.data?.items ?? []) as Node[];
    const kids = new Map<string, Node[]>();
    for (const n of items) if (n.managerId) kids.set(n.managerId, [...(kids.get(n.managerId) ?? []), n]);
    const f = find.trim().toLowerCase();
    return { roots: items.filter((n) => !n.managerId), kids, hits: f ? items.filter((n) => `${n.name} ${n.code}`.toLowerCase().includes(f)) : [] };
  }, [q.data, find]);
  return (
    <>
      <PageHeader title={tt("Org chart")} sub={q.data ? `${q.data.items.length} ${tt('people')}` : undefined} />
      <Card>
        <Field label={tt("Find a person")} className="mb-3 max-w-sm"><Input value={find} onChange={(e) => setFind(e.target.value)} placeholder={tt("Name or code")} /></Field>
        {q.isLoading ? <Skeleton className="h-40" /> : q.error ? <ErrorText error={q.error} /> : find ? (
          hits.length ? <ul className="space-y-1">{hits.map((n) => <li key={n.id} className="px-2"><span className="font-semibold">{n.name}</span> <span className="text-xs text-muted">{[n.designation, n.code].filter(Boolean).join(' · ')}</span></li>)}</ul> : <Empty text="No match." />
        ) : roots.length ? <ul className="space-y-0.5">{roots.map((r) => <Branch key={r.id} node={r} kids={kids} depth={0} />)}</ul> : <Empty text="No one to show." />}
      </Card>
    </>
  );
}

// ---------- FR-NOT-005: email preferences ----------
/** FR-NOT-005: switch off email for non-critical notices. In-app notices always stay. */
export function EmailPreferences() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['email-prefs'], queryFn: () => call('/me/notification-preferences', 'get') });
  const set = async (type: string, email: boolean) => {
    try { await call('/me/notification-preferences', 'put', { body: { email: { [type]: email } } }); qc.invalidateQueries({ queryKey: ['email-prefs'] }); toast.ok('Saved'); }
    catch (e) { toast.err(e); }
  };
  return (
    <Card title={tt("Email me about")} sub={tt("Security and approval emails always go out.")}>
      {q.isLoading ? <Skeleton className="h-16" /> : (
        <div className="grid gap-2 sm:grid-cols-2">
          {q.data?.items.map((i) => (
            <label key={i.type} className="flex items-center gap-2">
              <input type="checkbox" className="size-4 accent-brand-600" checked={i.email} onChange={(e) => set(i.type, e.target.checked)} />{tt(i.label)}
            </label>
          ))}
        </div>
      )}
    </Card>
  );
}

// ---------- FR-PRV-007: breach register ----------
type Breach = { version: number; id: string; title: string; description: string; severity: string; affectedCount: number; entity: { code: string; name: string; pack: string } | null;
  detectedAt: string; regulatorDueAt: string; regulatorNotifiedAt: string | null; subjectsNotifiedAt: string | null; status: string; closingNote: string | null; overdue: boolean };
const dt = (s: string | null) => (s ? new Date(s).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

/** FR-PRV-007 / CR-12: log a personal-data breach and track the regulator deadline set by the country pack. */
export function BreachRegister() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['breaches'], queryFn: () => api<{ items: Breach[] }>('/privacy/breaches?pageSize=50') });
  const [form, setForm] = useState<{ title: string; description: string; severity: string; affectedCount: string; detectedAt: string } | null>(null);
  const [closing, setClosing] = useState<Breach | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['breaches'] });
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); if (!form) return; setBusy(true); setErr(null);
    try {
      const r = await api<{ regulatorDueAt: string }>('/privacy/breaches', { method: 'POST', idempotent: true, body: { ...form, affectedCount: Number(form.affectedCount || 0), detectedAt: new Date(form.detectedAt).toISOString() } });
      toast.ok(`Logged. Notify the regulator by ${dt(r.regulatorDueAt)}`); refresh(); setForm(null);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const patch = async (b: Breach, body: object) => {
    try { await call('/privacy/breaches/{id}', 'patch', { path: { id: b.id }, body: { ...body, version: b.version } }); toast.ok('Saved'); refresh(); return true; } catch (e) { toast.err(e); return false; }
  };
  return (
    <Card pad={false} title={tt("Data breaches")} className="mt-4"
      action={<Button size="sm" variant="primary" onClick={() => { setErr(null); setForm({ title: '', description: '', severity: 'medium', affectedCount: '', detectedAt: nowLocal() }); }}><Plus className="size-3.5" />{tt("Log breach")}</Button>}>
      {q.isLoading ? <div className="p-4"><Skeleton className="h-20" /></div> : !q.data?.items.length ? <Empty text="No breaches logged." /> : (
        <Table head={['Breach', 'Severity', 'Detected', 'Tell regulator by', 'Status', '']}>
          {q.data.items.map((b) => (
            <tr key={b.id}>
              <td className="font-semibold">{b.title}<div className="max-w-xs truncate text-xs font-normal text-muted">{b.affectedCount} {tt('people')}{b.entity ? ` · ${b.entity.code}` : ''}</div></td>
              <td><Badge tone={b.severity === 'high' ? 'red' : b.severity === 'medium' ? 'amber' : undefined}>{tt(b.severity)}</Badge></td>
              <td className="whitespace-nowrap">{dt(b.detectedAt)}</td>
              <td className="whitespace-nowrap">{dt(b.regulatorDueAt)}{b.overdue && <span className="ms-2"><Badge tone="red">{tt("Overdue")}</Badge></span>}</td>
              <td><Status value={b.status} /></td>
              <td className="space-x-1 whitespace-nowrap text-end">
                {b.status === 'open' && <Button size="sm" onClick={() => patch(b, { regulatorNotified: true })}>{tt("Regulator told")}</Button>}
                {b.status !== 'closed' && !b.subjectsNotifiedAt && <Button size="sm" variant="ghost" onClick={() => patch(b, { subjectsNotified: true })}>{tt("People told")}</Button>}
                {b.status === 'notified' && <Button size="sm" variant="ghost" onClick={() => { setNote(''); setClosing(b); }}>{tt("Close")}</Button>}
              </td>
            </tr>
          ))}
        </Table>
      )}
      <Modal open={!!form} onClose={() => setForm(null)} title={tt("Log breach")} width="max-w-lg">
        {form && <form onSubmit={create} className="grid gap-3 sm:grid-cols-2">
          <Field label={tt("Title")} className="col-span-full"><Input required maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          <Field label={tt("What happened")} className="col-span-full"><Textarea required maxLength={5000} rows={4} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          <Field label={tt("Severity")}><Select value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })}>{['low', 'medium', 'high'].map((s) => <option key={s} value={s}>{tt(s)}</option>)}</Select></Field>
          <Field label={tt("People affected")}><Input type="number" min={0} value={form.affectedCount} onChange={(e) => setForm({ ...form, affectedCount: e.target.value })} /></Field>
          <Field label={tt("Detected at")} className="col-span-full"><Input type="datetime-local" required max={nowLocal()} value={form.detectedAt} onChange={(e) => setForm({ ...form, detectedAt: e.target.value })} /></Field>
          <div className="col-span-full"><ErrorText error={err} /></div>
          <div className="col-span-full flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setForm(null)}>{tt("Cancel")}</Button><Button variant="primary" loading={busy}>{tt("Log")}</Button></div>
        </form>}
      </Modal>
      <Modal open={!!closing} onClose={() => setClosing(null)} title={tt("Close breach")} width="max-w-md">
        <form onSubmit={async (e) => { e.preventDefault(); if (closing && await patch(closing, { close: { note } })) setClosing(null); }} className="grid gap-3">
          <Field label={tt("Closing note")}><Textarea required maxLength={2000} rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setClosing(null)}>{tt("Cancel")}</Button><Button variant="primary">{tt("Close")}</Button></div>
        </form>
      </Modal>
    </Card>
  );
}

// ---------- FR-ATT-013: device punch import ----------
type ImportResult = { received: number; stored: number; duplicates: number; rejected: { index: number; employeeCode: string; reason: string }[] };

/** FR-ATT-013: paste punches exported from a biometric device: one per line, "code,date time[,in|out]". */
export function DevicePunchImport() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [deviceId, setDeviceId] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [res, setRes] = useState<ImportResult | null>(null);
  const parsed = useMemo(() => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const [employeeCode, when, type] = l.split(',').map((x) => x.trim());
    const d = new Date(when?.replace(' ', 'T') ?? '');
    return { employeeCode, at: isNaN(d.getTime()) ? '' : d.toISOString(), ...(type === 'in' || type === 'out' ? { type } : {}) };
  }), [text]);
  const bad = parsed.filter((p) => !p.employeeCode || !p.at).length;
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null); setRes(null);
    try { const r = await api<ImportResult>('/attendance/punch-import', { method: 'POST', body: { deviceId, punches: parsed } }); setRes(r); qc.invalidateQueries({ queryKey: ['daily'] }); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <>
      <Button onClick={() => { setOpen(true); setRes(null); setErr(null); }}><Upload className="size-3.5" />{tt("Device punches")}</Button>
      <Modal open={open} onClose={() => setOpen(false)} title={tt("Import device punches")} width="max-w-xl">
        <form onSubmit={send} className="grid gap-3">
          <Field label={tt("Device")}><Input required maxLength={100} value={deviceId} onChange={(e) => setDeviceId(e.target.value)} placeholder="gate-1" /></Field>
          <Field label={tt("Punches")} hint={tt("One per line: code, date time, in or out (optional)")}>
            <Textarea required rows={8} className="font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} placeholder={'EMP00005,2026-12-24 09:05\nEMP00005,2026-12-24 18:10,out'} />
          </Field>
          <p className="text-xs text-muted">{parsed.length} {tt('lines')}{bad ? ` · ${bad} ${tt('unreadable')}` : ''}</p>
          {res && (
            <div className="rounded-lg border border-line p-3 text-sm">
              <p>{tt("Stored")} <b>{res.stored}</b> · {tt("Already there")} <b>{res.duplicates}</b> · {tt("Rejected")} <b>{res.rejected.length}</b></p>
              {res.rejected.length > 0 && <ul className="mt-1 text-xs text-muted">{res.rejected.slice(0, 10).map((r) => <li key={r.index}>{tt("Line")} {r.index + 1}: {r.employeeCode} · {r.reason}</li>)}</ul>}
            </div>
          )}
          <ErrorText error={err} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>{tt("Close")}</Button><Button variant="primary" loading={busy} disabled={!parsed.length || bad > 0}>{tt("Import")}</Button></div>
        </form>
      </Modal>
    </>
  );
}

