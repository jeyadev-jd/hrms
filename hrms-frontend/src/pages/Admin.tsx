import { Fragment, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useCan } from '../lib/auth';
import { date, titleCase } from '../lib/format';
import { Tabs, Toolbar, Button, Input, Select, Textarea, Field, Card, Badge, Status, PageHeader, Table, Pager, Modal, ErrorText } from '../components/ui';
import { toast } from '../components/toast';
import { AnomalyRules } from './HrExtras';
import { call } from '../lib/api-client';
import { tt } from '../lib/i18n';

/* ---------------- Anomalies ---------------- */
type Anom = { version: number; id: string; ruleCode: string; score: number; details: Record<string, unknown>; status: string; outcome: string | null; createdAt: string; employee: { name: string; code: string } };

export function Anomalies() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('open');
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<Anom | null>(null);
  const { data } = useQuery({ queryKey: ['anomalies', status, page], queryFn: () => api<{ items: Anom[]; total: number; pageSize: number }>(`/anomalies${qs({ status, page, order: 'desc' })}`) });
  return (
    <>
      <PageHeader title={tt("Anomalies")} sub="Review flags without changing attendance or pay." />
      <Tabs value={status} onChange={(s) => { setStatus(s); setPage(1); }}
        items={['open', 'under_review', 'confirmed', 'dismissed'].map((s) => [s, titleCase(s)])} />
      <Card pad={false}>
        <Table head={['Employee', 'Rule', 'Score', 'Detail', 'Raised', '']} emptyText="No anomalies with this status." empty={data?.items.length === 0}>
          {data?.items.map((a) => (
            <tr key={a.id}>
              <td><div className="font-semibold">{a.employee.name}</div><div className="text-xs text-muted">{a.employee.code}</div></td>
              <td><Badge tone={a.score >= 70 ? 'red' : 'amber'}>{titleCase(a.ruleCode)}</Badge></td>
              <td className="num">{a.score}</td>
              <td className="max-w-xs truncate text-label text-muted">{Object.entries(a.details).map(([k, v]) => `${k}: ${v}`).join(' · ')}</td>
              <td className="whitespace-nowrap text-muted">{date(a.createdAt)}</td>
              <td className="text-end">{['open', 'under_review'].includes(a.status) ? <Button size="sm" onClick={() => setSel(a)}>{tt("Review")}</Button> : <span className="text-xs text-muted">{a.outcome}</span>}</td>
            </tr>
          ))}
        </Table>
        {data && <Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      <AnomalyRules />
      {sel && <ReviewAnomaly a={sel} onClose={() => { setSel(null); qc.invalidateQueries({ queryKey: ['anomalies'] }); }} />}
    </>
  );
}

function ReviewAnomaly({ a, onClose }: { a: Anom; onClose: () => void }) {
  const [outcome, setOutcome] = useState('');
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const go = async (status: 'under_review' | 'dismissed' | 'confirmed') => {
    setBusy(true); setErr(null);
    try { await api(`/anomalies/${a.id}`, { method: 'PATCH', body: { version: a.version, status, ...(outcome && { outcome }), ...(notes && { notes }) } }); toast.ok('Updated'); onClose(); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`${titleCase(a.ruleCode)} · ${a.employee.name}`}>
      <div className="space-y-3">
        <pre className="overflow-x-auto rounded-md bg-canvas p-3 text-xs">{JSON.stringify(a.details, null, 2)}</pre>
        <Field label={tt("Outcome")} hint={tt("Required to close")}><Input value={outcome} onChange={(e) => setOutcome(e.target.value)} /></Field>
        <Field label={tt("Notes")}><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <ErrorText error={err} />
        <div className="flex justify-end gap-2">
          {a.status === 'open' && <Button disabled={busy} onClick={() => go('under_review')}>{tt("Start review")}</Button>}
          <Button disabled={busy} onClick={() => go('dismissed')}>{tt("Dismiss")}</Button>
          <Button variant="danger" disabled={busy} onClick={() => go('confirmed')}>{tt("Confirm")}</Button>
        </div>
      </div>
    </Modal>
  );
}

