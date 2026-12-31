import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, LogIn, LogOut } from 'lucide-react';
import { api, qs } from '../lib/api';
import { hm, time, today, DL } from '../lib/format';
import { cx, Button, Input, Textarea, Field, Card, Status, PageHeader, Modal, ErrorText } from '../components/ui';
import { toast } from '../components/toast';
import { OvertimeCard } from './Overtime';
import { call } from '../lib/api-client';
import { tt } from '../lib/i18n';

type Day = { date: string; status: string; firstIn: string | null; lastOut: string | null; workedMinutes: number; lateMinutes: number; overtimeMinutes: number; isLocked: boolean };

const deviceId = () => {
  let id = localStorage.getItem('hrms_device');
  if (!id) { id = crypto.randomUUID(); localStorage.setItem('hrms_device', id); }
  return id;
};

/** Check-in / check-out. Sends location only if the browser grants it. */
export function PunchButton({ onDone }: { onDone?: () => void }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const { data } = useQuery({ queryKey: ['punch-state'], queryFn: () => api<{ items: { type: 'in' | 'out'; punchedAt: string }[] }>('/attendance/events?limit=1') });
  const last = data?.items[0];
  const isIn = last?.type === 'in' && Date.now() - new Date(last.punchedAt).getTime() < 20 * 3600_000;

  const punch = async () => {
    setBusy(true);
    const geo = await new Promise<GeolocationPosition | null>((r) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(r, () => r(null), { timeout: 5000, maximumAge: 60_000 }) : r(null));
    try {
      await call('/attendance/punches', 'post', { body: { type: isIn ? 'out' : 'in', deviceId: deviceId(), ...(geo ? { lat: +geo.coords.latitude.toFixed(6), lng: +geo.coords.longitude.toFixed(6) } : {}) }, idempotent: true });
      toast.ok(isIn ? tt("Checked out") : tt("Checked in"));
      qc.invalidateQueries({ queryKey: ['punch-state'] });
      qc.invalidateQueries({ queryKey: ['attendance'] });
      onDone?.();
    } catch (e) { toast.err(e); } finally { setBusy(false); }
  };
  return (
    <Button variant="primary" loading={busy} onClick={punch} className="sm:px-5">
      {isIn ? <LogOut className="size-4" /> : <LogIn className="size-4" />}{isIn ? tt("Check out") : tt("Check in")}
    </Button>
  );
}

const DOT: Record<string, string> = { present: 'bg-emerald-600', half_day: 'bg-amber-400', absent: 'bg-red-400', on_leave: 'bg-blue-400', holiday: 'bg-ink/25', weekly_off: 'bg-ink/15', on_duty: 'bg-blue-400' };

