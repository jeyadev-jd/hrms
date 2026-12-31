import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useCan } from '../lib/auth';
import { date, titleCase } from '../lib/format';
import { Button, Input, Select, Textarea, Field, Card, Table, Modal, ErrorText, Empty, Badge, PageHeader, Status, Pager, Tabs, Skeleton, SkeletonRows } from '../components/ui';
import { EmployeeSelect } from '../components/EmployeeSelect';
import { toast } from '../components/toast';
import { tt } from '../lib/i18n';

type Paged<T> = { items: T[]; page: number; pageSize: number; total: number };
const today = () => new Date().toLocaleDateString('en-CA');
const dt = (s: string | null) => (s ? new Date(s).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

/** Small form helper: one modal, one submit, errors shown inline. */
function useForm<T>() {
  const [form, setForm] = useState<T | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const submit = (fn: (f: T) => Promise<unknown>, ok: string) => async (e: React.FormEvent) => {
    e.preventDefault(); if (!form) return; setBusy(true); setErr(null);
    try { await fn(form); toast.ok(ok); setForm(null); } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  return { form, setForm, busy, err, submit, open: (f: T) => { setErr(null); setForm(f); } };
}
const Actions = ({ busy, onCancel, label = 'Save' }: { busy: boolean; onCancel: () => void; label?: string }) => (
  <div className="col-span-full flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onCancel}>{tt("Cancel")}</Button><Button variant="primary" loading={busy}>{tt(label)}</Button></div>
);

// =====================================================================================================
// FR-LTR-005: assets
// =====================================================================================================
type Asset = { id: string; code: string; name: string; category: string; serialNo: string | null; status: string; notes: string | null; version: number; holder: { employeeId: string; name: string; since: string } | null };

/** FR-LTR-005: company assets and who holds them. */
export function Assets() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [find, setFind] = useState('');
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['assets', status, find, page], queryFn: () => api<Paged<Asset>>(`/assets${qs({ status, q: find, page })}`) });
  const add = useForm<{ code: string; name: string; category: string; serialNo: string }>();
  const give = useForm<{ asset: Asset; employeeId: string }>();
  const back = useForm<{ asset: Asset; condition: string; toRepair: boolean }>();
  const refresh = () => qc.invalidateQueries({ queryKey: ['assets'] });
  const retire = async (a: Asset, to: string) => { try { await api(`/assets/${a.id}`, { method: 'PATCH', body: { status: to, version: a.version } }); toast.ok('Saved'); refresh(); } catch (e) { toast.err(e); } };
  return (
    <>
      <PageHeader title={tt("Assets")} actions={<Button variant="primary" onClick={() => add.open({ code: '', name: '', category: 'laptop', serialNo: '' })}><Plus className="size-3.5" />{tt("Add asset")}</Button>} />
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Field label={tt("Find")}><Input value={find} onChange={(e) => { setFind(e.target.value); setPage(1); }} placeholder={tt("Code, name or serial")} /></Field>
        <Field label={tt("Status")}><Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">{tt("All")}</option>{['in_stock', 'assigned', 'repair', 'retired'].map((s) => <option key={s} value={s}>{tt(titleCase(s))}</option>)}</Select></Field>
      </div>
      <Card pad={false}>
        {q.isLoading ? <Table head={['Code', 'Asset', 'Status', 'Holder', '']}><SkeletonRows rows={4} cols={5} /></Table> : !q.data?.items.length ? <Empty text="No assets." /> : (<>
          <Table head={['Code', 'Asset', 'Status', 'Holder', '']}>
            {q.data.items.map((a) => (
              <tr key={a.id}>
                <td className="font-mono text-xs">{a.code}</td>
                <td className="font-semibold">{a.name}<div className="text-xs font-normal text-muted">{[titleCase(a.category), a.serialNo].filter(Boolean).join(' · ')}</div></td>
                <td><Status value={a.status} /></td>
                <td>{a.holder ? <>{a.holder.name}<div className="text-xs text-muted">{tt("since")} {date(a.holder.since)}</div></> : <span className="text-muted">—</span>}</td>
                <td className="space-x-1 whitespace-nowrap text-end">
                  {a.status === 'in_stock' && <Button size="sm" onClick={() => give.open({ asset: a, employeeId: '' })}>{tt("Issue")}</Button>}
                  {a.status === 'assigned' && <Button size="sm" onClick={() => back.open({ asset: a, condition: '', toRepair: false })}>{tt("Take back")}</Button>}
                  {a.status === 'repair' && <Button size="sm" variant="ghost" onClick={() => retire(a, 'in_stock')}>{tt("Repaired")}</Button>}
                  {['in_stock', 'repair'].includes(a.status) && <Button size="sm" variant="ghost" onClick={() => retire(a, 'retired')}>{tt("Retire")}</Button>}
                </td>
              </tr>
            ))}
          </Table>
          <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
        </>)}
      </Card>
      <Modal open={!!add.form} onClose={() => add.setForm(null)} title={tt("Add asset")} width="max-w-lg">
        {add.form && <form onSubmit={add.submit((f) => api('/assets', { method: 'POST', body: { ...f, serialNo: f.serialNo || undefined } }).then(refresh), 'Asset added')} className="grid gap-3 sm:grid-cols-2">
          <Field label={tt("Code")}><Input required pattern="[A-Za-z0-9_\-]{1,40}" value={add.form.code} onChange={(e) => add.setForm({ ...add.form!, code: e.target.value })} /></Field>
          <Field label={tt("Category")}><Select value={add.form.category} onChange={(e) => add.setForm({ ...add.form!, category: e.target.value })}>{['laptop', 'phone', 'monitor', 'access_card', 'vehicle', 'other'].map((c) => <option key={c} value={c}>{tt(titleCase(c))}</option>)}</Select></Field>
          <Field label={tt("Name")} className="col-span-full"><Input required maxLength={200} value={add.form.name} onChange={(e) => add.setForm({ ...add.form!, name: e.target.value })} /></Field>
          <Field label={tt("Serial number")} className="col-span-full"><Input maxLength={100} value={add.form.serialNo} onChange={(e) => add.setForm({ ...add.form!, serialNo: e.target.value })} /></Field>
          <div className="col-span-full"><ErrorText error={add.err} /></div>
          <Actions busy={add.busy} onCancel={() => add.setForm(null)} />
        </form>}
      </Modal>
      <Modal open={!!give.form} onClose={() => give.setForm(null)} title={`${tt("Issue")} ${give.form?.asset.code ?? ''}`} width="max-w-md">
        {give.form && <form onSubmit={give.submit((f) => api(`/assets/${f.asset.id}/assign`, { method: 'POST', body: { employeeId: f.employeeId } }).then(refresh), 'Issued')} className="grid gap-3">
          <Field label={tt("Person")}><EmployeeSelect required value={give.form.employeeId} onChange={(employeeId) => give.setForm((f) => f && { ...f, employeeId })} status="active" /></Field>
          <ErrorText error={give.err} />
          <Actions busy={give.busy} onCancel={() => give.setForm(null)} label="Issue" />
        </form>}
      </Modal>
      <Modal open={!!back.form} onClose={() => back.setForm(null)} title={`${tt("Take back")} ${back.form?.asset.code ?? ''}`} width="max-w-md">
        {back.form && <form onSubmit={back.submit((f) => api(`/assets/${f.asset.id}/return`, { method: 'POST', body: { condition: f.condition, toRepair: f.toRepair } }).then(refresh), 'Returned')} className="grid gap-3">
          <Field label={tt("Condition")}><Input required maxLength={200} value={back.form.condition} onChange={(e) => back.setForm({ ...back.form!, condition: e.target.value })} /></Field>
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-600" checked={back.form.toRepair} onChange={(e) => back.setForm({ ...back.form!, toRepair: e.target.checked })} />{tt("Send for repair")}</label>
          <ErrorText error={back.err} />
          <Actions busy={back.busy} onCancel={() => back.setForm(null)} />
        </form>}
      </Modal>
    </>
  );
}

