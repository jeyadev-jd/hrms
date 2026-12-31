import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Plus, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { titleCase } from '../../lib/format';
import { Button, Input, Select, Field, Card, Badge, Modal, ErrorText } from '../../components/ui';
import { toast } from '../../components/toast';
import { call } from '../../lib/api-client';
import { tt } from '../../lib/i18n';

type Step = { level?: number; approverRule: 'manager' | 'dept_head' | 'role' | 'user'; role?: string | null; userId?: string | null; managerDepth?: number; requireAll?: boolean; minDays?: number | null; escalateAfterH?: number | null };
type Flow = { requestType: string; isActive: boolean; version?: number; steps: Step[] };
const TYPES = ['leave', 'regularisation', 'profile_change', 'reimbursement', 'overtime', 'comp_off', 'probation', 'separation', 'payroll'];
const RULE: Record<string, string> = { manager: 'Reporting manager', dept_head: 'Department head', role: 'Anyone with role', user: 'Specific user' };

function ApproverAccount({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const can = useCan();
  const [search, setSearch] = useState('');
  const users = useQuery({
    queryKey: ['flow-approver-users', search],
    enabled: can('users:read'),
    queryFn: () => call('/users', 'get', { query: { pageSize: 20, q: search.trim() || undefined } }),
  });
  const options = users.data?.items.filter((u) => u.isActive) ?? [];
  return <div className="space-y-2">
    {can('users:read') && <Input aria-label={tt("Search by email")} value={search} onChange={(e) => setSearch(e.target.value)} />}
    <Select aria-label={tt("Specific user")} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{tt("Choose")}</option>
      {value && !options.some((u) => u.id === value) && <option value={value}>{tt("Selected account")}</option>}
      {options.map((u) => <option key={u.id} value={u.id}>{u.email}</option>)}
    </Select>
  </div>;
}

/** FR-APR-001/002: approval chains per request type. */
export default function Flows() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['flows'], queryFn: () => api<{ items: Flow[] }>('/approval-flows') });
  const can = useCan();
  // Role names: from /roles when allowed, otherwise the built-in roles plus any already used in flows.
  const rolesQ = useQuery({ queryKey: ['roles'], enabled: can('roles:read'), queryFn: () => call('/roles', 'get') });
  const roleNames = rolesQ.data?.items.map((r) => r.name)
    ?? [...new Set(['HR Admin', 'Payroll Officer', 'Manager', 'Super Admin', ...(data?.items.flatMap((f) => f.steps.map((s) => s.role ?? '')).filter(Boolean) ?? [])])];
  const [edit, setEdit] = useState<Flow | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const flowOf = (t: string) => data?.items.find((f) => f.requestType === t);
  const save = async () => {
    if (!edit || busy) return;
    setErr(null);
    setBusy(true);
    try {
      await call('/approval-flows/{type}', 'put', {
        path: { type: edit.requestType },
        body: {
          isActive: edit.isActive,
          version: edit.version,
          steps: edit.steps.map((s) => ({
            approverRule: s.approverRule,
            role: s.approverRule === 'role' ? s.role ?? undefined : undefined,
            userId: s.approverRule === 'user' ? s.userId ?? undefined : undefined,
            managerDepth: s.approverRule === 'manager' ? s.managerDepth ?? 1 : 1,
            requireAll: s.requireAll ?? false,
            minDays: s.minDays ?? undefined,
            escalateAfterH: s.escalateAfterH ?? undefined,
          })),
        },
      });
      toast.ok('Flow saved'); qc.invalidateQueries({ queryKey: ['flows'] }); setEdit(null);
    } catch (e) { setErr(e); void qc.invalidateQueries({ queryKey: ['flows'] }); }
    finally { setBusy(false); }
  };
  const setStep = (i: number, p: Partial<Step>) => setEdit({ ...edit!, steps: edit!.steps.map((s, j) => (j === i ? { ...s, ...p } : s)) });

  return (
    <Card pad={false} title={tt("Approval flows")}>
      {TYPES.map((t) => {
        const f = flowOf(t);
        return (
          <div key={t} className="flex flex-wrap items-center gap-3 border-b border-line/70 px-4 py-3 last:border-0">
            <div className="w-36 font-semibold">{titleCase(t)}</div>
            <div className="order-last flex w-full flex-wrap items-center gap-1.5 text-label sm:order-none sm:flex-1">
              {f?.steps.length ? f.steps.map((s, i) => (
                <span key={i} className="flex items-center gap-1.5">{i > 0 && <ArrowRight className="size-3 text-muted" />}
                  <Badge tone="green">{s.approverRule === 'role' ? s.role : RULE[s.approverRule]}</Badge>{s.minDays ? <span className="text-muted">if ≥ {s.minDays} days</span> : null}</span>
              )) : t === 'payroll'
                ? <span className="text-muted">Processed by one Payroll Officer, finalised by another (Settings → Payroll policy)</span> /* table 4.2a */
                : <span className="text-muted">{tt("Not set — HR Admin approves")}</span>}
              {f && !f.isActive && <Badge tone="red">{tt("off")}</Badge>}
            </div>
            {can('approval_flows:update') && <Button size="sm" className="ms-auto" disabled={!data} onClick={() => { setErr(null); setEdit(f ? { ...f, steps: f.steps.map((s) => ({ ...s })) } : { requestType: t, isActive: true, steps: [{ approverRule: 'manager', escalateAfterH: 48 }] }); }}>{tt("Edit")}</Button>}
          </div>
        );
      })}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={`${titleCase(edit?.requestType ?? '')} approvals`} width="max-w-3xl">
        {edit && <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          {edit.steps.map((s, i) => (
            <div key={i} className="grid items-end gap-3 rounded-md bg-canvas p-3 sm:grid-cols-2 md:grid-cols-3">
              <span className="num pb-2 font-semibold">L{i + 1}</span>
              <Field label={tt("Approver")}><Select value={s.approverRule} onChange={(e) => setStep(i, { approverRule: e.target.value as Step['approverRule'] })}>{Object.entries(RULE).map(([k, v]) => <option key={k} value={k}>{tt(v)}</option>)}</Select></Field>
              {s.approverRule === 'role' && <Field label={tt("Role")}><Select required value={s.role ?? ''} onChange={(e) => setStep(i, { role: e.target.value })}><option value="">{tt("Choose")}</option>{roleNames.map((r) => <option key={r}>{r}</option>)}</Select></Field>}
              {s.approverRule === 'user' && <ApproverAccount value={s.userId ?? ''} onChange={(userId) => setStep(i, { userId })} />}
              {s.approverRule === 'manager' && <Field label={tt("Manager level")}><Input type="number" min="1" max="10" value={s.managerDepth ?? 1} onChange={(e) => setStep(i, { managerDepth: Number(e.target.value) })} required /></Field>}
              <Field label={tt("Minimum days")}><Input type="number" min="0.5" max="365" step="any" value={s.minDays ?? ''} onChange={(e) => setStep(i, { minDays: e.target.value ? Number(e.target.value) : null })} /></Field>
              <Field label="Remind after (h)"><Input type="number" min="1" max="720" value={s.escalateAfterH ?? ''} onChange={(e) => setStep(i, { escalateAfterH: e.target.value ? Number(e.target.value) : null })} /></Field>
              <label className="flex items-center gap-2"><input type="checkbox" checked={s.requireAll ?? false} onChange={(e) => setStep(i, { requireAll: e.target.checked })} />{tt("Require all approvers")}</label>
              <Button type="button" variant="ghost" aria-label={tt("Remove step")} disabled={edit.steps.length === 1} onClick={() => setEdit({ ...edit, steps: edit.steps.filter((_, j) => j !== i) })}><Trash2 className="size-4" /></Button>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button type="button" size="sm" disabled={edit.steps.length >= 5} onClick={() => setEdit({ ...edit, steps: [...edit.steps, { approverRule: 'role', role: 'HR Admin', escalateAfterH: 48 }] })}><Plus className="size-3.5" />{tt("Add level")}</Button>
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-600" checked={edit.isActive} onChange={(e) => setEdit({ ...edit, isActive: e.target.checked })} />{tt("Active")}</label>
          </div>
          <p className="text-xs text-muted">{tt("Nobody approves their own request. If no approver is found, HR Admin gets it.")}</p>
          <ErrorText error={err} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setEdit(null)}>{tt("Cancel")}</Button><Button variant="primary" loading={busy} disabled={edit.steps.some((s) => s.approverRule === 'user' && !s.userId)}>{tt("Save")}</Button></div>
        </form>}
      </Modal>
    </Card>
  );
}
