import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Download, Plus } from 'lucide-react';
import { api, download, qs, ApiError } from '../lib/api';
import { useCan } from '../lib/auth';
import { money, monthLabel } from '../lib/format';
import { cx, Button, Input, Select, Field, Card, Badge, Status, Skeleton, PageLoader, PageHeader, Stat, Table, Pager, Modal, ErrorText } from '../components/ui';
import { toast } from '../components/toast';
import { SlipView, type Slip } from './Payslips';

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
  const prev = new Date(); prev.setDate(1); prev.setMonth(prev.getMonth() - 1);
  const [period, setPeriod] = useState(prev.toLocaleDateString('en-CA').slice(0, 7));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const ents = useQuery({ queryKey: ['legal-entities'], enabled: open, queryFn: () => api<{ items: { id: string; code: string; name: string; isActive: boolean }[] }>('/legal-entities') });
  const [entity, setEntity] = useState('');

  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api('/payroll-runs', { method: 'POST', idempotent: true, body: { period, ...(entity ? { legalEntityId: entity } : {}) } }); qc.invalidateQueries({ queryKey: ['runs'] }); setOpen(false); toast.ok('Run created'); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader title="Payroll runs" actions={can('payroll_runs:create', 'all') && <>
        <Button onClick={() => setOff(true)}>Final settlement</Button>
        <Button variant="primary" onClick={() => setOpen(true)}><Plus className="size-4" />New run</Button>
      </>} />
      <Card pad={false}>
        <Table stackOnMobile head={['Month', 'Entity', 'Status', 'Employees', 'Gross', 'Net pay', 'Employer cost', '']} emptyText="No payroll runs yet." empty={data?.items.length === 0}>
          {data?.items.map((r) => (
            <tr key={r.id}>
              <td>
                <Link to={`/payroll/${r.id}`} className="font-semibold hover:text-brand-700">{monthLabel(r.period)}</Link>
                {r.kind === 'off_cycle' && <div className="text-xs text-muted">Off-cycle · {r.reason === 'final_settlement' ? 'Final settlement' : 'Correction'}{r.dueDate && ` · due ${r.dueDate}`}</div>}
              </td>
              <td data-label="Entity">{r.entity?.code ?? '—'}</td>
              <td className="record-status"><Status value={r.status} /></td>
              <td data-label="Employees" className="num">{r.totals?.employees ?? '—'}</td>
              <td data-label="Gross" className="num">{money(r.totals?.gross, r.currency)}</td>
              <td data-label="Net pay" className="num font-semibold">{money(r.totals?.net, r.currency)}</td>
              <td data-label="Employer cost" className="num text-muted">{money(r.totals?.employerCost, r.currency)}</td>
              <td className="text-right"><Link to={`/payroll/${r.id}`} className="text-label font-semibold text-brand-700">Open</Link></td>
            </tr>
          ))}
        </Table>
        {data && <Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title="New payroll run">
        <form onSubmit={create} className="space-y-3">
          <Field label="Month"><Input type="month" required value={period} onChange={(e) => setPeriod(e.target.value)} /></Field>
          <Field label="Legal entity"><Select value={entity} onChange={(e) => setEntity(e.target.value)}>{ents.data?.items.filter((x) => x.isActive).map((x, i) => <option key={x.id} value={i === 0 ? '' : x.id}>{x.code} · {x.name}</option>)}</Select></Field>
          <ErrorText error={err} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" loading={busy}>Create</Button></div>
        </form>
      </Modal>
      <OffCycleModal open={off} onClose={() => setOff(false)} />
    </>
  );
}