/** FR-LTR-005 / FR-LTR-006: what I hold and what training I took (profile cards). */
export function MyAssetsTraining() {
  const can = useCan();
  const a = useQuery({ queryKey: ['my-assets'], queryFn: () => api<{ items: { id: string; asset: { code: string; name: string }; assignedAt: string; returnedAt: string | null }[] }>('/me/assets'), enabled: can('assets:read') });
  const t = useQuery({ queryKey: ['my-training'], queryFn: () => api<{ items: { id: string; program: { title: string; startsOn: string; mandatory: boolean }; status: string; certificateExpires: string | null; certificate: string | null }[] }>('/me/training'), enabled: can('training:read') });
  const held = a.data?.items.filter((x) => !x.returnedAt) ?? [];
  return (
    <>
      {can('assets:read') && <Card title={tt("Assets I hold")}>
        {a.isLoading ? <Skeleton className="h-12" /> : held.length ? <ul className="space-y-1">{held.map((x) => <li key={x.id}><span className="font-semibold">{x.asset.name}</span> <span className="text-xs text-muted">{x.asset.code} · {tt("since")} {date(x.assignedAt)}</span></li>)}</ul> : <p className="text-muted">{tt("None.")}</p>}
      </Card>}
      {can('training:read') && <Card title={tt("My training")}>
        {t.isLoading ? <Skeleton className="h-12" /> : t.data?.items.length ? <ul className="space-y-1.5">{t.data.items.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center gap-2"><span className="font-semibold">{x.program.title}</span>
            <span className="text-xs text-muted">{date(x.program.startsOn)}</span><Status value={x.status} />
            {x.certificate && <Badge tone={x.certificate === 'valid' ? 'green' : x.certificate === 'expiring' ? 'amber' : 'red'}>{tt(titleCase(x.certificate))} {date(x.certificateExpires)}</Badge>}
            {x.program.mandatory && <Badge>{tt("Mandatory")}</Badge>}</li>))}</ul> : <p className="text-muted">{tt("None.")}</p>}
      </Card>}
    </>
  );
}

// =====================================================================================================
// FR-LTR-006: training
// =====================================================================================================
type Prog = { id: string; title: string; provider: string | null; startsOn: string; endsOn: string; mandatory: boolean; certificateValidMonths: number | null; enrolled: number };
type Enr = { id: string; employee: { id: string; code: string; name: string }; status: string; completedOn: string | null; certificateExpires: string | null };

