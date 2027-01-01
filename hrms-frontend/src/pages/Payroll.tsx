import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Download, Plus } from 'lucide-react';
import { api, download, qs, ApiError, type Paged } from '../lib/api';
import { useCan } from '../lib/auth';
import { money, monthLabel } from '../lib/format';
import { cx, Button, Input, Select, Field, Card, Badge, Status, Skeleton, PageLoader, PageHeader, Stat, Table, Pager, Modal, ErrorText } from '../components/ui';
import { EmployeeSelect } from '../components/EmployeeSelect';
import { toast } from '../components/toast';
import { SlipView, type Slip } from './Payslips';
import { LopOverrideButton } from './HrExtras';
import { call } from '../lib/api-client';
import { tt } from '../lib/i18n';

/** Core totals plus pack-declared ones (India: epf, eps, esi, pt, tds; UAE: pension). */
type Totals = { employees: number; gross: number; deductions: number; net: number; employerCost: number; currency?: string; pack?: string; skipped: { employee: string; reason: string }[] } & Record<string, unknown>;
type Run = { id: string; currency: string; entity: { id: string; code: string; name: string; pack: string } | null; files?: { code: string; label: string }[]; period: string; kind: 'regular' | 'off_cycle'; reason: string | null; dueDate: string | null; employeeCount: number | null; status: string; totals: Totals | null; processedAt: string | null; finalisedAt: string | null; paidAt: string | null; paymentRef: string | null };

const STEPS = ['draft', 'review', 'finalised', 'paid'];

export default function PayrollRuns() {
  const can = useCan();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [off, setOff] = useState(false);
  const { data } = useQuery({ queryKey: ['runs', page], queryFn: () => api<{ items: Run[]; total: number; pageSize: number }>(`/payroll-runs${qs({ page })}`) });
  const [period, setPeriod] = useState(() => { const prev = new Date(); prev.setDate(1); prev.setMonth(prev.getMonth() - 1); return prev.toLocaleDateString('en-CA').slice(0, 7); });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const ents = useQuery({ queryKey: ['legal-entities'], enabled: open, queryFn: () => call('/legal-entities', 'get') });
  const [entity, setEntity] = useState('');

  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await call('/payroll-runs', 'post', { body: { period, ...(entity ? { legalEntityId: entity } : {}) }, idempotent: true }); qc.invalidateQueries({ queryKey: ['runs'] }); setOpen(false); toast.ok('Run created'); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader title={tt("Payroll runs")} actions={can('payroll_runs:create', 'all') && <>
        <Button onClick={() => setOff(true)}>{tt("Final settlement")}</Button>
        <Button variant="primary" onClick={() => setOpen(true)}><Plus className="size-4" />{tt("New run")}</Button>
      </>} />
      <Card pad={false}>
        <Table stackOnMobile head={['Month', 'Entity', 'Status', 'Employees', 'Gross', 'Net pay', 'Employer cost', '']} emptyText="No payroll runs yet." empty={data?.items.length === 0}>
          {data?.items.map((r) => (
            <tr key={r.id}>
              <td>
                <Link to={`/payroll/${r.id}`} className="font-semibold hover:text-brand-700">{monthLabel(r.period)}</Link>
                {r.kind === 'off_cycle' && <div className="text-xs text-muted">{tt("Off-cycle ·")} {r.reason === 'final_settlement' ? tt("Final settlement") : tt("Correction")}{r.dueDate && ` · due ${r.dueDate}`}</div>}
              </td>
              <td data-label={tt("Entity")}>{r.entity?.code ?? '—'}</td>
              <td className="record-status"><Status value={r.status} /></td>
              <td data-label={tt("Employees")} className="num">{r.totals?.employees ?? '—'}</td>
              <td data-label={tt("Gross")} className="num">{money(r.totals?.gross, r.currency)}</td>
              <td data-label={tt("Net pay")} className="num font-semibold">{money(r.totals?.net, r.currency)}</td>
              <td data-label={tt("Employer cost")} className="num text-muted">{money(r.totals?.employerCost, r.currency)}</td>
              <td className="text-end"><Link to={`/payroll/${r.id}`} className="text-label font-semibold text-brand-700">{tt("Open")}</Link></td>
            </tr>
          ))}
        </Table>
        {data && <Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title={tt("New payroll run")}>
        <form onSubmit={create} className="space-y-3">
          <Field label={tt("Month")}><Input type="month" required value={period} onChange={(e) => setPeriod(e.target.value)} /></Field>
          <Field label={tt("Legal entity")}><Select value={entity} onChange={(e) => setEntity(e.target.value)}>{ents.data?.items.filter((x) => x.isActive).map((x, i) => <option key={x.id} value={i === 0 ? '' : x.id}>{x.code} · {x.name}</option>)}</Select></Field>
          <ErrorText error={err} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>{tt("Cancel")}</Button><Button variant="primary" loading={busy}>{tt("Create")}</Button></div>
        </form>
      </Modal>
      <OffCycleModal open={off} onClose={() => setOff(false)} />
      {can('payroll_runs:read', 'all') && <Adjustments />}
    </>
  );
}

