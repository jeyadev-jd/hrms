import { useState } from 'react';
import { useCan } from '../../lib/auth';
import { YearEndCard } from '../HrExtras';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api } from '../../lib/api';
import { Button, Input, Select, Field, Card, Badge, Status, Table, Modal, ErrorText } from '../../components/ui';
import { toast } from '../../components/toast';
import { call } from '../../lib/api-client';
import { tt } from '../../lib/i18n';

type LT = { version?: number; id: string; code: string; name: string; isPaid: boolean; annualQuota: number; accrual: 'yearly' | 'monthly'; carryForwardLimit: number; encashable: boolean; eligibility: { gender?: string; allowDuringProbation?: boolean }; isActive: boolean };
const blank = { code: '', name: '', isPaid: true, annualQuota: 0, accrual: 'yearly' as const, carryForwardLimit: 0, encashable: false, eligibility: {}, isActive: true };

/** FR-LEV-001: leave types and their rules. */
export default function LeaveTypes() {
  const can = useCan();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['leave-types'], queryFn: () => api<{ items: LT[] }>('/leave-types') });
  const [edit, setEdit] = useState<(Omit<LT, 'id'> & { id?: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (!edit) return; setBusy(true); setErr(null);
    const { id, version, ...body } = edit;
    try {
      if (id) await call('/leave-types/{id}', 'patch', { path: { id }, body: { ...body, version } });
      else { const { isActive: _i, ...create } = body; await call('/leave-types', 'post', { body: create }); }
      toast.ok('Saved'); qc.invalidateQueries({ queryKey: ['leave-types'] }); setEdit(null);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const num = (k: 'annualQuota' | 'carryForwardLimit') => (e: React.ChangeEvent<HTMLInputElement>) => setEdit({ ...edit!, [k]: Number(e.target.value) });
  return (
    <>
    <Card pad={false} title={tt("Leave types")} action={<Button size="sm" variant="primary" onClick={() => setEdit({ ...blank })}><Plus className="size-3.5" />{tt("Add")}</Button>}>
      <Table head={['Code', 'Name', 'Quota / yr', 'Accrual', 'Carry fwd', 'Rules', 'Status', '']}>
        {data?.items.map((t) => (
          <tr key={t.id}>
            <td className="font-mono font-semibold">{t.code}</td><td>{t.name}</td><td className="num">{t.annualQuota}</td><td>{t.accrual}</td><td className="num">{t.carryForwardLimit}</td>
            <td className="space-x-1">{!t.isPaid && <Badge tone="amber">{tt("unpaid")}</Badge>}{t.encashable && <Badge tone="green">{tt("encashable")}</Badge>}{t.eligibility.allowDuringProbation === false && <Badge>{tt("not in probation")}</Badge>}{t.eligibility.gender && <Badge>{t.eligibility.gender} only</Badge>}</td>
            <td><Status value={t.isActive ? 'active' : 'inactive'} /></td>
            <td className="text-end"><Button size="sm" variant="ghost" onClick={() => setEdit({ ...t })}>{tt("Edit")}</Button></td>
          </tr>
        ))}
      </Table>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? `Edit ${edit.code}` : 'New leave type'} width="max-w-lg">
        {edit && <form onSubmit={save} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={tt("Code")}><Input required maxLength={10} value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase() })} className="font-mono" /></Field>
          <Field label={tt("Name")}><Input required value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label={tt("Days per year")}><Input type="number" min="0" max="365" step="0.5" value={edit.annualQuota} onChange={num('annualQuota')} /></Field>
          <Field label={tt("Accrual")}><Select value={edit.accrual} onChange={(e) => setEdit({ ...edit, accrual: e.target.value as LT['accrual'] })}><option value="yearly">Yearly (1 Jan)</option><option value="monthly">{tt("Monthly")}</option></Select></Field>
          <Field label={tt("Carry forward limit")}><Input type="number" min="0" max="365" value={edit.carryForwardLimit} onChange={num('carryForwardLimit')} /></Field>
          <Field label={tt("Only for gender")}><Select value={edit.eligibility.gender ?? ''} onChange={(e) => setEdit({ ...edit, eligibility: { ...edit.eligibility, gender: e.target.value || undefined } })}><option value="">{tt("Everyone")}</option><option value="female">{tt("Female")}</option><option value="male">{tt("Male")}</option></Select></Field>
          <div className="col-span-full flex flex-wrap gap-4">
            {([['isPaid', 'Paid'], ['encashable', tt("Encash on exit")], ['isActive', 'Active']] as const).map(([k, l]) => (
              <label key={k} className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-600" checked={edit[k]} onChange={(e) => setEdit({ ...edit, [k]: e.target.checked })} />{l}</label>
            ))}
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-600" checked={edit.eligibility.allowDuringProbation !== false} onChange={(e) => setEdit({ ...edit, eligibility: { ...edit.eligibility, allowDuringProbation: e.target.checked } })} />{tt("Allowed during probation")}</label>
          </div>
          <div className="col-span-full"><ErrorText error={err} /></div>
          <div className="col-span-full flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setEdit(null)}>{tt("Cancel")}</Button><Button variant="primary" loading={busy}>{tt("Save")}</Button></div>
        </form>}
      </Modal>
    </Card>
    {can('leave_policies:update', 'all') && <YearEndCard />}
    </>
  );
}