/** FR-LTR-006: programmes, who is enrolled, completion and certificate expiry. */
export function Training() {
  const qc = useQueryClient();
  const can = useCan();
  const hr = can('training:update', 'all');
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<Prog | null>(null);
  const q = useQuery({ queryKey: ['programs', page], queryFn: () => api<Paged<Prog>>(`/training-programs${qs({ page })}`) });
  const [enrPage, setEnrPage] = useState(1);
  const e = useQuery({ queryKey: ['enrollments', sel?.id, enrPage], queryFn: () => api<Paged<Enr>>(`/training-programs/${sel!.id}/enrollments${qs({ page: enrPage })}`), enabled: !!sel });
  const add = useForm<{ title: string; provider: string; startsOn: string; endsOn: string; mandatory: boolean; months: string }>();
  const enrol = useForm<{ employeeId: string }>();
  const refresh = () => { qc.invalidateQueries({ queryKey: ['programs'] }); qc.invalidateQueries({ queryKey: ['enrollments'] }); };
  const act = async (x: Enr, action: 'complete' | 'cancel') => { try { await api(`/training-enrollments/${x.id}/${action}`, { method: 'POST', body: {} }); toast.ok('Saved'); refresh(); } catch (err) { toast.err(err); } };
  return (
    <>
      <PageHeader title={tt("Training")} actions={can('training:create', 'all') && <Button variant="primary" onClick={() => add.open({ title: '', provider: '', startsOn: today(), endsOn: today(), mandatory: false, months: '' })}><Plus className="size-3.5" />{tt("Add programme")}</Button>} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card pad={false} title={tt("Programmes")}>
          {q.isLoading ? <Table head={['Programme', 'Dates', 'Enrolled']}><SkeletonRows rows={4} cols={3} /></Table> : !q.data?.items.length ? <Empty text="No programmes." /> : (<>
            <Table head={['Programme', 'Dates', 'Enrolled']}>
              {q.data.items.map((p) => (
                <tr key={p.id} className={sel?.id === p.id ? 'bg-brand-50' : 'cursor-pointer'} onClick={() => { setSel(p); setEnrPage(1); }}>
                  <td className="font-semibold">{p.title}{p.mandatory && <span className="ms-2"><Badge>{tt("Mandatory")}</Badge></span>}<div className="text-xs font-normal text-muted">{[p.provider, p.certificateValidMonths && `${tt('certificate')} ${p.certificateValidMonths} ${tt('months')}`].filter(Boolean).join(' · ')}</div></td>
                  <td className="whitespace-nowrap">{date(p.startsOn)}{p.endsOn !== p.startsOn && ` – ${date(p.endsOn)}`}</td>
                  <td>{p.enrolled}</td>
                </tr>
              ))}
            </Table>
            <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
          </>)}
        </Card>
        <Card pad={false} title={sel ? sel.title : tt("Pick a programme")} action={sel && hr && <Button size="sm" onClick={() => enrol.open({ employeeId: '' })}><Plus className="size-3.5" />{tt("Enrol")}</Button>}>
          {!sel ? <Empty text="Pick a programme to see who is enrolled." /> : e.isLoading ? <Table head={['Person', 'Status', 'Certificate', '']}><SkeletonRows rows={3} cols={4} /></Table> : !e.data?.items.length ? <Empty text="No one enrolled." /> : (<>
            <Table head={['Person', 'Status', 'Certificate', '']}>
              {e.data.items.map((x) => (
                <tr key={x.id}>
                  <td className="font-semibold">{x.employee.name}<div className="text-xs font-normal text-muted">{x.employee.code}</div></td>
                  <td><Status value={x.status} /></td>
                  <td>{x.certificateExpires ? `${tt('until')} ${date(x.certificateExpires)}` : '—'}</td>
                  <td className="space-x-1 whitespace-nowrap text-end">{hr && x.status === 'enrolled' && <><Button size="sm" onClick={() => act(x, 'complete')}>{tt("Completed")}</Button><Button size="sm" variant="ghost" onClick={() => act(x, 'cancel')}>{tt("Cancel")}</Button></>}</td>
                </tr>
              ))}
            </Table>
            <Pager page={e.data.page} pageSize={e.data.pageSize} total={e.data.total} onPage={setEnrPage} />
          </>)}
        </Card>
      </div>
      <Modal open={!!add.form} onClose={() => add.setForm(null)} title={tt("Add programme")} width="max-w-lg">
        {add.form && <form onSubmit={add.submit((f) => api('/training-programs', { method: 'POST', body: { title: f.title, provider: f.provider || undefined, startsOn: f.startsOn, endsOn: f.endsOn, mandatory: f.mandatory, ...(f.months ? { certificateValidMonths: Number(f.months) } : {}) } }).then(refresh), 'Programme added')} className="grid gap-3 sm:grid-cols-2">
          <Field label={tt("Title")} className="col-span-full"><Input required maxLength={200} value={add.form.title} onChange={(e) => add.setForm({ ...add.form!, title: e.target.value })} /></Field>
          <Field label={tt("Provider")} className="col-span-full"><Input maxLength={200} value={add.form.provider} onChange={(e) => add.setForm({ ...add.form!, provider: e.target.value })} /></Field>
          <Field label={tt("From")}><Input type="date" required value={add.form.startsOn} onChange={(e) => add.setForm({ ...add.form!, startsOn: e.target.value })} /></Field>
          <Field label={tt("Until")}><Input type="date" required min={add.form.startsOn} value={add.form.endsOn} onChange={(e) => add.setForm({ ...add.form!, endsOn: e.target.value })} /></Field>
          <Field label={tt("Certificate valid (months)")}><Input type="number" min={1} max={120} value={add.form.months} onChange={(e) => add.setForm({ ...add.form!, months: e.target.value })} /></Field>
          <label className="mt-6 flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-600" checked={add.form.mandatory} onChange={(e) => add.setForm({ ...add.form!, mandatory: e.target.checked })} />{tt("Mandatory")}</label>
          <div className="col-span-full"><ErrorText error={add.err} /></div>
          <Actions busy={add.busy} onCancel={() => add.setForm(null)} />
        </form>}
      </Modal>
      <Modal open={!!enrol.form} onClose={() => enrol.setForm(null)} title={tt("Enrol")} width="max-w-md">
        {enrol.form && sel && <form onSubmit={enrol.submit((f) => api(`/training-programs/${sel.id}/enroll`, { method: 'POST', body: { employeeIds: [f.employeeId] } }).then(refresh), 'Enrolled')} className="grid gap-3">
          <Field label={tt("Person")}><EmployeeSelect required value={enrol.form.employeeId} onChange={(employeeId) => enrol.setForm({ employeeId })} status="active" /></Field>
          <ErrorText error={enrol.err} />
          <Actions busy={enrol.busy} onCancel={() => enrol.setForm(null)} label="Enrol" />
        </form>}
      </Modal>
    </>
  );
}

