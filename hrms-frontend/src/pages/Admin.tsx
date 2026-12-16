import { Fragment, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useCan } from '../lib/auth';
import { date, titleCase } from '../lib/format';
import { cx, Button, Input, Select, Textarea, Field, Card, Badge, Status, PageHeader, Table, Pager, Modal, ErrorText } from '../components/ui';
import { toast } from '../components/toast';

/* ---------------- Anomalies ---------------- */
type Anom = { id: string; ruleCode: string; score: number; details: Record<string, unknown>; status: string; outcome: string | null; createdAt: string; employee: { name: string; code: string } };

export function Anomalies() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('open');
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<Anom | null>(null);
  const { data } = useQuery({ queryKey: ['anomalies', status, page], queryFn: () => api<{ items: Anom[]; total: number; pageSize: number }>(`/anomalies${qs({ status, page, order: 'desc' })}`) });
  return (
    <>
      <PageHeader title="Anomalies" sub="Flags for review. They never change attendance or pay." />
      <div className="mb-3 flex gap-1.5">
        {['open', 'under_review', 'confirmed', 'dismissed'].map((s) => (
          <button key={s} onClick={() => { setStatus(s); setPage(1); }} className={cx('h-7 rounded-full px-3 text-[12.5px] font-semibold', status === s ? 'bg-ink text-white' : 'bg-white text-ink-2 ring-1 ring-line')}>{titleCase(s)}</button>
        ))}
      </div>
      <Card pad={false}>
        <Table head={['Employee', 'Rule', 'Score', 'Detail', 'Raised', '']} empty={data?.items.length === 0}>
          {data?.items.map((a) => (
            <tr key={a.id}>
              <td><div className="font-semibold">{a.employee.name}</div><div className="text-[12px] text-muted">{a.employee.code}</div></td>
              <td><Badge tone={a.score >= 70 ? 'red' : 'amber'}>{titleCase(a.ruleCode)}</Badge></td>
              <td className="num">{a.score}</td>
              <td className="max-w-xs truncate text-[12.5px] text-muted">{Object.entries(a.details).map(([k, v]) => `${k}: ${v}`).join(' · ')}</td>
              <td className="whitespace-nowrap text-muted">{date(a.createdAt)}</td>
              <td className="text-right">{['open', 'under_review'].includes(a.status) ? <Button size="sm" onClick={() => setSel(a)}>Review</Button> : <span className="text-[12px] text-muted">{a.outcome}</span>}</td>
            </tr>
          ))}
        </Table>
        {data && <Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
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
    try { await api(`/anomalies/${a.id}`, { method: 'PATCH', body: { status, ...(outcome && { outcome }), ...(notes && { notes }) } }); toast.ok('Updated'); onClose(); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`${titleCase(a.ruleCode)} · ${a.employee.name}`}>
      <div className="space-y-3">
        <pre className="overflow-x-auto rounded-md bg-canvas p-3 text-[12px]">{JSON.stringify(a.details, null, 2)}</pre>
        <Field label="Outcome" hint="Required to close"><Input value={outcome} onChange={(e) => setOutcome(e.target.value)} /></Field>
        <Field label="Notes"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <ErrorText error={err} />
        <div className="flex justify-end gap-2">
          {a.status === 'open' && <Button disabled={busy} onClick={() => go('under_review')}>Start review</Button>}
          <Button disabled={busy} onClick={() => go('dismissed')}>Dismiss</Button>
          <Button variant="danger" disabled={busy} onClick={() => go('confirmed')}>Confirm</Button>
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
      <PageHeader title="Audit log" sub="Append-only." />
      <Card pad={false} title={<Input value={module} onChange={(e) => { setModule(e.target.value); setCursors([undefined]); }} placeholder="Filter module (e.g. payroll.run)" className="h-8 w-64" />}>
        <Table head={['When', 'Module', 'Action', 'Entity', 'Role', 'IP', 'Result']} empty={data?.items.length === 0}>
          {data?.items.map((l) => (<Fragment key={l.id}>
            <tr onClick={() => setOpen(open === l.id ? null : l.id)} className="cursor-pointer">
              <td className="num whitespace-nowrap text-[12.5px]">{new Date(l.at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'medium' })}</td>
              <td className="font-mono text-[12px]">{l.module}</td>
              <td className="font-semibold">{l.action}</td>
              <td className="max-w-40 truncate font-mono text-[11.5px] text-muted">{l.entityId}</td>
              <td className="text-muted">{l.role}</td>
              <td className="font-mono text-[11.5px] text-muted">{l.ip}</td>
              <td><Badge tone={l.result === 'success' ? 'green' : 'red'}>{l.result}</Badge></td>
            </tr>
            {open === l.id && <tr key={`${l.id}-d`}><td colSpan={7} className="bg-canvas"><pre className="overflow-x-auto text-[11.5px]">{JSON.stringify({ old: l.oldValue, new: l.newValue }, null, 2)}</pre></td></tr>}
          </Fragment>))}
        </Table>
        <div className="flex justify-end gap-1 border-t border-line px-4 py-2">
          <Button size="sm" disabled={cursors.length <= 1} onClick={() => setCursors(cursors.slice(0, -1))}>Newer</Button>
          <Button size="sm" disabled={!data?.nextCursor} onClick={() => setCursors([...cursors, data!.nextCursor!])}>Older</Button>
        </div>
      </Card>
    </>
  );
}

