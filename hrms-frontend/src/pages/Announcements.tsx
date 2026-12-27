import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Plus } from 'lucide-react';
import { api } from '../lib/api';
import { useCan } from '../lib/auth';
import { useOrg } from '../lib/org';
import { date } from '../lib/format';
import { cx, Tabs, Button, Input, Textarea, Field, Card, Badge, Empty, PageHeader, Table, Modal, ErrorText } from '../components/ui';
import { toast } from '../components/toast';
import { call } from '../lib/api-client';
import { tt } from '../lib/i18n';

type Ann = { id: string; title: string; body: string; createdAt: string; targeted: boolean };
type Pol = { id: string; code: string; version: number; title: string; body: string; createdAt: string; acknowledgedAt: string | null; ackCount: number };

export default function Announcements() {
  const can = useCan();
  const qc = useQueryClient();
  const hr = can('announcements:create', 'all');
  const ann = useQuery({ queryKey: ['ann'], queryFn: () => call('/announcements', 'get') });
  const pol = useQuery({ queryKey: ['pol'], queryFn: () => call('/policies', 'get') });
  const [newA, setNewA] = useState(false);
  const [newP, setNewP] = useState(false);
  const [read, setRead] = useState<Pol | null>(null);
  const [acks, setAcks] = useState<Pol | null>(null);
  const ack = async (p: Pol) => { try { await call('/policies/{id}/acknowledge', 'post', { path: { id: p.id } }); toast.ok('Acknowledged'); qc.invalidateQueries({ queryKey: ['pol'] }); setRead(null); } catch (e) { toast.err(e); } };
  const del = async (a: Ann) => { if (!window.confirm('Delete this announcement?')) return; try { await call('/announcements/{id}', 'delete', { path: { id: a.id } }); qc.invalidateQueries({ queryKey: ['ann'] }); } catch (e) { toast.err(e); } };

  return (
    <>
      <PageHeader title={tt("Announcements")} actions={hr && <><Button onClick={() => setNewP(true)}><Plus className="size-4" />{tt("New policy")}</Button><Button variant="primary" onClick={() => setNewA(true)}><Plus className="size-4" />{tt("New announcement")}</Button></>} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          {ann.data?.items.length ? ann.data.items.map((a) => (
            <Card key={a.id}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2"><h2 className="text-[0.9375rem] font-semibold">{a.title}</h2>{a.targeted && <Badge>{tt("team")}</Badge>}</div>
                  <div className="text-xs text-muted">{date(a.createdAt)}</div>
                </div>
                {hr && <Button size="sm" variant="ghost" onClick={() => del(a)}>{tt("Delete")}</Button>}
              </div>
              <p className="mt-2 whitespace-pre-line text-ink-2">{a.body}</p>
            </Card>
          )) : <Card><Empty text="No announcements." /></Card>}
        </div>
        <Card pad={false} title={tt("Policies")} className="h-fit">
          {pol.data?.items.length ? pol.data.items.map((p) => (
            <div key={p.id} className="flex items-center gap-3 border-b border-line/70 px-4 py-2.5 last:border-0">
              <button className="min-w-0 flex-1 text-start" onClick={() => setRead(p)}>
                <div className="font-semibold hover:text-brand-700">{p.title}</div>
                <div className="text-xs text-muted">v{p.version} · {date(p.createdAt)}{hr && ` · ${p.ackCount} acknowledged`}</div>
              </button>
              {p.acknowledgedAt ? <CheckCircle2 className="size-4 text-brand-600" aria-label={tt("Acknowledged")} /> : <Badge tone="amber">{tt("to read")}</Badge>}
              {hr && <Button size="sm" variant="ghost" onClick={() => setAcks(p)}>{tt("Who")}</Button>}
            </div>
          )) : <Empty text="No policies." />}
        </Card>
      </div>

      <Modal open={!!read} onClose={() => setRead(null)} title={read ? `${read.title} (v${read.version})` : ''} width="max-w-2xl">
        {read && <div className="space-y-3">
          <div className="max-h-[55vh] overflow-y-auto whitespace-pre-line rounded-md bg-canvas p-3 text-ink-2">{read.body}</div>
          <div className="flex justify-end">{read.acknowledgedAt ? <span className="text-muted">{tt("Acknowledged")} {date(read.acknowledgedAt)}</span> : <Button variant="primary" onClick={() => ack(read)}>{tt("I have read this")}</Button>}</div>
        </div>}
      </Modal>
      {acks && <AckList p={acks} onClose={() => setAcks(null)} />}
      <NewAnnouncement open={newA} onClose={() => setNewA(false)} />
      <NewPolicy open={newP} onClose={() => setNewP(false)} />
    </>
  );
}