// =====================================================================================================
// FR-LTR-003: performance
// =====================================================================================================
type Cycle = { id: string; name: string; startsOn: string; endsOn: string; status: string; reviews?: Record<string, number> };
type Goal = { id: string; title: string; kpi: string | null; weight: number; selfScore: number | null; managerScore: number | null };
type Review = { id: string; cycle: Cycle; status: string; version: number; employee: { id: string; code: string; name: string }; selfComment: string | null; selfRating: number | null; managerComment: string | null; managerRating: number | null; finalRating: number | null; outcome: string | null; goals: Goal[] };
const STAGE: Record<string, string> = { self: 'Self-review', manager: 'Manager review', hr: 'HR sign-off', closed: 'Final' };

function Rating({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return <Select required value={value || ''} onChange={(e) => onChange(Number(e.target.value))}><option value="">—</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</Select>;
}

/** FR-LTR-003: goals and self-review for everyone, manager review for the team, cycles and sign-off for HR. */
export function Performance() {
  const qc = useQueryClient();
  const can = useCan();
  const { data: me } = useQuery({ queryKey: ['me-id'], queryFn: () => api<{ employee: { id: string } | null }>('/me') });
  const myId = me?.employee?.id;
  const hr = can('performance:approve', 'all');
  const cycles = useQuery({ queryKey: ['cycles'], queryFn: () => api<{ items: Cycle[] }>('/performance-cycles') });
  const [cycleId, setCycleId] = useState('');
  const cid = cycleId || cycles.data?.items.find((c) => c.status === 'open')?.id || cycles.data?.items[0]?.id || '';
  const [page, setPage] = useState(1);
  const reviews = useQuery({ queryKey: ['reviews', cid, page], queryFn: () => api<Paged<Review>>(`/performance-reviews${qs({ cycleId: cid, page })}`), enabled: !!cid });
  const [open, setOpen] = useState<Review | null>(null);
  const [goals, setGoals] = useState<{ title: string; kpi: string; weight: number }[]>([]);
  const [w, setW] = useState<{ comment: string; rating: number; scores: Record<string, number>; finalRating: number; outcome: string }>({ comment: '', rating: 0, scores: {}, finalRating: 0, outcome: 'none' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const cyc = useForm<{ name: string; startsOn: string; endsOn: string }>();
  const refresh = () => { qc.invalidateQueries({ queryKey: ['reviews'] }); qc.invalidateQueries({ queryKey: ['cycles'] }); };
  const show = (r: Review) => { setErr(null); setOpen(r); setGoals(r.goals.length ? r.goals.map((g) => ({ title: g.title, kpi: g.kpi ?? '', weight: g.weight })) : [{ title: '', kpi: '', weight: 100 }]); setW({ comment: '', rating: 0, scores: {}, finalRating: r.managerRating ?? 0, outcome: 'none' }); };
  const post = async (path: string, body: object, method = 'POST') => {
    setBusy(true); setErr(null);
    try { const r = await api<Review>(path, { method, body }); setOpen(r); show(r); refresh(); toast.ok('Saved'); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const cycleAct = async (c: Cycle, action: 'open' | 'close') => { try { await api(`/performance-cycles/${c.id}/${action}`, { method: 'POST', body: {} }); toast.ok('Saved'); refresh(); } catch (e) { toast.err(e); } };
  const cur = cycles.data?.items.find((c) => c.id === cid);
  const isMine = open?.employee.id === myId;
  const weightSum = goals.reduce((a, g) => a + (Number(g.weight) || 0), 0);
  return (
    <>
      <PageHeader title={tt("Performance")} actions={hr && <Button variant="primary" onClick={() => cyc.open({ name: '', startsOn: today(), endsOn: today() })}><Plus className="size-3.5" />{tt("New cycle")}</Button>} />
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Field label={tt("Cycle")}><Select value={cid} onChange={(e) => { setCycleId(e.target.value); setPage(1); }}>{cycles.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name} · {tt(titleCase(c.status))}</option>)}</Select></Field>
        {cur && hr && cur.status === 'draft' && <Button onClick={() => cycleAct(cur, 'open')}>{tt("Open cycle")}</Button>}
        {cur && hr && cur.status === 'open' && <Button variant="ghost" onClick={() => cycleAct(cur, 'close')}>{tt("Close cycle")}</Button>}
        {cur?.reviews && <div className="flex flex-wrap gap-1 pb-1">{Object.entries(cur.reviews).map(([k, n]) => <Badge key={k}>{tt(STAGE[k] ?? k)} {n}</Badge>)}</div>}
      </div>
      <Card pad={false}>
        {!cid ? <Empty text="No review cycles yet." /> : reviews.isLoading ? <Table head={['Person', 'Stage', 'Self', 'Manager', 'Final']}><SkeletonRows rows={4} cols={5} /></Table> : !reviews.data?.items.length ? <Empty text="No reviews in this cycle." /> : (<>
          <Table head={['Person', 'Stage', 'Self', 'Manager', 'Final', '']}>
            {reviews.data.items.map((r) => (
              <tr key={r.id}>
                <td className="font-semibold">{r.employee.name}<div className="text-xs font-normal text-muted">{r.employee.code}</div></td>
                <td><Badge tone={r.status === 'closed' ? 'green' : undefined}>{tt(STAGE[r.status])}</Badge></td>
                <td>{r.selfRating ?? '—'}</td><td>{r.managerRating ?? '—'}</td><td>{r.finalRating ?? '—'}{r.outcome && r.outcome !== 'none' && <div className="text-xs text-muted">{tt(titleCase(r.outcome))}</div>}</td>
                <td className="text-end"><Button size="sm" onClick={() => show(r)}>{tt("Open")}</Button></td>
              </tr>
            ))}
          </Table>
          <Pager page={reviews.data.page} pageSize={reviews.data.pageSize} total={reviews.data.total} onPage={setPage} />
        </>)}
      </Card>

      <Modal open={!!open} onClose={() => setOpen(null)} title={open ? `${open.employee.name} · ${open.cycle.name}` : ''} width="max-w-2xl">
        {open && <div className="grid gap-4">
          <p className="text-muted">{tt("Stage")}: <b>{tt(STAGE[open.status])}</b></p>
          {isMine && open.status === 'self' && open.cycle.status === 'open' ? (
            <section className="grid gap-2">
              <h3 className="font-semibold">{tt("Goals")} <span className={weightSum === 100 ? 'text-muted' : 'text-danger'}>({tt("weights")} {weightSum}/100)</span></h3>
              {goals.map((g, i) => (
                <div key={i} className="grid grid-cols-[1fr_1fr_5rem_auto] gap-2">
                  <Input required placeholder={tt("Goal")} maxLength={300} value={g.title} onChange={(e) => setGoals(goals.map((x, j) => j === i ? { ...x, title: e.target.value } : x))} />
                  <Input placeholder={tt("How it is measured")} maxLength={300} value={g.kpi} onChange={(e) => setGoals(goals.map((x, j) => j === i ? { ...x, kpi: e.target.value } : x))} />
                  <Input type="number" min={0} max={100} value={g.weight} onChange={(e) => setGoals(goals.map((x, j) => j === i ? { ...x, weight: Number(e.target.value) } : x))} />
                  <Button type="button" variant="ghost" onClick={() => setGoals(goals.filter((_, j) => j !== i))} disabled={goals.length === 1}>{tt("Remove")}</Button>
                </div>
              ))}
              <div className="flex gap-2"><Button type="button" variant="ghost" onClick={() => setGoals([...goals, { title: '', kpi: '', weight: 0 }])}><Plus className="size-3.5" />{tt("Goal")}</Button>
                <Button type="button" loading={busy} disabled={weightSum !== 100 || goals.some((g) => !g.title.trim())} onClick={() => post(`/performance-reviews/${open.id}/goals`, { goals: goals.map((g) => ({ title: g.title, kpi: g.kpi || undefined, weight: g.weight })), version: open.version }, 'PUT')}>{tt("Save goals")}</Button></div>
            </section>
          ) : open.goals.length > 0 && (
            <Table head={['Goal', 'Weight', 'Self', 'Manager']}>{open.goals.map((g) => <tr key={g.id}><td>{g.title}<div className="text-xs text-muted">{g.kpi}</div></td><td>{g.weight}%</td><td>{g.selfScore ?? '—'}</td><td>{g.managerScore ?? '—'}</td></tr>)}</Table>
          )}
          {open.selfComment && <div><h3 className="font-semibold">{tt("Self-review")} · {open.selfRating}/5</h3><p className="whitespace-pre-wrap text-muted">{open.selfComment}</p></div>}
          {open.managerComment && <div><h3 className="font-semibold">{tt("Manager review")} · {open.managerRating}/5</h3><p className="whitespace-pre-wrap text-muted">{open.managerComment}</p></div>}

          {((isMine && open.status === 'self' && open.goals.length > 0) || (!isMine && open.status === 'manager')) && (
            <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); post(`/performance-reviews/${open.id}/${isMine ? 'self' : 'manager'}`, { comment: w.comment, rating: w.rating, scores: w.scores, version: open.version }); }}>
              <h3 className="font-semibold">{isMine ? tt("Your self-review") : tt("Your review")}</h3>
              {open.goals.map((g) => <Field key={g.id} label={`${g.title} (1–5)`}><Rating value={w.scores[g.id] ?? 0} onChange={(n) => setW({ ...w, scores: { ...w.scores, [g.id]: n } })} /></Field>)}
              <Field label={tt("Overall (1–5)")}><Rating value={w.rating} onChange={(rating) => setW({ ...w, rating })} /></Field>
              <Field label={tt("Comment")}><Textarea required rows={3} maxLength={4000} value={w.comment} onChange={(e) => setW({ ...w, comment: e.target.value })} /></Field>
              <div className="flex justify-end"><Button variant="primary" loading={busy}>{tt("Send")}</Button></div>
            </form>
          )}
          {hr && !isMine && open.status === 'hr' && (
            <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); post(`/performance-reviews/${open.id}/finalise`, { finalRating: w.finalRating, outcome: w.outcome, version: open.version }); }}>
              <Field label={tt("Final rating")}><Rating value={w.finalRating} onChange={(finalRating) => setW({ ...w, finalRating })} /></Field>
              <Field label={tt("Outcome")}><Select value={w.outcome} onChange={(e) => setW({ ...w, outcome: e.target.value })}>{['none', 'increment', 'promotion', 'improvement_plan'].map((o) => <option key={o} value={o}>{tt(titleCase(o))}</option>)}</Select></Field>
              <p className="col-span-full text-xs text-muted">{tt("A promotion or pay rise is then made on the employee record or as a salary revision.")}</p>
              <div className="col-span-full flex justify-end"><Button variant="primary" loading={busy}>{tt("Finalise")}</Button></div>
            </form>
          )}
          <ErrorText error={err} />
        </div>}
      </Modal>
      <Modal open={!!cyc.form} onClose={() => cyc.setForm(null)} title={tt("New cycle")} width="max-w-md">
        {cyc.form && <form onSubmit={cyc.submit((f) => api('/performance-cycles', { method: 'POST', body: f }).then(refresh), 'Cycle created')} className="grid gap-3 sm:grid-cols-2">
          <Field label={tt("Name")} className="col-span-full"><Input required maxLength={100} placeholder="H1 2027" value={cyc.form.name} onChange={(e) => cyc.setForm({ ...cyc.form!, name: e.target.value })} /></Field>
          <Field label={tt("From")}><Input type="date" required value={cyc.form.startsOn} onChange={(e) => cyc.setForm({ ...cyc.form!, startsOn: e.target.value })} /></Field>
          <Field label={tt("Until")}><Input type="date" required min={cyc.form.startsOn} value={cyc.form.endsOn} onChange={(e) => cyc.setForm({ ...cyc.form!, endsOn: e.target.value })} /></Field>
          <div className="col-span-full"><ErrorText error={cyc.err} /></div>
          <Actions busy={cyc.busy} onCancel={() => cyc.setForm(null)} />
        </form>}
      </Modal>
    </>
  );
}