export default function Attendance() {
  const [month, setMonth] = useState(today().slice(0, 7));
  const [sel, setSel] = useState<string | null>(null);
  const [regOpen, setRegOpen] = useState(false);
  const first = new Date(`${month}-01T00:00:00`);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  const to = last.toLocaleDateString('en-CA');
  const { data } = useQuery({ queryKey: ['attendance', month], queryFn: () => api<{ items: Day[] }>(`/attendance/days${qs({ from: `${month}-01`, to })}`) });
  const byDate = new Map(data?.items.map((d) => [d.date, d]));
  const shift = (n: number) => setMonth(new Date(first.getFullYear(), first.getMonth() + n, 1).toLocaleDateString('en-CA').slice(0, 7));

  const cells: (string | null)[] = [...Array((first.getDay() + 6) % 7).fill(null)];
  for (let d = 1; d <= last.getDate(); d++) cells.push(`${month}-${String(d).padStart(2, '0')}`);
  const days = data?.items ?? [];
  const sum = { present: days.filter((d) => d.status === 'present').length, late: days.filter((d) => d.lateMinutes > 0).length, worked: days.reduce((s, d) => s + d.workedMinutes, 0) };
  const selDay = sel ? byDate.get(sel) : undefined;

  return (
    <>
      <PageHeader title={tt("Attendance")} actions={<><Button onClick={() => setRegOpen(true)}>{tt("Regularise attendance")}</Button><PunchButton /></>} />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <Card pad={false}>
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <div className="font-display text-[0.9375rem] font-semibold">{first.toLocaleDateString(DL, { month: 'long', year: 'numeric' })}</div>
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => shift(-1)} aria-label={tt("Previous month")}><ChevronLeft className="size-4 rtl-flip" /></Button>
              <Button size="sm" variant="ghost" onClick={() => shift(1)} aria-label={tt("Next month")}><ChevronRight className="size-4 rtl-flip" /></Button>
            </div>
          </div>
          <div className="grid grid-cols-7 border-b border-line text-center bg-canvas text-label font-semibold text-ink-2">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="py-2">{tt(d)}</div>)}
          </div>
          <div className="grid grid-cols-7">
            {cells.map((c, i) => {
              const d = c ? byDate.get(c) : undefined;
              return (
                <button key={i} disabled={!c} aria-hidden={!c || undefined} tabIndex={c ? undefined : -1} aria-label={c ? undefined : ''} onClick={() => setSel(c)}
                  className={cx('min-h-14 min-w-0 border-b border-e border-line/70 px-1 py-2 sm:min-h-19 sm:p-2 text-start transition-colors [&:nth-child(7n)]:border-e-0', c ? 'hover:bg-canvas' : 'bg-canvas/40', c && sel === c && 'bg-brand-50 ring-1 ring-inset ring-brand', c === today() && 'font-bold')}>
                  {c && <>
                    <div className="flex items-center justify-between"><span className="num text-label">{Number(c.slice(8))}</span>{d && <span className={cx('size-2 rounded-full', DOT[d.status])} />}</div>
                    {d && d.workedMinutes > 0 && <div className="num mt-1 text-xs text-muted sm:mt-3"><span className="sm:hidden">{Math.floor(d.workedMinutes / 60)}:{String(d.workedMinutes % 60).padStart(2, '0')}</span><span className="hidden sm:inline">{hm(d.workedMinutes)}</span></div>}
                  </>}
                </button>
              );
            })}
          </div>
        </Card>
        <div className="space-y-4">
          <Card title={tt("This month")}>
            <dl className="space-y-2 text-label">
              <div className="flex justify-between"><dt className="text-muted">{tt("Present days")}</dt><dd className="num font-semibold">{sum.present}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">{tt("Late arrivals")}</dt><dd className="num font-semibold">{sum.late}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">{tt("Hours worked")}</dt><dd className="num font-semibold">{hm(sum.worked)}</dd></div>
            </dl>
          </Card>
          <Card title={sel ? new Date(`${sel}T00:00:00`).toLocaleDateString(DL, { weekday: 'short', day: 'numeric', month: 'short' }) : tt("Select a day")}>
            {selDay ? (
              <dl className="space-y-2">
                <div className="flex justify-between"><dt className="text-muted">{tt("Status")}</dt><dd><Status value={selDay.status} /></dd></div>
                <div className="flex justify-between"><dt className="text-muted">{tt("In / Out")}</dt><dd className="num">{time(selDay.firstIn)} – {time(selDay.lastOut)}</dd></div>
                <div className="flex justify-between"><dt className="text-muted">{tt("Worked")}</dt><dd className="num">{hm(selDay.workedMinutes)}</dd></div>
                {selDay.lateMinutes > 0 && <div className="flex justify-between"><dt className="text-muted">{tt("Late")}</dt><dd className="num text-warn">{selDay.lateMinutes} min</dd></div>}
                {selDay.overtimeMinutes > 0 && <div className="flex justify-between"><dt className="text-muted">{tt("Overtime")}</dt><dd className="num">{hm(selDay.overtimeMinutes)}</dd></div>}
                {selDay.isLocked && <p className="pt-1 text-xs text-muted">{tt("Locked for payroll.")}</p>}
              </dl>
            ) : <p className="text-muted">{sel ? tt("No record.") : tt("Tap a date for details.")}</p>}
          </Card>
          <div className="flex flex-wrap gap-x-3 gap-y-1 px-1 text-xs text-muted">
            {Object.entries({ present: 'Present', half_day: 'Half day', absent: 'Absent', on_leave: 'Leave', holiday: 'Holiday' }).map(([k, v]) => (
              <span key={k} className="inline-flex items-center gap-1"><span className={cx('size-2 rounded-full', DOT[k])} />{tt(v)}</span>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-4"><OvertimeCard defaultDate={sel} /></div>
      {regOpen && <RegulariseModal onClose={() => setRegOpen(false)} defaultDate={sel ?? today()} />}
    </>
  );
}

function RegulariseModal({ onClose, defaultDate }: { onClose: () => void; defaultDate: string }) {
  const [f, setF] = useState({ date: defaultDate, inTime: '', outTime: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      await api('/attendance/regularisations', { method: 'POST', idempotent: true, body: { date: f.date, reason: f.reason.trim(), ...(f.inTime && { inTime: f.inTime }), ...(f.outTime && { outTime: f.outTime }) } });
      toast.ok('Sent for approval'); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={() => { if (!busy) onClose(); }} title={tt("Regularise attendance")}>
      <form onSubmit={submit} className="space-y-3">
        <Field label={tt("Date")}><Input type="date" max={today()} required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={tt("In")}><Input type="time" value={f.inTime} onChange={(e) => setF({ ...f, inTime: e.target.value })} /></Field>
          <Field label={tt("Out")}><Input type="time" value={f.outTime} onChange={(e) => setF({ ...f, outTime: e.target.value })} /></Field>
        </div>
        <Field label={tt("Reason")}><Textarea required minLength={5} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder={tt("Forgot to check out")} /></Field>
        <ErrorText error={err} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" disabled={busy} onClick={onClose}>{tt("Cancel")}</Button><Button variant="primary" loading={busy} disabled={(!f.inTime && !f.outTime) || f.reason.trim().length < 5}>{tt("Submit")}</Button></div>
      </form>
    </Modal>
  );
}
