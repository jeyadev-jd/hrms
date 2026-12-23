import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { api, qs } from '../../lib/api';
import { useOrg } from '../../lib/org';
import { date } from '../../lib/format';
import { Button, Input, Select, Field, Card, Badge, Status, Table, Modal, ErrorText } from '../../components/ui';
import { toast } from '../../components/toast';

type Shift = { id: string; name: string; startTime: string; endTime: string; breakMinutes: number; graceMinutes: number; otThresholdMin: number; crossesMidnight: boolean; isActive: boolean };
type Off = { id: string; locationId: string | null; shiftId: string | null; weekday: number; weekOfMonth: number | null };
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const NTH = ['', '1st', '2nd', '3rd', '4th', '5th'];

/** FR-ATT-003/004 shifts, weekly offs, holidays per location. */
export default function Shifts() {
  const qc = useQueryClient();
  const org = useOrg();
  const shifts = useQuery({ queryKey: ['shifts'], queryFn: () => api<{ items: Shift[] }>('/shifts') });
  const offs = useQuery({ queryKey: ['weekly-offs'], queryFn: () => api<{ items: Off[] }>('/weekly-offs') });
  const [loc, setLoc] = useState('');
  const [year, setYear] = useState(new Date().getFullYear());
  const location = loc || org.locations[0]?.id || '';
  const hol = useQuery({ queryKey: ['holidays', location, year], enabled: !!location, queryFn: () => api<{ items: { id: string; date: string; name: string; isOptional: boolean }[] }>(`/locations/${location}/holidays${qs({ year })}`) });
  const [newShift, setNewShift] = useState(false);
  const [s, setS] = useState({ name: '', startTime: '09:30', endTime: '18:30', breakMinutes: 60, graceMinutes: 10, otThresholdMin: 30 });
  const [off, setOff] = useState({ weekday: 0, weekOfMonth: '' });
  const [h, setH] = useState({ date: '', name: '', isOptional: false });
  const [err, setErr] = useState<unknown>(null);
  const run = async (fn: () => Promise<unknown>, key: string, msg = 'Saved') => { setErr(null); try { await fn(); toast.ok(msg); qc.invalidateQueries({ queryKey: [key] }); return true; } catch (e) { setErr(e); toast.err(e); return false; } };
  const locName = (id: string | null) => org.locations.find((l) => l.id === id)?.name ?? '—';

  return (
    <div className="space-y-4">
      <Card pad={false} title="Shifts" action={<Button size="sm" variant="primary" onClick={() => setNewShift(true)}><Plus className="size-3.5" />Add</Button>}>
        <Table stackOnMobile head={['Name', 'Hours', 'Break', 'Grace', 'OT after', 'Status']}>
          {shifts.data?.items.map((x) => <tr key={x.id}><td className="font-semibold">{x.name}</td><td data-label="Hours" className="num">{x.startTime}–{x.endTime} {x.crossesMidnight && <Badge tone="blue">night</Badge>}</td><td data-label="Break" className="num">{x.breakMinutes} min</td><td data-label="Grace" className="num">{x.graceMinutes} min</td><td data-label="OT after" className="num">{x.otThresholdMin} min</td><td className="record-status"><Status value={x.isActive ? 'active' : 'inactive'} /></td></tr>)}
        </Table>
      </Card>

      <div className="grid gap-4 min-[96rem]:grid-cols-2">
        <Card pad={false} title="Weekly offs">
          <div className="toolbar flex flex-wrap items-end gap-3 border-b border-line px-4 py-4 sm:px-5">
            <Field label="Location"><Select value={location} onChange={(e) => setLoc(e.target.value)} className="w-40">{org.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
            <Field label="Day"><Select value={off.weekday} onChange={(e) => setOff({ ...off, weekday: Number(e.target.value) })} className="w-32">{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</Select></Field>
            <Field label="Week"><Select value={off.weekOfMonth} onChange={(e) => setOff({ ...off, weekOfMonth: e.target.value })} className="w-28"><option value="">Every</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{NTH[n]}</option>)}</Select></Field>
            <Button className="ml-auto" onClick={() => run(() => api('/weekly-offs', { method: 'POST', body: { locationId: location, weekday: off.weekday, weekOfMonth: off.weekOfMonth ? Number(off.weekOfMonth) : null } }), 'weekly-offs', 'Added')}>Add</Button>
          </div>
          <Table head={['Location', 'Rule', '']}>
            {offs.data?.items.map((o) => <tr key={o.id}><td>{o.locationId ? locName(o.locationId) : 'Shift rule'}</td><td>{o.weekOfMonth ? `${NTH[o.weekOfMonth]} ` : 'Every '}{DAYS[o.weekday]}</td>
              <td className="text-right"><Button size="sm" variant="ghost" aria-label="Remove" onClick={() => run(() => api(`/weekly-offs/${o.id}`, { method: 'DELETE' }), 'weekly-offs', 'Removed')}><Trash2 className="size-3.5" /></Button></td></tr>)}
          </Table>
        </Card>

        <Card pad={false} title={<span>Holidays · {locName(location)}</span>} action={<Input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} className="w-28" aria-label="Year" />}>
          <div className="toolbar flex flex-wrap items-end gap-3 border-b border-line px-4 py-4 sm:px-5">
            <Field label="Date"><Input type="date" value={h.date} onChange={(e) => setH({ ...h, date: e.target.value })} /></Field>
            <Field label="Holiday name" className="flex-[1_1_9rem]"><Input value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} placeholder="Pongal" /></Field>
            <label className="flex h-10 items-center gap-1.5"><input type="checkbox" className="size-4 accent-brand-600" checked={h.isOptional} onChange={(e) => setH({ ...h, isOptional: e.target.checked })} />Optional</label>
            <Button className="ml-auto" disabled={!h.date || !h.name} onClick={async () => { if (await run(() => api(`/locations/${location}/holidays`, { method: 'POST', body: h }), 'holidays', 'Added')) setH({ date: '', name: '', isOptional: false }); }}>Add</Button>
          </div>
          <Table head={['Date', 'Holiday', '']} emptyText="No holidays for this location and year." empty={hol.data?.items.length === 0}>
            {hol.data?.items.map((x) => <tr key={x.id}><td className="whitespace-nowrap">{date(x.date)}</td><td>{x.name} {x.isOptional && <Badge>optional</Badge>}</td>
              <td className="text-right"><Button size="sm" variant="ghost" aria-label="Remove" onClick={() => run(() => api(`/holidays/${x.id}`, { method: 'DELETE' }), 'holidays', 'Removed')}><Trash2 className="size-3.5" /></Button></td></tr>)}
          </Table>
        </Card>
      </div>
      <ErrorText error={err} />

      <Modal open={newShift} onClose={() => setNewShift(false)} title="New shift">
        <form onSubmit={async (e) => { e.preventDefault(); if (await run(() => api('/shifts', { method: 'POST', body: s }), 'shifts', 'Shift added')) setNewShift(false); }} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Name" className="col-span-full"><Input required value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} /></Field>
          <Field label="Start"><Input type="time" required value={s.startTime} onChange={(e) => setS({ ...s, startTime: e.target.value })} /></Field>
          <Field label="End" hint="Earlier than start = night shift"><Input type="time" required value={s.endTime} onChange={(e) => setS({ ...s, endTime: e.target.value })} /></Field>
          {([['breakMinutes', 'Break (min)'], ['graceMinutes', 'Grace (min)'], ['otThresholdMin', 'Overtime after (min)']] as const).map(([k, l]) => (
            <Field key={k} label={l}><Input type="number" min="0" value={s[k]} onChange={(e) => setS({ ...s, [k]: Number(e.target.value) })} /></Field>
          ))}
          <div className="col-span-full flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setNewShift(false)}>Cancel</Button><Button variant="primary">Save</Button></div>
        </form>
      </Modal>
    </div>
  );
}