/** CR-06: off-cycle final settlement for people who have left; due date comes from the settlement setting. */
function OffCycleModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['leavers'], enabled: open, queryFn: () => api<{ items: { id: string; employeeCode: string; firstName: string; lastName: string | null; lastWorkingDate: string | null }[] }>(`/employees${qs({ pageSize: 100, status: 'on_notice' })}`) });
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const create = async () => {
    setBusy(true); setErr(null);
    try { await api('/payroll-runs/off-cycle', { method: 'POST', idempotent: true, body: { employeeIds: ids, reason: 'final_settlement' } }); qc.invalidateQueries({ queryKey: ['runs'] }); setIds([]); onClose(); toast.ok('Settlement run created'); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const people = (data?.items ?? []).filter((e) => e.lastWorkingDate);
  return (
    <Modal open={open} onClose={onClose} title="Final settlement">
      <div className="space-y-2">
        {people.length === 0 && <p className="text-muted">No one with a last working day.</p>}
        {people.map((e) => (
          <label key={e.id} className="flex items-center gap-2">
            <input type="checkbox" className="size-4 accent-brand-600" checked={ids.includes(e.id)} onChange={(x) => setIds(x.target.checked ? [...ids, e.id] : ids.filter((i) => i !== e.id))} />
            <span className="font-semibold">{e.firstName} {e.lastName}</span><span className="text-xs text-muted">{e.employeeCode} · last day {e.lastWorkingDate}</span>
          </label>
        ))}
        <ErrorText error={err} />
        <div className="flex justify-end gap-2 pt-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ids.length} loading={busy} onClick={create}>Create</Button></div>
      </div>
    </Modal>
  );
}

const CORE_TOTALS = new Set(['employees', 'gross', 'deductions', 'net', 'employerCost']);
const TOTAL_LABELS: Record<string, string> = { epf: 'EPF', eps: 'EPS', esi: 'ESI', pt: 'Prof. tax', tds: 'TDS', pension: 'Pension' };
const FILES = [
  ['register', 'Register'], ['bank', 'Bank (NEFT)'], ['pf-ecr', 'PF ECR'], ['esi', 'ESI'], ['pt', 'PT'], ['tds', 'TDS (24Q / 138)'],
] as const;

export function PayrollRun() {
  const { id } = useParams();
  const can = useCan();
  const qc = useQueryClient();
  const run = useQuery({ queryKey: ['run', id], queryFn: () => api<Run>(`/payroll-runs/${id}`) });
  const [page, setPage] = useState(1);
  const slips = useQuery({ queryKey: ['run-slips', id, page], enabled: !!run.data && run.data.status !== 'draft', queryFn: () => api<{ items: Slip[]; total: number; pageSize: number }>(`/payslips${qs({ runId: id, page, pageSize: 50 })}`) });
  const [busy, setBusy] = useState<string | null>(null);
  const [view, setView] = useState<string | null>(null);
  const [paid, setPaid] = useState(false);
  const [ref, setRef] = useState('');
  const [self, setSelf] = useState(false);
  const [why, setWhy] = useState('');
  const slip = useQuery({ queryKey: ['payslip', view], enabled: !!view, queryFn: () => api<Slip>(`/payslips/${view}`) });

  if (!run.data) return <PageLoader />;
  const r = run.data;
  const t = r.totals;
  const act = async (what: 'process' | 'finalise' | 'mark-paid', body?: unknown) => {
    setBusy(what);
    try {
      await api(`/payroll-runs/${id}/${what}`, { method: 'POST', body: body ?? {} });
      toast.ok({ process: 'Processed', finalise: 'Finalised', 'mark-paid': 'Marked paid' }[what]);
      qc.invalidateQueries({ queryKey: ['run', id] }); qc.invalidateQueries({ queryKey: ['run-slips', id] }); qc.invalidateQueries({ queryKey: ['runs'] });
      setPaid(false); setSelf(false);
    } catch (e) {
      // D27: when the policy allows self-finalising, the API asks for a reason.
      if (e instanceof ApiError && e.code === 'REASON_REQUIRED') setSelf(true); else toast.err(e);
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
      <Link to="/payroll" className="mb-3 inline-flex items-center gap-1 text-label font-semibold text-muted hover:text-ink"><ArrowLeft className="size-3.5" />Payroll runs</Link>
      <PageHeader title={monthLabel(r.period)} actions={can('payroll_runs:update', 'all') && <>
        {['draft', 'review'].includes(r.status) && <Button loading={busy === 'process'} onClick={() => act('process')} variant={r.status === 'draft' ? 'primary' : 'secondary'}>{r.status === 'draft' ? 'Process' : 'Re-process'}</Button>}
        {r.status === 'review' && <Button variant="primary" loading={busy === 'finalise'} onClick={() => act('finalise')}>Finalise</Button>}
        {r.status === 'finalised' && <Button variant="primary" onClick={() => setPaid(true)}>Mark paid</Button>}
      </>} />

      <ol className="mb-5 flex flex-wrap items-center gap-2 text-label">
        {STEPS.map((s, i) => (
          <li key={s} className="flex items-center gap-2">
            <span className={cx('flex size-5 items-center justify-center rounded-full text-[0.6875rem] font-bold', i <= step ? 'bg-brand text-white' : 'bg-white text-muted ring-1 ring-line')}>{i + 1}</span>
            <span className={cx('font-semibold capitalize', i <= step ? 'text-ink' : 'text-muted')}>{s}</span>
            {i < STEPS.length - 1 && <span className={cx('h-px w-8', i < step ? 'bg-brand' : 'bg-line')} />}
          </li>
        ))}
        {r.paymentRef && <span className="ml-2 text-muted">Ref {r.paymentRef}</span>}
      </ol>
      {r.kind === 'off_cycle' && <p className="mb-4 text-label text-muted">Off-cycle {r.reason === 'final_settlement' ? 'final settlement' : 'correction'} for {r.employeeCount} {r.employeeCount === 1 ? 'person' : 'people'}{r.dueDate && <> · pay by <b>{r.dueDate}</b></>}</p>}
      {r.status === 'review' && <p className="mb-4 rounded-md bg-amber-50 px-3 py-2 text-label text-amber-800">A second person finalises unless the payroll policy allows otherwise. Once finalised, payslips can't change.</p>}
      <Modal open={self} onClose={() => setSelf(false)} title="Finalise your own run">
        <div className="space-y-3">
          <Field label="Reason" hint="Recorded in the audit log"><Input value={why} onChange={(e) => setWhy(e.target.value)} minLength={10} /></Field>
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setSelf(false)}>Cancel</Button><Button variant="primary" disabled={why.trim().length < 10} loading={busy === 'finalise'} onClick={() => act('finalise', { selfReason: why })}>Finalise</Button></div>
        </div>
      </Modal>

      {t && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Stat label="Net payout" value={inr(t.net)} accent sub={`${t.employees} employees`} />
            <Stat label="Gross" value={inr(t.gross)} />
            <Stat label="Deductions" value={inr(t.deductions)} />
            <Stat label="Employer cost" value={inr(t.employerCost)} />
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
          {FILES.filter(([f]) => isIndia || f === 'register').map(([f, label]) => (
            <Button key={f} size="sm" disabled={f !== 'register' && !locked} onClick={() => file(f)} title={f !== 'register' && !locked ? 'Available after finalise' : undefined}>
              <Download className="size-3.5" />{label}
            </Button>
          ))}
          {r.files?.map((f) => (
            <Button key={f.code} size="sm" disabled={!locked} onClick={() => packFile(f)} title={!locked ? 'Available after finalise' : undefined}><Download className="size-3.5" />{f.label}</Button>
          ))}
        </div>
      )}

      {r.status !== 'draft' && (
        <Card pad={false} title="Payslips">
          <Table stackOnMobile head={['Employee', 'Paid days', 'LOP', 'Gross', 'Deductions', 'Net', '']} emptyText="No payslips for this run." empty={slips.data?.items.length === 0}>
            {slips.data?.items.map((s) => (
              <tr key={s.id}>
                <td><div className="font-semibold">{s.employee?.name}</div><div className="text-xs text-muted">{s.employee?.code}</div></td>
                <td data-label="Paid days" className="num">{s.days.forSalary}</td>
                <td data-label="LOP" className="num">{s.days.lop ? <Badge tone="amber">{s.days.lop}</Badge> : '0'}</td>
                <td data-label="Gross" className="num">{inr(s.gross)}</td>
                <td data-label="Deductions" className="num">{inr(s.deductions)}</td>
                <td data-label="Net pay" className="num font-semibold">{inr(s.net)}</td>
                <td className="record-status text-right"><Button size="sm" variant="ghost" onClick={() => setView(s.id)}>View</Button></td>
              </tr>
            ))}
          </Table>
          {slips.data && <Pager page={page} pageSize={slips.data.pageSize} total={slips.data.total} onPage={setPage} />}
        </Card>
      )}

      <Modal open={!!view} onClose={() => setView(null)} title="Payslip" width="max-w-2xl">
        {slip.data ? <SlipView s={slip.data} /> : <div className="space-y-3 py-2"><Skeleton className="h-5 w-40" /><Skeleton /><Skeleton /><Skeleton className="w-2/3" /></div>}
      </Modal>
      <Modal open={paid} onClose={() => setPaid(false)} title="Mark as paid">
        <form onSubmit={(e) => { e.preventDefault(); act('mark-paid', { paymentRef: ref }); }} className="space-y-3">
          <Field label="Bank / UTR reference"><Input required value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setPaid(false)}>Cancel</Button><Button variant="primary" loading={busy === 'mark-paid'}>Confirm</Button></div>
        </form>
      </Modal>
    </>
  );
}