/* ---------------- Audit ---------------- */
type Log = { id: string; at: string; role: string | null; action: string; module: string; entityId: string | null; ip: string | null; result: string; oldValue: unknown; newValue: unknown };

export function Audit() {
  const [module, setModule] = useState('');
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [open, setOpen] = useState<string | null>(null);
  const cursor = cursors.at(-1);
  const { data } = useQuery({ queryKey: ['audit', module, cursor], queryFn: () => api<{ items: Log[]; nextCursor: string | null }>(`/audit-logs${qs({ module, cursor, limit: 50 })}`) });
  return (
    <>
      <PageHeader title={tt("Audit log")} sub="Track changes by module, role and date." />
      <Card pad={false}>
        <Toolbar>
          <Input aria-label={tt("Filter by module")} value={module} onChange={(e) => { setModule(e.target.value); setCursors([undefined]); }} placeholder={tt("Filter by module")} className="w-64" />
        </Toolbar>
        <Table head={['When', 'Module', 'Action', 'Entity', 'Role', 'IP', 'Result']} emptyText="No audit entries match this module." empty={data?.items.length === 0}>
          {data?.items.map((l) => (<Fragment key={l.id}>
            <tr onClick={() => setOpen(open === l.id ? null : l.id)} className="cursor-pointer">
              <td className="num whitespace-nowrap text-label">{new Date(l.at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'medium' })}</td>
              <td className="font-mono text-xs">{l.module}</td>
              <td className="font-semibold">{l.action}</td>
              <td className="max-w-40 truncate font-mono text-xs text-muted">{l.entityId}</td>
              <td className="text-muted">{l.role}</td>
              <td className="font-mono text-xs text-muted">{l.ip}</td>
              <td><Badge tone={l.result === 'success' ? 'green' : 'red'}>{l.result}</Badge></td>
            </tr>
            {open === l.id && <tr key={`${l.id}-d`}><td colSpan={7} className="bg-canvas"><pre className="overflow-x-auto text-xs">{JSON.stringify({ old: l.oldValue, new: l.newValue }, null, 2)}</pre></td></tr>}
          </Fragment>))}
        </Table>
        <div className="flex justify-end gap-1 border-t border-line px-4 py-2">
          <Button size="sm" disabled={cursors.length <= 1} onClick={() => setCursors(cursors.slice(0, -1))}>{tt("Newer")}</Button>
          <Button size="sm" disabled={!data?.nextCursor} onClick={() => setCursors([...cursors, data!.nextCursor!])}>{tt("Older")}</Button>
        </div>
      </Card>
    </>
  );
}

/* ---------------- Organisation setup ---------------- */
type Row = { version: number; id: string; code?: string; name: string; state?: string | null; zone?: string | null; legalEntity?: { code: string } | null; grade?: string | null; isActive: boolean; head?: { name: string } | null };
const KINDS = {
  departments: { label: tt("Departments"), cols: ['Code', 'Name', 'Head'], fields: ['code', 'name'] },
  designations: { label: tt("Designations"), cols: ['Code', 'Name', 'Grade'], fields: ['code', 'name', 'grade'] },
  locations: { label: tt("Locations"), cols: ['Name', 'State / emirate', 'Zone', 'Entity', 'Status'], fields: ['name', 'state', 'zone', 'address'] },
} as const;
type Kind = keyof typeof KINDS;

