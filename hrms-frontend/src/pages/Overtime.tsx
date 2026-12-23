import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { date, hm, today } from '../lib/format';
import { Button, Input, Select, Textarea, Field, Card, Status, Table, Modal, ErrorText } from '../components/ui';
import { toast } from '../components/toast';

type OT = { id: string; date: string; minutes: number; approvedMinutes: number | null; reason: string; status: string };
type CO = { id: string; workDate: string; days: number; reason: string; status: string; expiresOn: string | null; lapsed: boolean };

/** FR-OTC: claim overtime for a worked day, or comp-off for a holiday/weekly off worked. */
export function OvertimeCard({ defaultDate }: { defaultDate: string | null }) {
  const qc = useQueryClient();
  const ot = useQuery({ queryKey: ['ot'], queryFn: () => api<{ items: OT[] }>('/overtime-requests?mine=true&pageSize=10') });
  const co = useQuery({ queryKey: ['co'], queryFn: () => api<{ items: CO[] }>('/comp-off-requests?mine=true&pageSize=10') });
  const [mode, setMode] = useState<'ot' | 'co' | null>(null);
  const [f, setF] = useState({ date: today(), days: '1', reason: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const open = (m: 'ot' | 'co') => { setMode(m); setErr(null); setF({ ...f, date: defaultDate ?? today() }); };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      if (mode === 'ot') await api('/overtime-requests', { method: 'POST', idempotent: true, body: { date: f.date, reason: f.reason } });
      else await api('/comp-off-requests', { method: 'POST', idempotent: true, body: { workDate: f.date, days: Number(f.days), reason: f.reason } });
      toast.ok('Sent for approval'); qc.invalidateQueries({ queryKey: [mode] }); setMode(null);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const rows = [
    ...(ot.data?.items ?? []).map((r) => ({ id: r.id, kind: 'Overtime', when: r.date, amount: hm(r.approvedMinutes ?? r.minutes), status: r.status, note: '' })),
    ...(co.data?.items ?? []).map((r) => ({ id: r.id, kind: 'Comp-off', when: r.workDate, amount: `${r.days} day`, status: r.lapsed ? 'cancelled' : r.status, note: r.expiresOn ? `use by ${date(r.expiresOn)}` : '' })),
  ].sort((a, b) => b.when.localeCompare(a.when));

  return (
    <Card pad={false} title="Overtime & comp-off" action={<div className="flex flex-wrap justify-end gap-2"><Button size="sm" onClick={() => open('ot')}>Claim overtime</Button><Button size="sm" onClick={() => open('co')}>Claim comp-off</Button></div>}>
      <Table head={['Type', 'Date', 'Amount', 'Status', '']} emptyText="No overtime or compensatory leave requests." empty={!rows.length}>
        {rows.map((r) => <tr key={r.id}><td className="font-semibold">{r.kind}</td><td>{date(r.when)}</td><td className="num">{r.amount}</td><td><Status value={r.status} /></td><td className="text-xs text-muted">{r.note}</td></tr>)}
      </Table>
      <Modal open={!!mode} onClose={() => setMode(null)} title={mode === 'ot' ? 'Claim overtime' : 'Claim comp-off'}>
        <form onSubmit={submit} className="space-y-3">
          <Field label={mode === 'ot' ? 'Date' : 'Holiday / weekly off worked'} hint={mode === 'ot' ? 'Minutes are taken from your punches.' : 'Needs 6 h worked for a full day, 3 h for half.'}>
            <Input type="date" max={today()} required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          </Field>
          {mode === 'co' && <Field label="Days"><Select value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })}><option value="1">Full day</option><option value="0.5">Half day</option></Select></Field>}
          <Field label="Reason"><Textarea required minLength={3} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          <ErrorText error={err} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setMode(null)}>Cancel</Button><Button variant="primary" loading={busy}>Submit</Button></div>
        </form>
      </Modal>
    </Card>
  );
}