function AckList({ p, onClose }: { p: Pol; onClose: () => void }) {
  const [pending, setPending] = useState(true);
  const { data } = useQuery({ queryKey: ['acks', p.id], queryFn: () => api<{ total: number; acknowledged: number; items: { id: string; code: string; name: string; department: string | null; acknowledgedAt: string | null }[] }>(`/policies/${p.id}/acknowledgements`) });
  const items = data?.items.filter((i) => (pending ? !i.acknowledgedAt : !!i.acknowledgedAt)) ?? [];
  return (
    <Modal open onClose={onClose} title={`${p.title} v${p.version}: ${data?.acknowledged ?? 0} / ${data?.total ?? 0}`} width="max-w-xl">
      <Tabs value={pending ? 'pending' : 'acknowledged'} onChange={(v) => setPending(v === 'pending')}
        items={[['pending', tt("Pending")], ['acknowledged', tt("Acknowledged")]]} />
      <div className="max-h-[50vh] overflow-y-auto"><Table head={['Code', 'Name', 'Department', 'When']} emptyText="No employees in this group." empty={!items.length}>
        {items.map((i) => <tr key={i.id}><td className="num text-muted">{i.code}</td><td>{i.name}</td><td className="text-muted">{i.department ?? '—'}</td><td>{date(i.acknowledgedAt)}</td></tr>)}
      </Table></div>
    </Modal>
  );
}

function NewAnnouncement({ open, onClose }: { open: boolean; onClose: () => void }) {
  const org = useOrg(open);
  const qc = useQueryClient();
  const [f, setF] = useState({ title: '', body: '', expiresAt: '', departmentIds: [] as string[] });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await call('/announcements', 'post', { body: { title: f.title, body: f.body, departmentIds: f.departmentIds, ...(f.expiresAt && { expiresAt: f.expiresAt }) } }); toast.ok('Published'); qc.invalidateQueries({ queryKey: ['ann'] }); onClose(); setF({ title: '', body: '', expiresAt: '', departmentIds: [] }); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const toggle = (id: string) => setF({ ...f, departmentIds: f.departmentIds.includes(id) ? f.departmentIds.filter((x) => x !== id) : [...f.departmentIds, id] });
  return (
    <Modal open={open} onClose={onClose} title={tt("New announcement")} width="max-w-lg">
      <form onSubmit={submit} className="space-y-3">
        <Field label={tt("Title")}><Input required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label={tt("Message")}><Textarea required value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} className="min-h-28" /></Field>
        <Field label={tt("Departments")} hint="None selected = everyone">
          <div className="flex flex-wrap gap-1.5">{org.departments.map((d) => <button type="button" key={d.id} onClick={() => toggle(d.id)} className={cx('h-7 rounded-full px-3 text-label font-semibold', f.departmentIds.includes(d.id) ? 'bg-brand text-white' : 'ring-1 ring-line')}>{d.name}</button>)}</div>
        </Field>
        <Field label="Show until (optional)"><Input type="date" value={f.expiresAt} onChange={(e) => setF({ ...f, expiresAt: e.target.value })} /></Field>
        <ErrorText error={err} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>{tt("Cancel")}</Button><Button variant="primary" loading={busy}>{tt("Publish")}</Button></div>
      </form>
    </Modal>
  );
}

function NewPolicy({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ code: '', title: '', body: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const r = await call('/policies', 'post', { body: f }); toast.ok(`Published v${r.version}`); qc.invalidateQueries({ queryKey: ['pol'] }); onClose(); setF({ code: '', title: '', body: '' }); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={tt("Publish policy")} width="max-w-lg">
      <form onSubmit={submit} className="space-y-3">
        <Field label={tt("Code")} hint="Same code = new version; everyone acknowledges again."><Input required pattern="[a-z0-9_]{2,40}" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toLowerCase() })} placeholder={tt("leave_policy")} className="font-mono" /></Field>
        <Field label={tt("Title")}><Input required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label={tt("Text")}><Textarea required value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} className="min-h-40" /></Field>
        <ErrorText error={err} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>{tt("Cancel")}</Button><Button variant="primary" loading={busy}>{tt("Publish")}</Button></div>
      </form>
    </Modal>
  );
}