type Adj = { id: string; period: string; kind: 'earning' | 'deduction'; code: string; label: string; amount: number; isTaxable: boolean; reason: string;
  source: 'claim' | 'manual'; run: { id: string; status: string } | null; employee: { id: string; code: string; name: string } };
const blankAdj = { employeeId: '', kind: 'earning' as const, code: '', label: '', amount: '', isTaxable: true, reason: '' };

/** FR-PAY-006 / N-05: one-off earnings and deductions for a month (bonus, arrears, recovery). Locked months cannot change. */
function Adjustments() {
  const can = useCan();
  const qc = useQueryClient();
  const [period, setPeriod] = useState(() => { const next = new Date(); next.setDate(1); return next.toLocaleDateString('en-CA').slice(0, 7); });
  const [page, setPage] = useState(1);
  const { data, isLoading } = useQuery({ queryKey: ['adjustments', period, page], queryFn: () => api<Paged<Adj>>(`/payroll/adjustments${qs({ period, page })}`) });
  const [form, setForm] = useState<typeof blankAdj | null>(null);
  const [kindSel, setKindSel] = useState<'earning' | 'deduction'>('earning');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['adjustments'] });
  const locked = (a: Adj) => a.source === 'claim' || (!!a.run && ['finalised', 'paid'].includes(a.run.status));
  const add = async (e: React.FormEvent) => {
    e.preventDefault(); if (!form) return; setBusy(true); setErr(null);
    try {
      await call('/payroll/adjustments', 'post', { body: { ...form, kind: kindSel, period, amount: Number(form.amount), code: form.code.toUpperCase() }, idempotent: true });
      toast.ok('Adjustment added'); refresh(); setForm(null);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const remove = async (a: Adj) => {
    try { await call('/payroll/adjustments/{id}', 'delete', { path: { id: a.id } }); toast.ok('Removed'); refresh(); } catch (e) { toast.err(e); }
  };
  return (
    <Card pad={false} className="mt-4" title={tt("Adjustments")}
      action={<div className="flex items-center gap-2">
        <Input type="month" aria-label={tt("Month")} value={period} onChange={(e) => { setPeriod(e.target.value); setPage(1); }} className="h-8 w-40" />
        {can('payroll_runs:create', 'all') && <Button size="sm" variant="primary" onClick={() => { setForm({ ...blankAdj }); setKindSel('earning'); }}><Plus className="size-3.5" />{tt("Add")}</Button>}
      </div>}>
      <Table stackOnMobile head={['Employee', 'Item', 'Type', 'Amount', 'Source', '']} emptyText={isLoading ? '' : 'No adjustments for this month.'} empty={data?.items.length === 0}>
        {data?.items.map((a) => (
          <tr key={a.id}>
            <td><span className="font-semibold">{a.employee.name}</span><div className="text-xs text-muted">{a.employee.code}</div></td>
            <td data-label={tt("Item")}><span className="font-mono text-xs">{a.code}</span> {a.label}<div className="max-w-md truncate text-xs text-muted" title={a.reason}>{a.reason}</div></td>
            <td data-label={tt("Type")}>{a.kind === 'earning' ? tt("Earning") : tt("Deduction")}{!a.isTaxable && <span className="text-xs text-muted"> {tt("· not taxable")}</span>}</td>
            <td data-label={tt("Amount")} className={`num font-semibold ${a.kind === 'deduction' ? 'text-danger' : ''}`}>{a.kind === 'deduction' ? '−' : ''}{money(a.amount)}</td>
            <td data-label={tt("Source")}>{a.source === 'claim' ? tt("Claim payout") : tt("Manual")}{a.run && <div className="text-xs text-muted">run {a.run.status}</div>}</td>
            <td className="text-end">{can('payroll_runs:delete', 'all') && !locked(a) && <Button size="sm" variant="ghost" onClick={() => remove(a)}>{tt("Remove")}</Button>}</td>
          </tr>
        ))}
      </Table>
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      <Modal open={!!form} onClose={() => setForm(null)} title={`${tt("New adjustment")} · ${monthLabel(period)}`} width="max-w-lg">
        {form && <form onSubmit={add} className="grid gap-3 sm:grid-cols-2">
          <Field label={tt("Employee")} className="col-span-full"><EmployeeSelect required value={form.employeeId} onChange={(employeeId) => setForm((f) => f && { ...f, employeeId })} /></Field>
          <Field label={tt("Type")}><Select value={kindSel} onChange={(e) => setKindSel(e.target.value as 'earning' | 'deduction')}><option value="earning">{tt("Earning")}</option><option value="deduction">Deduction (recovery)</option></Select></Field>
          <Field label={tt("Amount")}><Input required type="number" min="0.01" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className="num" /></Field>
          <Field label={tt("Code")} hint={tt("e.g. BONUS, ARREARS")}><Input required maxLength={20} pattern="[A-Za-z0-9_]+" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} className="font-mono" /></Field>
          <Field label={tt("Label on payslip")}><Input required maxLength={120} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} /></Field>
          <Field label={tt("Reason")} className="col-span-full"><Input required minLength={3} maxLength={500} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
          <label className="col-span-full flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-600" checked={form.isTaxable} onChange={(e) => setForm({ ...form, isTaxable: e.target.checked })} />{tt("Taxable")}</label>
          <div className="col-span-full"><ErrorText error={err} /></div>
          <div className="col-span-full flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setForm(null)}>{tt("Cancel")}</Button><Button variant="primary" loading={busy}>{tt("Add")}</Button></div>
        </form>}
      </Modal>
    </Card>
  );
}