/* ---------------- Org setup ---------------- */
type Row = { id: string; code?: string; name: string; state?: string | null; zone?: string | null; legalEntity?: { code: string } | null; grade?: string | null; isActive: boolean; head?: { name: string } | null };
const KINDS = {
  departments: { label: 'Departments', cols: ['Code', 'Name', 'Head'], fields: ['code', 'name'] },
  designations: { label: 'Designations', cols: ['Code', 'Name', 'Grade'], fields: ['code', 'name', 'grade'] },
  locations: { label: 'Locations', cols: ['Name', 'State / emirate', 'Zone', 'Entity', 'Status'], fields: ['name', 'state', 'zone', 'address'] },
} as const;
type Kind = keyof typeof KINDS;

export function OrgSetup() {
  const can = useCan();
  const qc = useQueryClient();
  const [kind, setKind] = useState<Kind>('departments');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<Record<string, string>>({});
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const { data } = useQuery({ queryKey: [kind], queryFn: () => api<{ items: Row[] }>(`/${kind}`) });
  const k = KINDS[kind];
  const ents = useQuery({ queryKey: ['legal-entities'], enabled: open && kind === 'locations', queryFn: () => api<{ items: { id: string; code: string; name: string }[] }>('/legal-entities') });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api(`/${kind}`, { method: 'POST', body: Object.fromEntries(Object.entries(f).filter(([, v]) => v)) }); toast.ok('Added'); qc.invalidateQueries({ queryKey: [kind] }); setOpen(false); setF({}); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <>
      <PageHeader title="Org setup" actions={can('org:create', 'all') && <Button variant="primary" onClick={() => setOpen(true)}><Plus className="size-4" />Add</Button>} />
      <div className="mb-4 flex gap-1 border-b border-line">
        {(Object.keys(KINDS) as Kind[]).map((x) => <button key={x} onClick={() => setKind(x)} className={cx('-mb-px border-b-2 px-3 pb-2 text-[13px] font-semibold', kind === x ? 'border-brand-600' : 'border-transparent text-muted hover:text-ink')}>{KINDS[x].label}</button>)}
      </div>
      <Card pad={false}>
        <Table head={[...k.cols]} empty={data?.items.length === 0}>
          {data?.items.map((r) => (
            <tr key={r.id}>
              {kind === 'locations' ? <><td className="font-semibold">{r.name}</td><td>{r.state ?? '—'}</td><td>{r.zone ?? '—'}</td><td>{r.legalEntity?.code ?? '—'}</td><td><Status value={r.isActive ? 'active' : 'inactive'} /></td></>
                : <><td className="font-mono text-[12.5px]">{r.code}</td><td className="font-semibold">{r.name}</td><td className="text-muted">{kind === 'departments' ? r.head?.name ?? '—' : r.grade ?? '—'}</td></>}
            </tr>
          ))}
        </Table>
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title={`Add ${k.label.toLowerCase().slice(0, -1)}`}>
        <form onSubmit={save} className="space-y-3">
          {k.fields.map((x) => <Field key={x} label={x === 'state' ? 'State / emirate' : x === 'zone' ? 'Free zone' : titleCase(x)} hint={x === 'zone' ? 'e.g. DIFC; empty for mainland' : undefined}><Input required={x === 'name' || x === 'code'} value={f[x] ?? ''} onChange={(e) => setF({ ...f, [x]: e.target.value })} /></Field>)}
          {kind === 'locations' && <Field label="Legal entity"><Select value={f.legalEntityId ?? ''} onChange={(e) => setF({ ...f, legalEntityId: e.target.value })}><option value="">Default</option>{ents.data?.items.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</Select></Field>}
          <ErrorText error={err} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" loading={busy}>Save</Button></div>
        </form>
      </Modal>
    </>
  );
}