// =====================================================================================================
// FR-LTR-001: recruitment
// =====================================================================================================
type Opening = { version: number; id: string; title: string; openings: number; description: string | null; status: string; department: string | null; location: string | null; applications: number; createdAt: string };
type App = { id: string; stage: string; version: number; candidate: { name: string; email: string; phone: string | null; source: string | null };
  interviews: { id: string; scheduledAt: string; interviewer: string; result: string | null; feedback: string | null }[];
  offer: { id: string; annualCtc: number; currency: string; joiningDate: string; status: string } | null };
const STAGES = ['applied', 'screening', 'interview', 'offer', 'hired'];

/** FR-LTR-001: openings, candidates, interviews and offers (HR). */
export function Recruitment() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('open');
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<Opening | null>(null);
  const q = useQuery({ queryKey: ['openings', status, page], queryFn: () => api<Paged<Opening>>(`/job-openings${qs({ status, page })}`) });
  const [appPage, setAppPage] = useState(1);
  const apps = useQuery({ queryKey: ['apps', sel?.id, appPage], queryFn: () => api<Paged<App>>(`/job-openings/${sel!.id}/applications${qs({ page: appPage })}`), enabled: !!sel });
  const op = useForm<{ title: string; openings: string; description: string }>();
  const cand = useForm<{ name: string; email: string; phone: string; source: string }>();
  const iv = useForm<{ app: App; when: string; interviewerId: string }>();
  const off = useForm<{ app: App; ctc: string; currency: string; joiningDate: string }>();
  const refresh = () => { qc.invalidateQueries({ queryKey: ['openings'] }); qc.invalidateQueries({ queryKey: ['apps'] }); };
  const stage = async (a: App, s: string) => { try { await api(`/applications/${a.id}/stage`, { method: 'POST', body: { stage: s, version: a.version } }); toast.ok('Saved'); refresh(); } catch (e) { toast.err(e); } };
  const offerStatus = async (a: App, s: string) => { try { await api(`/offers/${a.offer!.id}/status`, { method: 'POST', body: { status: s } }); toast.ok('Saved'); refresh(); } catch (e) { toast.err(e); } };
  const setOpening = async (o: Opening, s: string) => { try { const saved = await api<Opening>(`/job-openings/${o.id}`, { method: 'PATCH', body: { version: o.version, status: s } }); toast.ok('Saved'); refresh(); setSel(saved); } catch (e) { toast.err(e); } };
  return (
    <>
      <PageHeader title={tt("Recruitment")} actions={<Button variant="primary" onClick={() => op.open({ title: '', openings: '1', description: '' })}><Plus className="size-3.5" />{tt("New opening")}</Button>} />
      <Tabs value={status} onChange={(s) => { setStatus(s); setPage(1); setSel(null); }} items={[['open', tt('Open')], ['on_hold', tt('On hold')], ['closed', tt('Closed')]]} />
      <div className="mt-3 grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card pad={false} title={tt("Openings")}>
          {q.isLoading ? <Table head={['Opening', 'Applicants']}><SkeletonRows rows={4} cols={2} /></Table> : !q.data?.items.length ? <Empty text="No openings." /> : (<>
            <Table head={['Opening', 'Applicants']}>
              {q.data.items.map((o) => (
                <tr key={o.id} className={sel?.id === o.id ? 'bg-brand-50' : 'cursor-pointer'} onClick={() => { setSel(o); setAppPage(1); }}>
                  <td className="font-semibold">{o.title}<div className="text-xs font-normal text-muted">{[o.department, o.location, `${o.openings} ${tt('to hire')}`].filter(Boolean).join(' · ')}</div></td>
                  <td>{o.applications}</td>
                </tr>
              ))}
            </Table>
            <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
          </>)}
        </Card>
        <Card pad={false} title={sel ? sel.title : tt("Pick an opening")}
          action={sel && <div className="flex gap-1">
            {sel.status === 'open' && <Button size="sm" onClick={() => cand.open({ name: '', email: '', phone: '', source: '' })}><Plus className="size-3.5" />{tt("Candidate")}</Button>}
            {sel.status === 'open' ? <Button size="sm" variant="ghost" onClick={() => setOpening(sel, 'on_hold')}>{tt("Hold")}</Button> : sel.status === 'on_hold' && <Button size="sm" variant="ghost" onClick={() => setOpening(sel, 'open')}>{tt("Reopen")}</Button>}
            {sel.status !== 'closed' && <Button size="sm" variant="ghost" onClick={() => setOpening(sel, 'closed')}>{tt("Close")}</Button>}
          </div>}>
          {!sel ? <Empty text="Pick an opening to see its candidates." /> : apps.isLoading ? <div className="p-4"><Skeleton className="h-24" /></div> : !apps.data?.items.length ? <Empty text="No candidates yet." /> : (
            <><ul className="divide-y divide-line">
              {apps.data.items.map((a) => (
                <li key={a.id} className="grid gap-2 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{a.candidate.name}</span><span className="text-xs text-muted">{[a.candidate.email, a.candidate.phone, a.candidate.source].filter(Boolean).join(' · ')}</span>
                    <span className="ms-auto"><Status value={a.stage} /></span>
                  </div>
                  <div className="flex flex-wrap gap-1 text-xs">{STAGES.map((s) => <span key={s} className={`rounded px-1.5 py-0.5 ${STAGES.indexOf(s) <= STAGES.indexOf(a.stage) ? 'bg-brand-100 text-brand-800' : 'bg-surface-2 text-muted'}`}>{tt(titleCase(s))}</span>)}</div>
                  {a.interviews.map((i) => <p key={i.id} className="text-xs text-muted">{tt("Interview")} {dt(i.scheduledAt)} · {i.interviewer}{i.result ? ` · ${tt(i.result)}: ${i.feedback}` : ` · ${tt('no feedback yet')}`}</p>)}
                  {a.offer && <p className="text-xs">{tt("Offer")}: {a.offer.currency} {a.offer.annualCtc.toLocaleString()} · {tt("joins")} {date(a.offer.joiningDate)} · <b>{tt(a.offer.status)}</b></p>}
                  <div className="flex flex-wrap gap-1">
                    {a.stage === 'applied' && <Button size="sm" onClick={() => stage(a, 'screening')}>{tt("Screen")}</Button>}
                    {['screening', 'interview'].includes(a.stage) && <Button size="sm" onClick={() => iv.open({ app: a, when: '', interviewerId: '' })}>{tt("Schedule interview")}</Button>}
                    {a.stage === 'interview' && a.interviews.some((i) => i.result === 'pass') && <Button size="sm" variant="primary" onClick={() => off.open({ app: a, ctc: '', currency: 'INR', joiningDate: '' })}>{tt("Make offer")}</Button>}
                    {a.offer?.status === 'made' && <><Button size="sm" variant="primary" onClick={() => offerStatus(a, 'accepted')}>{tt("Accepted")}</Button><Button size="sm" variant="ghost" onClick={() => offerStatus(a, 'declined')}>{tt("Declined")}</Button></>}
                    {['applied', 'screening', 'interview'].includes(a.stage) && <Button size="sm" variant="ghost" onClick={() => stage(a, 'rejected')}>{tt("Reject")}</Button>}
                  </div>
                </li>
              ))}
            </ul>
            <Pager page={apps.data.page} pageSize={apps.data.pageSize} total={apps.data.total} onPage={setAppPage} /></>
          )}
        </Card>
      </div>
      <Modal open={!!op.form} onClose={() => op.setForm(null)} title={tt("New opening")} width="max-w-lg">
        {op.form && <form onSubmit={op.submit((f) => api('/job-openings', { method: 'POST', body: { title: f.title, openings: Number(f.openings), description: f.description || undefined } }).then(refresh), 'Opening created')} className="grid gap-3 sm:grid-cols-2">
          <Field label={tt("Title")}><Input required maxLength={200} value={op.form.title} onChange={(e) => op.setForm({ ...op.form!, title: e.target.value })} /></Field>
          <Field label={tt("People to hire")}><Input type="number" min={1} max={500} required value={op.form.openings} onChange={(e) => op.setForm({ ...op.form!, openings: e.target.value })} /></Field>
          <Field label={tt("Description")} className="col-span-full"><Textarea rows={4} maxLength={5000} value={op.form.description} onChange={(e) => op.setForm({ ...op.form!, description: e.target.value })} /></Field>
          <div className="col-span-full"><ErrorText error={op.err} /></div>
          <Actions busy={op.busy} onCancel={() => op.setForm(null)} />
        </form>}
      </Modal>
      <Modal open={!!cand.form} onClose={() => cand.setForm(null)} title={tt("Add candidate")} width="max-w-lg">
        {cand.form && sel && <form onSubmit={cand.submit((f) => api(`/job-openings/${sel.id}/applications`, { method: 'POST', body: { name: f.name, email: f.email, phone: f.phone || undefined, source: f.source || undefined } }).then(refresh), 'Candidate added')} className="grid gap-3 sm:grid-cols-2">
          <Field label={tt("Name")} className="col-span-full"><Input required maxLength={200} value={cand.form.name} onChange={(e) => cand.setForm({ ...cand.form!, name: e.target.value })} /></Field>
          <Field label={tt("Email")}><Input type="email" required value={cand.form.email} onChange={(e) => cand.setForm({ ...cand.form!, email: e.target.value })} /></Field>
          <Field label={tt("Phone")}><Input maxLength={20} value={cand.form.phone} onChange={(e) => cand.setForm({ ...cand.form!, phone: e.target.value })} /></Field>
          <Field label={tt("Source")} className="col-span-full"><Input maxLength={40} placeholder={tt("Referral, job board…")} value={cand.form.source} onChange={(e) => cand.setForm({ ...cand.form!, source: e.target.value })} /></Field>
          <div className="col-span-full"><ErrorText error={cand.err} /></div>
          <Actions busy={cand.busy} onCancel={() => cand.setForm(null)} />
        </form>}
      </Modal>
      <Modal open={!!iv.form} onClose={() => iv.setForm(null)} title={tt("Schedule interview")} width="max-w-md">
        {iv.form && <form onSubmit={iv.submit((f) => api(`/applications/${f.app.id}/interviews`, { method: 'POST', body: { scheduledAt: new Date(f.when).toISOString(), interviewerId: f.interviewerId } }).then(refresh), 'Interview scheduled')} className="grid gap-3">
          <Field label={tt("When")}><Input type="datetime-local" required value={iv.form.when} onChange={(e) => iv.setForm({ ...iv.form!, when: e.target.value })} /></Field>
          <Field label={tt("Interviewer")}><EmployeeSelect required value={iv.form.interviewerId} onChange={(interviewerId) => iv.setForm((f) => f && { ...f, interviewerId })} status="active" /></Field>
          <ErrorText error={iv.err} />
          <Actions busy={iv.busy} onCancel={() => iv.setForm(null)} label="Schedule" />
        </form>}
      </Modal>
      <Modal open={!!off.form} onClose={() => off.setForm(null)} title={tt("Make offer")} width="max-w-md">
        {off.form && <form onSubmit={off.submit((f) => api(`/applications/${f.app.id}/offer`, { method: 'POST', body: { annualCtc: Number(f.ctc), currency: f.currency, joiningDate: f.joiningDate, version: f.app.version } }).then(refresh), 'Offer made')} className="grid gap-3 sm:grid-cols-2">
          <Field label={tt("Annual pay")}><Input type="number" min={1} required value={off.form.ctc} onChange={(e) => off.setForm({ ...off.form!, ctc: e.target.value })} /></Field>
          <Field label={tt("Currency")}><Select value={off.form.currency} onChange={(e) => off.setForm({ ...off.form!, currency: e.target.value })}>{['INR', 'AED', 'USD'].map((c) => <option key={c}>{c}</option>)}</Select></Field>
          <Field label={tt("Joining date")} className="col-span-full"><Input type="date" required min={today()} value={off.form.joiningDate} onChange={(e) => off.setForm({ ...off.form!, joiningDate: e.target.value })} /></Field>
          <div className="col-span-full"><ErrorText error={off.err} /></div>
          <Actions busy={off.busy} onCancel={() => off.setForm(null)} label="Make offer" />
        </form>}
      </Modal>
    </>
  );
}

