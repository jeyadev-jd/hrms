import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Download, Plus } from 'lucide-react';
import { api, download, qs } from '../lib/api';
import { useCan } from '../lib/auth';
import { inr, monthLabel } from '../lib/format';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Pager, Spinner, Stat, Status, Table, cx } from '../components/ui';
import { toast } from '../components/toast';
import { SlipView, type Slip } from './Payslips';

type Totals = { employees: number; gross: number; deductions: number; net: number; employerCost: number; epf: number; eps: number; esi: number; pt: number; tds: number; skipped: { employee: string; reason: string }[] };
type Run = { id: string; period: string; status: string; totals: Totals | null; processedAt: string | null; finalisedAt: string | null; paidAt: string | null; paymentRef: string | null };

const STEPS = ['draft', 'review', 'finalised', 'paid'];

export default function PayrollRuns() {
  const can = useCan();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ['runs', page], queryFn: () => api<{ items: Run[]; total: number; pageSize: number }>(`/payroll-runs${qs({ page })}`) });
  const prev = new Date(); prev.setDate(1); prev.setMonth(prev.getMonth() - 1);
  const [period, setPeriod] = useState(prev.toLocaleDateString('en-CA').slice(0, 7));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api('/payroll-runs', { method: 'POST', idempotent: true, body: { period } }); qc.invalidateQueries({ queryKey: ['runs'] }); setOpen(false); toast.ok('Run created'); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader title="Payroll runs" actions={can('payroll_runs:create', 'all') && <Button variant="primary" onClick={() => setOpen(true)}><Plus className="size-4" />New run</Button>} />
      <Card pad={false}>
        <Table head={['Month', 'Status', 'Employees', 'Gross', 'Net pay', 'Employer cost', '']} empty={data?.items.length === 0}>
          {data?.items.map((r) => (
            <tr key={r.id}>
              <td><Link to={`/payroll/${r.id}`} className="font-semibold hover:text-brand-700">{monthLabel(r.period)}</Link></td>
              <td><Status value={r.status} /></td>
              <td className="num">{r.totals?.employees ?? '—'}</td>
              <td className="num">{inr(r.totals?.gross)}</td>
              <td className="num font-semibold">{inr(r.totals?.net)}</td>
              <td className="num text-muted">{inr(r.totals?.employerCost)}</td>
              <td className="text-right"><Link to={`/payroll/${r.id}`} className="text-[12.5px] font-semibold text-brand-700">Open</Link></td>
            </tr>
          ))}
        </Table>
        {data && <Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title="New payroll run">
        <form onSubmit={create} className="space-y-3">
          <Field label="Month"><Input type="month" required value={period} onChange={(e) => setPeriod(e.target.value)} /></Field>
          <ErrorText error={err} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" loading={busy}>Create</Button></div>
        </form>
      </Modal>
    </>
  );
}

