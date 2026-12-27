import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { api, download} from '../lib/api';
import { money, monthLabel } from '../lib/format';
import { cx, Select, Button, Card, Skeleton, Empty, PageHeader } from '../components/ui';
import { toast } from '../components/toast';
import { call } from '../lib/api-client';
import { tt } from '../lib/i18n';

type Line = { code: string; name: string; kind: 'earning' | 'deduction' | 'employer'; amount: number };
export type Slip = {
  id: string; period: string; runStatus: string; employeeId: string;
  employee: { code: string; name: string; designation: string | null; department: string | null; uan: string | null; pan: string | null } | null;
  days: { calendar: number; payable: number; lop: number; forSalary: number };
  gross: number; deductions: number; net: number; employerCost: number; currency?: string; lines?: Line[];
};

import { TaxStatement } from './Partials';
export default function Payslips({ employeeId }: { employeeId?: string }) {
  const list = useQuery({ queryKey: ['payslips', employeeId], queryFn: () => call('/payslips', 'get', { query: { employeeId, pageSize: 24 } }) });
  const [sel, setSel] = useState<string | null>(null);
  const id = sel ?? list.data?.items[0]?.id;
  const slip = useQuery({ queryKey: ['payslip', id], enabled: !!id, queryFn: () => api<Slip>(`/payslips/${id}`) });

  return (
    <>
      {!employeeId && <PageHeader title={tt("Payslips")} actions={<div className="flex flex-wrap items-end gap-3"><TaxStatement /><Form16 /></div>} />}
      {list.isLoading ? <Card><div className="space-y-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-4" />)}</div></Card> : !list.data?.items.length ? <Card><Empty text="No payslips yet. They appear once payroll is finalised." /></Card> : (
        <div className="grid gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
          <Card pad={false} className="h-fit">
            {list.data.items.map((s) => (
              <button key={s.id} onClick={() => setSel(s.id)} className={cx('flex w-full items-center justify-between border-b border-line/70 px-4 py-2.5 text-start last:border-0', s.id === id ? 'bg-brand-50' : 'hover:bg-canvas')}>
                <span className={cx(s.id === id && 'font-semibold')}>{monthLabel(s.period)}</span>
                <span className="num text-label text-muted">{money(s.net, s.currency)}</span>
              </button>
            ))}
          </Card>
          {slip.data ? <SlipView s={slip.data} /> : <div className="space-y-3 py-2"><Skeleton className="h-5 w-40" /><Skeleton /><Skeleton /><Skeleton className="w-2/3" /></div>}
        </div>
      )}
    </>
  );
}

export function SlipView({ s }: { s: Slip }) {
  const inr = (n: number) => money(n, s.currency);
  const [busy, setBusy] = useState(false);
  const earn = s.lines?.filter((l) => l.kind === 'earning') ?? [];
  const ded = s.lines?.filter((l) => l.kind === 'deduction') ?? [];
  const er = s.lines?.filter((l) => l.kind === 'employer') ?? [];
  const pdf = async () => { setBusy(true); try { await download(`/payslips/${s.id}/download`, `payslip-${s.period}.pdf`); } catch (e) { toast.err(e); } finally { setBusy(false); } };
  return (
    <Card pad={false}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wide text-muted">{monthLabel(s.period)}</div>
          <div className="mt-0.5 font-display text-[1.0625rem] font-semibold">{s.employee?.name}</div>
          <div className="text-label text-muted">{[s.employee?.code, s.employee?.designation, s.employee?.department].filter(Boolean).join(' · ')}</div>
        </div>
        {['finalised', 'paid'].includes(s.runStatus) && <Button onClick={pdf} loading={busy}><Download className="size-4" />{tt("PDF")}</Button>}
      </div>
      <div className="grid grid-cols-2 gap-px bg-line sm:grid-cols-4">
        {[['Paid days', `${s.days.forSalary} / ${s.days.calendar}`], ['LOP', s.days.lop], ...((s.currency ?? 'INR') === 'INR' ? [['UAN', s.employee?.uan ?? '—'], ['PAN', s.employee?.pan ?? '—']] : [])].map(([k, v]) => (
          <div key={k as string} className="bg-white px-5 py-2.5"><div className="text-xs text-muted">{k}</div><div className="num wrap-anywhere font-semibold">{v}</div></div>
        ))}
      </div>
      <div className="grid gap-px border-t border-line bg-line md:grid-cols-2">
        <Lines currency={s.currency} title={tt("Earnings")} rows={earn} total={s.gross} />
        <Lines currency={s.currency} title={tt("Deductions")} rows={ded} total={s.deductions} />
      </div>
      <div className="flex items-center justify-between bg-brand-50 px-5 py-4 text-ink">
        <span className="text-sm font-semibold text-ink-2">{tt("Net pay")}</span>
        <span className="num font-display text-2xl font-semibold text-brand-700">{inr(s.net)}</span>
      </div>
      {er.length > 0 && (
        <div className="px-5 py-3 text-xs text-muted">
          Employer contributions: {er.map((l) => `${l.name} ${inr(l.amount)}`).join(' · ')} · CTC this month {inr(s.employerCost)}
        </div>
      )}
    </Card>
  );
}

function Lines({ title, rows, total, currency }: { title: string; rows: Line[]; total: number; currency?: string }) {
  const inr = (n: number) => money(n, currency);
  return (
    <div className="bg-white px-5 py-3">
      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{title}</div>
      {rows.map((l) => <div key={l.code} className="flex justify-between py-1"><span>{l.name}</span><span className="num">{inr(l.amount)}</span></div>)}
      {!rows.length && <div className="py-1 text-muted">—</div>}
      <div className="mt-2 flex justify-between border-t border-line pt-2 font-semibold"><span>{tt("Total")}</span><span className="num">{inr(total)}</span></div>
    </div>
  );
}

/** Form 16 Part B (to 2025-26) / Form 130 Part B (Income-tax Act 2025, from tax year 2026-27) - D18. */
function Form16() {
  const [now] = useState(() => new Date());
  const cur = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  const [fy, setFy] = useState(cur - (now.getMonth() < 6 ? 1 : 0));
  const [busy, setBusy] = useState(false);
  const form = fy >= 2026 ? tt("Form 130") : tt("Form 16");
  const go = async () => { setBusy(true); try { await download(`/form16/${fy}`, `${form.replace(' ', '').toLowerCase()}-${fy}-${String(fy + 1).slice(2)}.pdf`); } catch (e) { toast.err(e); } finally { setBusy(false); } };
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <Select value={fy} onChange={(e) => setFy(Number(e.target.value))} className="w-44 sm:w-48" aria-label={tt("Tax year")}>
        {[cur, cur - 1, cur - 2].map((y) => <option key={y} value={y}>{y >= 2026 ? 'Tax year' : 'FY'} {y}-{String(y + 1).slice(2)}</option>)}
      </Select>
      <Button onClick={go} loading={busy}><Download className="size-4" />{form}</Button>
    </div>
  );
}
