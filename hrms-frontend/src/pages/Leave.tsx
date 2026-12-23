import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api, qs } from '../lib/api';
import { date, today } from '../lib/format';
import { Button, Input, Select, Textarea, Field, Card, Status, PageHeader, Table, Pager, Modal, ErrorText } from '../components/ui';
import { toast } from '../components/toast';

type Bal = { leaveType: { id: string; code: string; name: string }; allocated: number; used: number; pending: number; available: number };
type Req = { id: string; employee: { name: string; code: string }; leaveType: { code: string }; startDate: string; endDate: string; isHalfDay: boolean; totalDays: number; reason: string; status: string };

export default function Leave() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const bal = useQuery({ queryKey: ['leave-bal'], queryFn: () => api<{ items: Bal[] }>('/leave/balances') });
  const reqs = useQuery({ queryKey: ['leave-req', page, status], queryFn: () => api<{ items: Req[]; total: number; pageSize: number }>(`/leave-requests${qs({ mine: 'true', page, status, order: 'desc' })}`) });

  const cancel = async (id: string) => {
    try { await api(`/leave-requests/${id}/cancel`, { method: 'POST', body: {} }); toast.ok('Cancelled'); qc.invalidateQueries({ queryKey: ['leave-req'] }); qc.invalidateQueries({ queryKey: ['leave-bal'] }); }
    catch (e) { toast.err(e); }
  };

  return (
    <>
      <PageHeader title="Leave" actions={<Button variant="primary" onClick={() => setOpen(true)}><Plus className="size-4" />Apply for leave</Button>} />
      <div className="mb-5 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {bal.data?.items.map((b) => (
          <div key={b.leaveType.id} className="rounded-[var(--radius-card)] border border-line bg-white p-3 sm:p-5 shadow-[var(--shadow-card)]">
            <div className="flex min-h-10 flex-wrap content-start items-baseline justify-between gap-1 sm:min-h-0">
              <span className="font-semibold">{b.leaveType.name}</span>
              <span className="text-xs font-semibold text-muted">{b.leaveType.code}</span>
            </div>
            <div className="num mt-2 text-[1.625rem] font-semibold leading-none">{b.available}<span className="ml-1 text-label font-medium text-muted">/ {b.allocated}</span></div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-canvas">
              <div className="h-full bg-brand" style={{ width: `${b.allocated ? Math.min(100, (b.used / b.allocated) * 100) : 0}%` }} />
            </div>
            <div className="mt-1.5 text-xs text-muted">{b.used} used{b.pending ? ` · ${b.pending} pending` : ''}</div>
          </div>
        ))}
      </div>
      <Card title="My requests" pad={false} action={
        <Select aria-label="Filter by status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-48">
          <option value="">All statuses</option>{['pending', 'approved', 'rejected', 'cancelled'].map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
        </Select>}>
        <Table stackOnMobile head={['Type', 'Dates', 'Days', 'Reason', 'Status', '']} emptyText="No leave requests match this status." empty={reqs.data?.items.length === 0}>
          {reqs.data?.items.map((r) => (
            <tr key={r.id}>
              <td className="font-semibold">{r.leaveType.code}</td>
              <td data-label="Dates" className="whitespace-nowrap">{date(r.startDate)}{r.endDate !== r.startDate && ` – ${date(r.endDate)}`}</td>
              <td data-label="Days" className="num">{r.totalDays}{r.isHalfDay && ' (½)'}</td>
              <td data-label="Reason" className="max-w-xs truncate text-muted">{r.reason || '—'}</td>
              <td className="record-status"><Status value={r.status} /></td>
              <td className="text-right">{['pending', 'approved'].includes(r.status) && r.endDate >= today() && <Button size="sm" variant="ghost" onClick={() => cancel(r.id)}>Cancel</Button>}</td>
            </tr>
          ))}
        </Table>
        {reqs.data && <Pager page={page} pageSize={reqs.data.pageSize} total={reqs.data.total} onPage={setPage} />}
      </Card>
      <ApplyModal open={open} onClose={() => setOpen(false)} balances={bal.data?.items ?? []} />
    </>
  );
}

function ApplyModal({ open, onClose, balances }: { open: boolean; onClose: () => void; balances: Bal[] }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ leaveTypeId: '', startDate: today(), endDate: today(), isHalfDay: false, reason: '' });
  const [days, setDays] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const type = f.leaveTypeId || balances[0]?.leaveType.id || '';
  const avail = balances.find((b) => b.leaveType.id === type)?.available;

  useEffect(() => {
    if (!open || f.endDate < f.startDate) return setDays(null);
    const t = setTimeout(() => api<{ totalDays: number }>('/leave-requests/preview', { method: 'POST', body: { startDate: f.startDate, endDate: f.endDate, isHalfDay: f.isHalfDay } }).then((r) => setDays(r.totalDays)).catch(() => setDays(null)), 250);
    return () => clearTimeout(t);
  }, [open, f.startDate, f.endDate, f.isHalfDay]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      await api('/leave-requests', { method: 'POST', idempotent: true, body: { ...f, leaveTypeId: type } });
      toast.ok('Leave applied'); qc.invalidateQueries({ queryKey: ['leave-req'] }); qc.invalidateQueries({ queryKey: ['leave-bal'] }); onClose();
      setF({ ...f, reason: '' });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const single = f.startDate === f.endDate;
  return (
    <Modal open={open} onClose={onClose} title="Apply for leave">
      <form onSubmit={submit} className="space-y-3">
        <Field label="Type" hint={avail !== undefined ? `${avail} day(s) available` : undefined}>
          <Select value={type} onChange={(e) => setF({ ...f, leaveTypeId: e.target.value })}>
            {balances.map((b) => <option key={b.leaveType.id} value={b.leaveType.id}>{b.leaveType.name}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="From"><Input type="date" required value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value, endDate: e.target.value > f.endDate ? e.target.value : f.endDate })} /></Field>
          <Field label="To"><Input type="date" required min={f.startDate} value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value, isHalfDay: false })} /></Field>
        </div>
        <label className={`flex items-center gap-2 ${single ? '' : 'opacity-40'}`}>
          <input type="checkbox" disabled={!single} checked={f.isHalfDay} onChange={(e) => setF({ ...f, isHalfDay: e.target.checked })} className="size-4 accent-brand-600" />Half day
        </label>
        <Field label="Reason"><Textarea required minLength={3} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        <div className="flex items-center justify-between">
          <span className="text-muted">{days !== null && <><span className="num font-semibold text-ink">{days}</span> working day(s)</>}</span>
        </div>
        <ErrorText error={err} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy}>Submit</Button></div>
      </form>
    </Modal>
  );
}