const FILES = [
  ['register', 'Register'], ['bank', 'Bank (NEFT)'], ['pf-ecr', 'PF ECR'], ['esi', 'ESI'], ['pt', 'PT'], ['tds', 'TDS 24Q'],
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
  const slip = useQuery({ queryKey: ['payslip', view], enabled: !!view, queryFn: () => api<Slip>(`/payslips/${view}`) });

  if (!run.data) return <Spinner />;
  const r = run.data;
  const t = r.totals;
  const act = async (what: 'process' | 'finalise' | 'mark-paid', body?: unknown) => {
    setBusy(what);
    try {
      await api(`/payroll-runs/${id}/${what}`, { method: 'POST', body: body ?? {} });
      toast.ok({ process: 'Processed', finalise: 'Finalised', 'mark-paid': 'Marked paid' }[what]);
      qc.invalidateQueries({ queryKey: ['run', id] }); qc.invalidateQueries({ queryKey: ['run-slips', id] }); qc.invalidateQueries({ queryKey: ['runs'] });
      setPaid(false);
    } catch (e) { toast.err(e); } finally { setBusy(null); }
  };
  const file = async (f: string) => { try { await download(`/payroll-runs/${id}/files/${f}`, `${f}-${r.period}.csv`); } catch (e) { toast.err(e); } };
  const locked = ['finalised', 'paid'].includes(r.status);
  const step = STEPS.indexOf(r.status === 'processing' ? 'draft' : r.status);

  return (
    <>
      <Link to="/payroll" className="mb-3 inline-flex items-center gap-1 text-[12.5px] font-semibold text-muted hover:text-ink"><ArrowLeft className="size-3.5" />Runs</Link>
      <PageHeader title={monthLabel(r.period)} actions={can('payroll_runs:update', 'all') && <>
        {['draft', 'review'].includes(r.status) && <Button loading={busy === 'process'} onClick={() => act('process')} variant={r.status === 'draft' ? 'primary' : 'secondary'}>{r.status === 'draft' ? 'Process' : 'Re-process'}</Button>}
        {r.status === 'review' && <Button variant="primary" loading={busy === 'finalise'} onClick={() => act('finalise')}>Finalise</Button>}
        {r.status === 'finalised' && <Button variant="primary" onClick={() => setPaid(true)}>Mark paid</Button>}
      </>} />

      <ol className="mb-5 flex items-center gap-2 text-[12.5px]">
        {STEPS.map((s, i) => (
          <li key={s} className="flex items-center gap-2">
            <span className={cx('flex size-5 items-center justify-center rounded-full text-[11px] font-bold', i <= step ? 'bg-brand text-ink' : 'bg-white text-muted ring-1 ring-line')}>{i + 1}</span>
            <span className={cx('font-semibold capitalize', i <= step ? 'text-ink' : 'text-muted')}>{s}</span>
            {i < STEPS.length - 1 && <span className={cx('h-px w-8', i < step ? 'bg-brand' : 'bg-line')} />}
          </li>
        ))}
        {r.paymentRef && <span className="ml-2 text-muted">Ref {r.paymentRef}</span>}
      </ol>
      {r.status === 'review' && <p className="mb-4 rounded-md bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800">Another Payroll Officer must finalise. Once finalised, payslips can't change.</p>}

      {t && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Net payout" value={inr(t.net)} accent sub={`${t.employees} employees`} />
            <Stat label="Gross" value={inr(t.gross)} />
            <Stat label="Deductions" value={inr(t.deductions)} />
            <Stat label="Employer cost" value={inr(t.employerCost)} />
          </div>
          <div className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-card)] border border-line bg-line sm:grid-cols-5">
            {[['EPF', t.epf], ['EPS', t.eps], ['ESI', t.esi], ['Prof. tax', t.pt], ['TDS', t.tds]].map(([k, v]) => (
              <div key={k as string} className="bg-white px-4 py-2.5"><div className="text-[11.5px] text-muted">{k}</div><div className="num font-semibold">{inr(v as number)}</div></div>
            ))}
          </div>
          {t.skipped?.length > 0 && <p className="mb-4 rounded-md bg-red-50 px-3 py-2 text-[12.5px] text-red-700">Skipped: {t.skipped.map((s) => `${s.employee} (${s.reason})`).join(', ')}</p>}
        </>
      )}

      {can('payroll_runs:export', 'all') && r.status !== 'draft' && (
        <div className="mb-4 flex flex-wrap gap-2">
          {FILES.map(([f, label]) => (
            <Button key={f} size="sm" disabled={f !== 'register' && !locked} onClick={() => file(f)} title={f !== 'register' && !locked ? 'Available after finalise' : undefined}>
              <Download className="size-3.5" />{label}
            </Button>
          ))}
        </div>
      )}

      {r.status !== 'draft' && (
        <Card pad={false} title="Payslips">
          <Table head={['Employee', 'Paid days', 'LOP', 'Gross', 'Deductions', 'Net', '']} empty={slips.data?.items.length === 0}>
            {slips.data?.items.map((s) => (
              <tr key={s.id}>
                <td><div className="font-semibold">{s.employee?.name}</div><div className="text-[12px] text-muted">{s.employee?.code}</div></td>
                <td className="num">{s.days.forSalary}</td>
                <td className="num">{s.days.lop ? <Badge tone="amber">{s.days.lop}</Badge> : '0'}</td>
                <td className="num">{inr(s.gross)}</td>
                <td className="num">{inr(s.deductions)}</td>
                <td className="num font-semibold">{inr(s.net)}</td>
                <td className="text-right"><Button size="sm" variant="ghost" onClick={() => setView(s.id)}>View</Button></td>
              </tr>
            ))}
          </Table>
          {slips.data && <Pager page={page} pageSize={slips.data.pageSize} total={slips.data.total} onPage={setPage} />}
        </Card>
      )}

      <Modal open={!!view} onClose={() => setView(null)} title="Payslip" width="max-w-2xl">
        {slip.data ? <SlipView s={slip.data} /> : <Spinner />}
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