export function OrgSetup() {
  const can = useCan();
  const qc = useQueryClient();
  const [kind, setKind] = useState<Kind>('departments');
  const [open, setOpen] = useState(false);
  const [editVersion, setEditVersion] = useState<number>();
  const [editId, setEditId] = useState<string | null>(null);
  const [f, setF] = useState<Record<string, string>>({});
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const { data } = useQuery({ queryKey: [kind], queryFn: () => api<{ items: Row[] }>(`/${kind}`) });
  const k = KINDS[kind];
  const ents = useQuery({ queryKey: ['legal-entities'], enabled: open && kind === 'locations', queryFn: () => call('/legal-entities', 'get') });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      if (editId) await api(`/${kind}/${editId}`, { method: 'PATCH', body: { version: editVersion, ...Object.fromEntries(Object.entries(f).filter(([k, v]) => v && k !== 'isActive')), isActive: f.isActive !== 'no' } });
      else await api(`/${kind}`, { method: 'POST', body: Object.fromEntries(Object.entries(f).filter(([, v]) => v)) });
      toast.ok(editId ? tt("Saved") : tt("Added")); setEditId(null); qc.invalidateQueries({ queryKey: [kind] }); setOpen(false); setF({}); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <>
      <PageHeader title={tt("Organisation setup")} actions={can('org:create', 'all') && <Button variant="primary" onClick={() => { setEditId(null); setF({}); setOpen(true); }}><Plus className="size-4" />{tt("Add")} {k.label.slice(0, -1).toLowerCase()}</Button>} />
      <Tabs value={kind} onChange={setKind} items={(Object.keys(KINDS) as Kind[]).map((x) => [x, KINDS[x].label])} />
      <Card pad={false}>
        <Table head={[...k.cols, ...(kind !== 'locations' && can('org:update', 'all') ? [''] : [])]} emptyText={`No ${k.label.toLowerCase()} added yet.`} empty={data?.items.length === 0}>
          {data?.items.map((r) => (
            <tr key={r.id}>
              {kind === 'locations' ? <><td className="font-semibold">{r.name}</td><td>{r.state ?? '—'}</td><td>{r.zone ?? '—'}</td><td>{r.legalEntity?.code ?? '—'}</td><td><Status value={r.isActive ? 'active' : 'inactive'} /></td></>
                : <><td className="font-mono text-label">{r.code}</td><td className="font-semibold">{r.name}</td><td className="text-muted">{kind === 'departments' ? r.head?.name ?? '—' : r.grade ?? '—'}{!r.isActive && <Badge>{tt("Inactive")}</Badge>}</td>
                  {can('org:update', 'all') && <td className="text-end"><Button size="sm" variant="ghost" onClick={() => { setEditId(r.id); setEditVersion(r.version); setErr(null); setF({ code: r.code ?? '', name: r.name, ...(kind === 'designations' && { grade: r.grade ?? '' }), isActive: r.isActive ? 'yes' : 'no' }); setOpen(true); }}>{tt("Edit")}</Button></td>}</>}
            </tr>
          ))}
        </Table>
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title={`${editId ? tt("Edit") : tt("Add")} ${k.label.toLowerCase().slice(0, -1)}`}>
        <form onSubmit={save} className="space-y-3">
          {k.fields.map((x) => <Field key={x} label={x === 'state' ? tt("State / emirate") : x === 'zone' ? tt("Free zone") : titleCase(x)} hint={x === 'zone' ? 'e.g. DIFC; empty for mainland' : undefined}><Input required={x === 'name' || x === 'code'} value={f[x] ?? ''} onChange={(e) => setF({ ...f, [x]: e.target.value })} /></Field>)}
          {editId && <Field label={tt("Status")}><Select value={f.isActive ?? 'yes'} onChange={(e) => setF({ ...f, isActive: e.target.value })}><option value="yes">{tt("Active")}</option><option value="no">{tt("Inactive")}</option></Select></Field>}
          {kind === 'locations' && <Field label={tt("Legal entity")}><Select value={f.legalEntityId ?? ''} onChange={(e) => setF({ ...f, legalEntityId: e.target.value })}><option value="">{tt("Default")}</option>{ents.data?.items.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</Select></Field>}
          <ErrorText error={err} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>{tt("Cancel")}</Button><Button variant="primary" loading={busy}>{tt("Save")}</Button></div>
        </form>
      </Modal>
    </>
  );
}

