import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api} from '../lib/api';
import { useCan } from '../lib/auth';
import { money } from '../lib/format';
import { Button, Input, Select, Field, Card, Table, Modal, ErrorText, Empty, SkeletonRows } from '../components/ui';
import { toast } from '../components/toast';
import { LeaveLedger } from './HrExtras';
import { call } from '../lib/api-client';
import { tt } from '../lib/i18n';


/** Employee detail, Leave tab: balances, and N-03 encashment while employed (paid with the month's payroll). */
export function LeaveTab({ employeeId }: { employeeId: string }) {
  const can = useCan();
  const qc = useQueryClient();
  const [year] = useState(() => new Date().getFullYear());
  const bal = useQuery({ queryKey: ['balances', employeeId, year], queryFn: () => call('/leave/balances', 'get', { query: { employeeId, year } }) });
  const types = useQuery({ queryKey: ['leave-types'], queryFn: () => call('/leave-types', 'get') });
  const encashable = new Set(types.data?.items.filter((t) => t.encashable && t.isActive).map((t) => t.id));
  const [enc, setEnc] = useState<{ leaveTypeId: string; days: string; reason: string; max: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); if (!enc) return; setBusy(true); setErr(null);
    try {
      const r = await api<{ amount: number; currency: string; period: string }>('/leave-encashments', { method: 'POST', idempotent: true, body: { employeeId, leaveTypeId: enc.leaveTypeId, days: Number(enc.days), reason: enc.reason } });
      toast.ok(`Encashed: ${money(r.amount, r.currency)} added to ${r.period} payroll`);
      qc.invalidateQueries({ queryKey: ['balances', employeeId] }); setEnc(null);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <>
    <Card pad={false} title={`Leave balances · ${year}`}>
      {bal.isLoading ? <table className="w-full"><tbody><SkeletonRows cols={6} rows={3} /></tbody></table> : !bal.data?.items.length ? <Empty text="No balances for this year." /> : (
        <Table head={['Type', 'Allocated', 'Used', 'Pending', 'Available', '']}>
          {bal.data.items.map((b) => (
            <tr key={b.leaveType.id}>
              <td><span className="font-mono font-semibold">{b.leaveType.code}</span> <span className="text-muted">{b.leaveType.name}</span></td>
              <td className="num">{b.allocated}</td><td className="num">{b.used}</td><td className="num">{b.pending}</td><td className="num font-semibold">{b.available}</td>
              <td className="text-end">{can('leave_policies:update', 'all') && encashable.has(b.leaveType.id) && b.available > 0 &&
                <Button size="sm" variant="ghost" onClick={() => setEnc({ leaveTypeId: b.leaveType.id, days: '1', reason: '', max: b.available })}>{tt("Encash")}</Button>}</td>
            </tr>
          ))}
        </Table>
      )}
      <Modal open={!!enc} onClose={() => setEnc(null)} title={tt("Encash leave")}>
        {enc && <form onSubmit={submit} className="space-y-3">
          <Field label={tt("Leave type")}><Select value={enc.leaveTypeId} disabled><option value={enc.leaveTypeId}>{bal.data?.items.find((b) => b.leaveType.id === enc.leaveTypeId)?.leaveType.name}</option></Select></Field>
          <Field label={tt("Days")} hint={`Up to ${enc.max} available · steps of 0.5`}><Input required type="number" min="0.5" max={enc.max} step="0.5" value={enc.days} onChange={(e) => setEnc({ ...enc, days: e.target.value })} className="num" /></Field>
          <Field label={tt("Reason")}><Input required minLength={3} maxLength={500} value={enc.reason} onChange={(e) => setEnc({ ...enc, reason: e.target.value })} /></Field>
          <p className="text-xs text-muted">The days leave the balance now; the amount is paid with the next open payroll month.</p>
          <ErrorText error={err} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setEnc(null)}>{tt("Cancel")}</Button><Button variant="primary" loading={busy}>{tt("Encash")}</Button></div>
        </form>}
      </Modal>
    </Card>
    <LeaveLedger employeeId={employeeId} />
    </>
  );
}