// JD-3 / FR-PEN-004: the same conflict can occur when creating or approving a run.
const duplicateSettlement = (e: unknown) => e instanceof ApiError && e.code === 'DUPLICATE_SETTLEMENT';
const settlementWarning = () => tt("Another payroll run already covers this settlement. Check the existing run before continuing.");

/** CR-06: off-cycle final settlement for people who have left; due date comes from the settlement setting. */
function OffCycleModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['leavers'], enabled: open, queryFn: () => api<{ items: { id: string; employeeCode: string; firstName: string; lastName: string | null; lastWorkingDate: string | null }[] }>(`/employees${qs({ pageSize: 100, status: 'on_notice' })}`) });
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const duplicate = duplicateSettlement(err);
  const close = () => { setIds([]); setErr(null); onClose(); };
  const create = async () => {
    setBusy(true); setErr(null);
    try { await call('/payroll-runs/off-cycle', 'post', { body: { employeeIds: ids, reason: 'final_settlement' }, idempotent: true }); qc.invalidateQueries({ queryKey: ['runs'] }); setIds([]); onClose(); toast.ok('Settlement run created'); }
    catch (e) {
      setErr(e);
      if (duplicateSettlement(e)) qc.invalidateQueries({ queryKey: ['runs'] });
    } finally { setBusy(false); }
  };
  const people = (data?.items ?? []).filter((e) => e.lastWorkingDate);
  return (
    <Modal open={open} onClose={close} title={tt("Final settlement")}>
      <div className="space-y-2">
        {people.length === 0 && <p className="text-muted">{tt("No one with a last working day.")}</p>}
        {people.map((e) => (
          <label key={e.id} className="flex items-center gap-2">
            <input type="checkbox" className="size-4 accent-brand-600" disabled={busy} checked={ids.includes(e.id)} onChange={(x) => {
              setErr(null);
              setIds(x.target.checked ? [...ids, e.id] : ids.filter((i) => i !== e.id));
            }} />
            <span className="font-semibold">{e.firstName} {e.lastName}</span><span className="text-xs text-muted">{e.employeeCode} · last day {e.lastWorkingDate}</span>
          </label>
        ))}
        <ErrorText error={duplicate ? new Error(settlementWarning()) : err} />
        <div className="flex justify-end gap-2 pt-2"><Button variant="ghost" onClick={close}>{tt("Cancel")}</Button><Button variant="primary" disabled={!ids.length || duplicate} loading={busy} onClick={create}>{tt("Create")}</Button></div>
      </div>
    </Modal>
  );
}