/** FR-LTR-001: interviews I am on, with feedback once it has happened. Candidate contact details are not shown. */
export function MyInterviews() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['my-interviews'], queryFn: () => api<{ items: { id: string; scheduledAt: string; candidate: string; opening: string; result: string | null; feedback: string | null }[] }>('/me/interviews') });
  const fb = useForm<{ id: string; result: string; feedback: string }>();
  if (!q.data?.items.length) return null;
  return (
    <Card pad={false} title={tt("My interviews")} className="mt-4">
      <Table head={['When', 'Candidate', 'Opening', 'Result', '']}>
        {q.data.items.map((i) => (
          <tr key={i.id}>
            <td className="whitespace-nowrap">{dt(i.scheduledAt)}</td><td className="font-semibold">{i.candidate}</td><td>{i.opening}</td>
            <td>{i.result ? <><Badge tone={i.result === 'pass' ? 'green' : i.result === 'fail' ? 'red' : 'amber'}>{tt(i.result)}</Badge><div className="max-w-xs truncate text-xs text-muted">{i.feedback}</div></> : '—'}</td>
            <td className="text-end">{!i.result && new Date(i.scheduledAt) <= new Date() && <Button size="sm" onClick={() => fb.open({ id: i.id, result: 'pass', feedback: '' })}>{tt("Feedback")}</Button>}</td>
          </tr>
        ))}
      </Table>
      <Modal open={!!fb.form} onClose={() => fb.setForm(null)} title={tt("Interview feedback")} width="max-w-md">
        {fb.form && <form onSubmit={fb.submit((f) => api(`/interviews/${f.id}/feedback`, { method: 'POST', body: { result: f.result, feedback: f.feedback } }).then(() => qc.invalidateQueries({ queryKey: ['my-interviews'] })), 'Feedback sent')} className="grid gap-3">
          <Field label={tt("Result")}><Select value={fb.form.result} onChange={(e) => fb.setForm({ ...fb.form!, result: e.target.value })}>{['pass', 'hold', 'fail'].map((r) => <option key={r} value={r}>{tt(r)}</option>)}</Select></Field>
          <Field label={tt("Feedback")}><Textarea required rows={4} maxLength={4000} value={fb.form.feedback} onChange={(e) => fb.setForm({ ...fb.form!, feedback: e.target.value })} /></Field>
          <ErrorText error={fb.err} />
          <Actions busy={fb.busy} onCancel={() => fb.setForm(null)} label="Send" />
        </form>}
      </Modal>
    </Card>
  );
}