const CORE_TOTALS = new Set(['employees', 'gross', 'deductions', 'net', 'employerCost']);
const TOTAL_LABELS: Record<string, string> = { epf: 'EPF', eps: 'EPS', esi: 'ESI', pt: 'Prof. tax', tds: 'TDS', pension: 'Pension' };
const FILES = [
  ['register', tt("Register")], ['bank', tt("Bank (NEFT)")], ['pf-ecr', 'PF ECR'], ['esi', 'ESI'], ['pt', 'PT'], ['tds', 'TDS (24Q / 138)'],
] as const;

export function PayrollRun() {
  const { id } = useParams();
  const can = useCan();
  const qc = useQueryClient();
  const run = useQuery({ queryKey: ['run', id], queryFn: () => api<Run>(`/payroll-runs/${id}`) });
  const [page, setPage] = useState(1);
  const slips = useQuery({ queryKey: ['run-slips', id, page], enabled: !!run.data && run.data.status !== 'draft', queryFn: () => call('/payslips', 'get', { query: { runId: id, page, pageSize: 50 } }) });
  const [busy, setBusy] = useState<string | null>(null);
  const [view, setView] = useState<string | null>(null);
  const [paid, setPaid] = useState(false);
  const [ref, setRef] = useState('');
  const [self, setSelf] = useState(false);
  const [reopen, setReopen] = useState<{ id: string; processedAt: string; reason: string } | null>(null);
  const [staleReview, setStaleReview] = useState<Pick<Run, 'id' | 'processedAt'> | null>(null);
  const [why, setWhy] = useState('');
  const slip = useQuery({ queryKey: ['payslip', view], enabled: !!view, queryFn: () => api<Slip>(`/payslips/${view}`) });

  if (!run.data) return <PageLoader />;
  const r = run.data;
  const needsProcessing = r.status === 'review' && staleReview?.id === r.id && staleReview.processedAt === r.processedAt;
  const t = r.totals;
  // JD-5 / FR-ATT-010: submit the review the officer saw when opening the dialog.
  const unlock = async () => {
    if (!reopen || reopen.id !== r.id || busy) return;
    setBusy('unlock');
    try {
      const result = await call('/payroll-runs/{id}/unlock-attendance', 'post', {
        path: { id: reopen.id }, body: { processedAt: reopen.processedAt, reason: reopen.reason.trim() },
      });
      setReopen(null); setStaleReview(null); setPage(1); setView(null);
      toast.ok(result.unlocked ? tt('Attendance unlocked. Run returned to draft.') : tt('Run returned to draft. No attendance locks were released.'));
      for (const key of ['run', 'runs', 'run-slips', 'adjustments', 'attendance']) qc.invalidateQueries({ queryKey: [key] });
    } catch (e) {
      if (e instanceof ApiError && ['STALE_VERSION', 'LOCKED'].includes(e.code)) {
        setReopen(null);
        qc.invalidateQueries({ queryKey: ['run', id] });
      }
      toast.err(e);
    } finally { setBusy(null); }
  };
  const act = async (what: 'process' | 'finalise' | 'mark-paid', body?: unknown) => {
    setBusy(what);
    try {
      await api(`/payroll-runs/${id}/${what}`, { method: 'POST', body: body ?? {} });
      toast.ok({ process: 'Processed', finalise: 'Finalised', 'mark-paid': 'Marked paid' }[what]);
      qc.invalidateQueries({ queryKey: ['run', id] }); qc.invalidateQueries({ queryKey: ['run-slips', id] }); qc.invalidateQueries({ queryKey: ['runs'] });
      setPaid(false); setSelf(false);
      setStaleReview(null);
    } catch (e) {
      // D27: when the policy allows self-finalising, the API asks for a reason.
      if (e instanceof ApiError && e.code === 'REASON_REQUIRED') setSelf(true);
      else if (duplicateSettlement(e)) {
        setSelf(false);
        toast.err(settlementWarning());
        qc.invalidateQueries({ queryKey: ['runs'] });
      } else if (e instanceof ApiError && e.code === 'PAYROLL_INPUTS_CHANGED') {
        // JD-1 / FR-PAY-007: keep the recovery action visible until the run is processed again.
        setSelf(false);
        setWhy('');
        setStaleReview({ id: r.id, processedAt: r.processedAt });
        qc.invalidateQueries({ queryKey: ['run', id] });
      } else toast.err(e);
    } finally { setBusy(null); }
  };
  const file = async (f: string) => { try { await download(`/payroll-runs/${id}/files/${f}`, `${f}-${r.period}.csv`); } catch (e) { toast.err(e); } };
  const locked = ['finalised', 'paid'].includes(r.status);
  const cur = r.currency;
  const inr = (n: number | null | undefined | unknown) => money(n as number, cur);
  const isIndia = !r.entity || r.entity.pack === 'IN';
  const packFile = async (f: { code: string; label: string }) => { try { await download(`/payroll-runs/${id}/pack-files/${f.code}`, `${f.code}-${r.period}.txt`); } catch (e) { toast.err(e); } };
  const step = STEPS.indexOf(r.status === 'processing' ? 'draft' : r.status);

  return (
    <>
      <Link to="/payroll" className="mb-3 inline-flex items-center gap-1 text-label font-semibold text-muted hover:text-ink"><ArrowLeft className="size-3.5" />{tt("Payroll runs")}</Link>
      <PageHeader title={monthLabel(r.period)} actions={<>
        {can('payroll_runs:update', 'all') && r.kind === 'regular' && r.status === 'review' && r.processedAt && <Button variant="secondary" disabled={!!busy} onClick={() => setReopen({ id: r.id, processedAt: r.processedAt!, reason: '' })}>{tt("Unlock attendance")}</Button>}
        {['draft', 'review'].includes(r.status) && can('payroll_runs:update', 'all') && <Button loading={busy === 'process'} onClick={() => act('process')} variant={r.status === 'draft' ? 'primary' : 'secondary'}>{r.status === 'draft' ? tt("Process") : tt("Re-process")}</Button>}
        {r.status === 'review' && can('payroll_runs:finalise', 'all') && <Button variant="primary" disabled={needsProcessing || busy === 'process'} loading={busy === 'finalise'} onClick={() => act('finalise')}>{tt("Finalise")}</Button>}
        {r.status === 'finalised' && can('payroll_runs:mark_paid', 'all') && <Button variant="primary" onClick={() => setPaid(true)}>{tt("Mark paid")}</Button>}
      </>} />

      <ol className="mb-5 flex flex-wrap items-center gap-2 text-label">
        {STEPS.map((s, i) => (
          <li key={s} className="flex items-center gap-2">
            <span className={cx('flex size-5 items-center justify-center rounded-full text-[0.6875rem] font-bold', i <= step ? 'bg-brand text-white' : 'bg-white text-muted ring-1 ring-line')}>{i + 1}</span>
            <span className={cx('font-semibold', i <= step ? 'text-ink' : 'text-muted')}>{tt(s[0].toUpperCase() + s.slice(1))}</span>
            {i < STEPS.length - 1 && <span className={cx('h-px w-8', i < step ? 'bg-brand' : 'bg-line')} />}
          </li>
        ))}
        {r.paymentRef && <span className="ms-2 text-muted">{tt("Ref")} {r.paymentRef}</span>}
      </ol>
      {r.kind === 'off_cycle' && <p className="mb-4 text-label text-muted">{tt("Off-cycle")} {r.reason === 'final_settlement' ? 'final settlement' : 'correction'} for {r.employeeCount} {r.employeeCount === 1 ? 'person' : 'people'}{r.dueDate && <> {tt("· pay by")} <b>{r.dueDate}</b></>}</p>}
      {needsProcessing ? (
        <p role="alert" className="mb-4 rounded-md bg-amber-50 px-3 py-2 text-label font-semibold text-amber-800">
          {tt("Payroll inputs changed. Re-process the run and review the totals before finalising.")}
        </p>
      ) : r.status === 'review' && <p className="mb-4 rounded-md bg-amber-50 px-3 py-2 text-label text-amber-800">{tt("A second person finalises unless the payroll policy allows otherwise. Once finalised, payslips can't change.")}</p>}
      <Modal open={self} onClose={() => setSelf(false)} title={tt("Finalise your own run")}>
        <div className="space-y-3">
          <Field label={tt("Reason")} hint={tt("Recorded in the audit log")}><Input value={why} onChange={(e) => setWhy(e.target.value)} minLength={10} /></Field>
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setSelf(false)}>{tt("Cancel")}</Button><Button variant="primary" disabled={why.trim().length < 10} loading={busy === 'finalise'} onClick={() => act('finalise', { selfReason: why })}>{tt("Finalise")}</Button></div>
        </div>
      </Modal>

      {t && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Stat label={tt("Net payout")} value={inr(t.net)} accent sub={`${t.employees} employees`} />
            <Stat label={tt("Gross")} value={inr(t.gross)} />
            <Stat label={tt("Deductions")} value={inr(t.deductions)} />
            <Stat label={tt("Employer cost")} value={inr(t.employerCost)} />
          </div>
          <div className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-card)] border border-line bg-line sm:grid-cols-5 empty:hidden">
            {Object.entries(t).filter(([k, v]) => !CORE_TOTALS.has(k) && typeof v === 'number').map(([k, v]) => [TOTAL_LABELS[k] ?? k, v]).map(([k, v]) => (
              <div key={k as string} className="bg-white px-4 py-2.5"><div className="text-xs text-muted">{String(k)}</div><div className="num font-semibold">{inr(v as number)}</div></div>
            ))}
          </div>
          {t.skipped?.length > 0 && <p className="mb-4 rounded-md bg-red-50 px-3 py-2 text-label text-red-700">Skipped: {t.skipped.map((s) => `${s.employee} (${s.reason})`).join(', ')}</p>}
        </>
      )}

      {can('payroll_runs:export', 'all') && r.status !== 'draft' && (
        <div className="mb-4 flex flex-wrap gap-2">
          {/* The register is core; statutory files come from the entity's pack. The fixed India list is only a fallback for a pack that lists none. */}
          {FILES.filter(([f]) => f === 'register' || (isIndia && !r.files?.length)).map(([f, label]) => (
            <Button key={f} size="sm" disabled={f !== 'register' && !locked} onClick={() => file(f)} title={f !== 'register' && !locked ? tt("Available after finalise") : undefined}>
              <Download className="size-3.5" />{label}
            </Button>
          ))}
          {r.files?.map((f) => (
            <Button key={f.code} size="sm" disabled={!locked} onClick={() => packFile(f)} title={!locked ? tt("Available after finalise") : undefined}><Download className="size-3.5" />{f.label}</Button>
          ))}
        </div>
      )}

      {r.status !== 'draft' && (
        <Card pad={false} title={tt("Payslips")}>
          <Table stackOnMobile head={['Employee', 'Paid days', 'LOP', 'Gross', 'Deductions', 'Net', '']} emptyText="No payslips for this run." empty={slips.data?.items.length === 0}>
            {slips.data?.items.map((s) => (
              <tr key={s.id}>
                <td><div className="font-semibold">{s.employee?.name}</div><div className="text-xs text-muted">{s.employee?.code}</div></td>
                <td data-label={tt("Paid days")} className="num">{s.days.forSalary}</td>
                <td data-label={tt("LOP")} className="num">{s.days.lop ? <Badge tone="amber">{s.days.lop}</Badge> : '0'}</td>
                <td data-label={tt("Gross")} className="num">{inr(s.gross)}</td>
                <td data-label={tt("Deductions")} className="num">{inr(s.deductions)}</td>
                <td data-label={tt("Net pay")} className="num font-semibold">{inr(s.net)}</td>
                <td className="record-status text-end whitespace-nowrap">{['draft', 'review'].includes(r.status) && can('payroll_runs:update', 'all') && <LopOverrideButton runId={id!} employeeId={s.employeeId} name={s.employee?.name ?? ''} current={s.days.lop} />}<Button size="sm" variant="ghost" onClick={() => setView(s.id)}>{tt("View")}</Button></td>
              </tr>
            ))}
          </Table>
          {slips.data && <Pager page={page} pageSize={slips.data.pageSize} total={slips.data.total} onPage={setPage} />}
        </Card>
      )}

      <Modal open={!!view} onClose={() => setView(null)} title={tt("Payslip")} width="max-w-2xl">
        {slip.data ? <SlipView s={slip.data} /> : <div className="space-y-3 py-2"><Skeleton className="h-5 w-40" /><Skeleton /><Skeleton /><Skeleton className="w-2/3" /></div>}
      </Modal>
      <Modal open={reopen?.id === r.id} onClose={() => setReopen(null)} title={tt('Unlock attendance')}>
        {reopen && <form className="space-y-3" onSubmit={e => { e.preventDefault(); void unlock(); }}>
          <p className="text-label text-muted">{tt('This returns payroll to draft and removes the current payslips. Only days locked by this run will reopen. Process payroll again after corrections.')}</p>
          <Field label={tt('Reason (at least 10 characters)')}>
            <Input required minLength={10} maxLength={300} value={reopen.reason} onChange={e => setReopen({ ...reopen, reason: e.target.value })} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setReopen(null)}>{tt('Cancel')}</Button>
            <Button variant="primary" disabled={reopen.reason.trim().length < 10} loading={busy === 'unlock'}>{tt('Unlock attendance')}</Button>
          </div>
        </form>}
      </Modal>
      <Modal open={paid} onClose={() => setPaid(false)} title={tt("Mark as paid")}>
        <form onSubmit={(e) => { e.preventDefault(); act('mark-paid', { paymentRef: ref }); }} className="space-y-3">
          <Field label={tt("Bank / UTR reference")}><Input required value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setPaid(false)}>{tt("Cancel")}</Button><Button variant="primary" loading={busy === 'mark-paid'}>{tt("Confirm")}</Button></div>
        </form>
      </Modal>
    </>
  );
}
