import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api, qs, type Paged } from '../lib/api';
import { useCan } from '../lib/auth';
import { date, money, time, titleCase, today } from '../lib/format';
import { Button, Input, Select, Textarea, Field, Card, Badge, Status, PageHeader, Table, Tabs, Modal, ErrorText, Empty, Toolbar, Pager } from '../components/ui';
import { toast } from '../components/toast';
import { call } from '../lib/api-client';
import { DevicePunchImport } from './NotBuiltBatch1';
import { tt } from '../lib/i18n';

/* Small form helper: busy + error state around one async submit. */
function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr(null);
    try { await fn(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return { busy, err, run, reset: () => setErr(null) };
}
const Actions = ({ onCancel, busy, label = 'Save' }: { onCancel: () => void; busy: boolean; label?: string }) => (
  <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onCancel}>{tt("Cancel")}</Button><Button variant="primary" loading={busy}>{label}</Button></div>
);

/* ======================= Contact details (employee overview) ======================= */

function bankValue(f: Record<string, string>) {
  const accountNo = (f.accountNo ?? '').replace(/ /g, '').toUpperCase();
  return { accountNo, ifsc: accountNo.startsWith('AE') ? '' : f.ifsc };
}

function BankFields({ f, set }: { f: Record<string, string>; set: (key: string) => React.ChangeEventHandler<HTMLInputElement> }) {
  const { accountNo } = bankValue(f);
  return <>
    <Field label={tt("Account number or IBAN")} hint={tt("Enter 9–18 digits or a UAE IBAN starting with AE")}>
      <Input required pattern="(?:[0-9]{9,18}|[Aa][Ee][0-9]{21})" maxLength={40} className="font-mono uppercase"
        value={accountNo} onChange={set('accountNo')} />
    </Field>
    {!accountNo.startsWith('AE') && <Field label={tt("IFSC")}><Input required pattern="[A-Za-z]{4}0[A-Za-z0-9]{6}" className="font-mono uppercase" value={f.ifsc ?? ''} onChange={set('ifsc')} /></Field>}
  </>;
}

/** FR-EMP-003: addresses, emergency contacts, bank (masked). */
export function ContactsCard({ employeeId, self }: { employeeId: string; self?: boolean }) {
  const can = useCan();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['contacts', employeeId], queryFn: () => call('/employees/{id}/contacts', 'get', { path: { id: employeeId } }) });
  const states = useQuery({ queryKey: ['gst-states'], staleTime: Infinity, queryFn: () => call('/gst/state-codes', 'get') });
  const [mode, setMode] = useState<'address' | 'contact' | 'bank' | null>(null);
  const [f, setF] = useState<Record<string, string>>({});
  const s = useSubmit();
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const open = (m: typeof mode) => { setMode(m); s.reset(); setF(m === 'address' ? { type: 'current', country: 'India' } : {}); };
  const canEdit = self || can('employees:update', 'team');
  const canBank = !self && can('employee_sensitive:update', 'all');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(async () => {
      const path = { address: 'addresses', contact: 'emergency-contacts', bank: 'bank-accounts' }[mode!];
      const body = mode === 'bank' ? { ...bankValue(f), isPrimary: f.isPrimary !== 'no' }
        : Object.fromEntries(Object.entries(f).filter(([, v]) => v).map(([k, v]) => [k, k === 'phone' ? v.replace(/[\s()-]/g, '') : v]));
      await api(`/employees/${employeeId}/${path}`, { method: 'POST', body });
      toast.ok('Added'); qc.invalidateQueries({ queryKey: ['contacts', employeeId] }); setMode(null);
    });
  };
  const d = q.data;
  if (d && !d.canSeePersonal && !d.canSeeBank) return null;
  return (
    <Card title={tt("Contact details")} action={canEdit && d?.canSeePersonal && (
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" onClick={() => open('address')}><Plus className="size-3.5" />{tt("Address")}</Button>
        <Button size="sm" onClick={() => open('contact')}><Plus className="size-3.5" />{tt("Emergency contact")}</Button>
        {canBank && <Button size="sm" onClick={() => open('bank')}><Plus className="size-3.5" />{tt("Bank account")}</Button>}
      </div>
    )}>
      {!d ? <p className="text-muted">{tt("Loading…")}</p> : (
        <div className="grid gap-5 sm:grid-cols-3">
          <div><h3 className="mb-2 text-xs font-semibold uppercase text-muted">{tt("Addresses")}</h3>
            {d.addresses.length ? d.addresses.map((a) => <p key={a.id} className="mb-2 text-sm"><Badge>{titleCase(a.type)}</Badge><br />{[a.line1, a.line2, a.city, a.state, a.postalCode, a.country].filter(Boolean).join(', ')}</p>) : <p className="text-muted">{tt("None")}</p>}
          </div>
          <div><h3 className="mb-2 text-xs font-semibold uppercase text-muted">{tt("Emergency contacts")}</h3>
            {d.emergencyContacts.length ? d.emergencyContacts.map((c) => <p key={c.id} className="mb-2 text-sm"><b>{c.name}</b> · {c.relation}<br /><span className="font-mono">{c.phone}</span></p>) : <p className="text-muted">{tt("None")}</p>}
          </div>
          {d.canSeeBank && <div><h3 className="mb-2 text-xs font-semibold uppercase text-muted">{tt("Bank accounts")}</h3>
            {d.bankAccounts.length ? d.bankAccounts.map((b) => <p key={b.id} className="mb-2 text-sm"><span className="font-mono">{b.accountNo}</span> · {b.ifsc} {b.isPrimary && <Badge tone="green">{tt("Primary")}</Badge>}</p>) : <p className="text-muted">{tt("None")}</p>}
            {self && <p className="text-xs text-muted">{tt("To change bank, PAN or legal name, use Change requests below.")}</p>}
          </div>}
        </div>
      )}
      <Modal open={!!mode} onClose={() => setMode(null)} title={{ address: 'Add address', contact: 'Add emergency contact', bank: 'Add bank account' }[mode ?? 'address']}>
        <form onSubmit={submit} className="space-y-3">
          {mode === 'address' && <>
            <Field label={tt("Type")}><Select value={f.type} onChange={set('type')}><option value="current">{tt("Current")}</option><option value="permanent">{tt("Permanent")}</option></Select></Field>
            <Field label={tt("Line 1")}><Input required maxLength={200} value={f.line1 ?? ''} onChange={set('line1')} /></Field>
            <Field label={tt("Line 2")}><Input maxLength={200} value={f.line2 ?? ''} onChange={set('line2')} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={tt("City")}><Input required maxLength={80} value={f.city ?? ''} onChange={set('city')} /></Field>
              <Field label={tt("State / emirate")}><Input required maxLength={80} list="state-list" value={f.state ?? ''} onChange={set('state')} /></Field>
              <Field label={tt("Postal code")}><Input required pattern="[0-9A-Za-z -]{3,12}" value={f.postalCode ?? ''} onChange={set('postalCode')} /></Field>
              <Field label={tt("Country")}><Input required maxLength={60} value={f.country ?? ''} onChange={set('country')} /></Field>
            </div>
            <datalist id="state-list">{states.data?.items.map((x) => <option key={x.code} value={x.name} />)}</datalist>
          </>}
          {mode === 'contact' && <>
            <Field label={tt("Name")}><Input required maxLength={120} value={f.name ?? ''} onChange={set('name')} /></Field>
            <Field label={tt("Relation")}><Input required maxLength={40} value={f.relation ?? ''} onChange={set('relation')} /></Field>
            <Field label={tt("Phone")} hint={tt("With country code, e.g. +91 98765 43210")}><Input required type="tel" pattern="\+?[0-9 ()-]{7,20}" value={f.phone ?? ''} onChange={set('phone')} /></Field>
          </>}
          {mode === 'bank' && <>
            <BankFields f={f} set={set} />
            <Field label={tt("Primary account")}><Select value={f.isPrimary ?? 'yes'} onChange={set('isPrimary')}><option value="yes">{tt("Yes, pay salary here")}</option><option value="no">{tt("No")}</option></Select></Field>
          </>}
          <ErrorText error={s.err} />
          <Actions onCancel={() => setMode(null)} busy={s.busy} label={tt("Add")} />
        </form>
      </Modal>
    </Card>
  );
}

/* ======================= Profile change requests (self) ======================= */
const PC_FIELDS = { legalName: 'Legal name', panNumber: 'PAN', aadhaarNumber: 'Aadhaar', bankAccount: 'Bank account' } as const;
type PcField = keyof typeof PC_FIELDS;

/** FR-EMP-006: sensitive self-service edits go through approval. */
export function MyChangeRequests() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['my-pcr'], queryFn: () => api<{ items: { id: string; field: PcField; status: string; createdAt: string }[] }>('/me/profile-change-requests') });
  const [field, setField] = useState<PcField | null>(null);
  const [f, setF] = useState<Record<string, string>>({});
  const s = useSubmit();
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(async () => {
      const value = field === 'legalName' ? { firstName: f.firstName, ...(f.lastName && { lastName: f.lastName }) }
        : field === 'bankAccount' ? bankValue(f) : f.value;
      await api('/me/profile-change-requests', { method: 'POST', idempotent: true, body: { field, value } });
      toast.ok('Sent to HR for approval'); qc.invalidateQueries({ queryKey: ['my-pcr'] }); setField(null);
    });
  };
  return (
    <Card pad={false} title={tt("Change requests")} sub="Changes to legal name, PAN, Aadhaar or bank go to HR for approval."
      action={<Select aria-label={tt("Request a change…")} className="w-44" value="" onChange={(e) => { setField(e.target.value as PcField); setF({}); s.reset(); }}><option value="">{tt("Request a change…")}</option>{Object.entries(PC_FIELDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}>
      <Table head={['Field', 'Requested', 'Status']} emptyText="No change requests." empty={q.data?.items.length === 0}>
        {q.data?.items.map((r) => <tr key={r.id}><td className="font-semibold">{PC_FIELDS[r.field] ?? r.field}</td><td>{date(r.createdAt)}</td><td><Status value={r.status} /></td></tr>)}
      </Table>
      <Modal open={!!field} onClose={() => setField(null)} title={`Change ${field ? PC_FIELDS[field] : ''}`}>
        <form onSubmit={submit} className="space-y-3">
          {field === 'legalName' && <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tt("First name")}><Input required maxLength={80} value={f.firstName ?? ''} onChange={set('firstName')} /></Field>
            <Field label={tt("Last name")}><Input maxLength={80} value={f.lastName ?? ''} onChange={set('lastName')} /></Field>
          </div>}
          {field === 'panNumber' && <Field label={tt("New PAN")} hint={tt("e.g. ABCDE1234F")}><Input required pattern="[A-Za-z]{5}[0-9]{4}[A-Za-z]" className="font-mono uppercase" value={f.value ?? ''} onChange={set('value')} /></Field>}
          {field === 'aadhaarNumber' && <Field label={tt("New Aadhaar")} hint={tt("12 digits")}><Input required pattern="\d{12}" inputMode="numeric" className="font-mono" value={f.value ?? ''} onChange={set('value')} /></Field>}
          {field === 'bankAccount' && <>
            <BankFields f={f} set={set} />
          </>}
          <p className="text-xs text-muted">{tt("The new value is stored encrypted and applied only after approval.")}</p>
          <ErrorText error={s.err} />
          <Actions onCancel={() => setField(null)} busy={s.busy} label={tt("Send for approval")} />
        </form>
      </Modal>
    </Card>
  );
}

/* ======================= My sessions ======================= */
type Sess = { id: string; ip: string | null; userAgent: string | null; createdAt: string; lastSeenAt: string; current: boolean };
const device = (ua: string | null) => !ua ? 'Unknown device' : `${/Firefox/.test(ua) ? 'Firefox' : /Edg/.test(ua) ? 'Edge' : /Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? tt("Safari") : tt("Browser")} on ${/Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : 'other'}`;

/** FR-AUTH-007: list and end own sessions. */
export function MySessions() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['my-sessions'], queryFn: () => api<{ items: Sess[] }>('/auth/sessions') });
  const end = async (id: string) => {
    try { await call('/auth/sessions/{id}', 'delete', { path: { id } }); toast.ok('Signed out that device'); qc.invalidateQueries({ queryKey: ['my-sessions'] }); }
    catch (e) { toast.err(e); }
  };
  return (
    <Card pad={false} title={tt("Signed-in devices")}>
      <Table head={['Device', 'IP', 'Last active', '']} emptyText="No active sessions." empty={q.data?.items.length === 0}>
        {q.data?.items.map((x) => (
          <tr key={x.id}>
            <td className="font-semibold">{device(x.userAgent)} {x.current && <Badge tone="green">{tt("This device")}</Badge>}</td>
            <td className="font-mono text-label">{x.ip ?? '—'}</td>
            <td className="whitespace-nowrap">{date(x.lastSeenAt)} {time(x.lastSeenAt)}</td>
            <td className="text-end">{!x.current && <Button size="sm" variant="ghost" onClick={() => end(x.id)}>{tt("Sign out")}</Button>}</td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

/* ======================= HR: record separation directly ======================= */
export function SeparationButton({ employeeId }: { employeeId: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ status: 'on_notice', lastWorkingDate: '', reason: '' });
  const s = useSubmit();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(async () => {
      await api(`/employees/${employeeId}/separation`, { method: 'POST', body: f });
      toast.ok('Separation recorded'); qc.invalidateQueries({ queryKey: ['employee', employeeId] }); setOpen(false);
    });
  };
  return (
    <>
      <Button size="sm" variant="danger" onClick={() => { setOpen(true); s.reset(); }}>{tt("Record exit")}</Button>
      <Modal open={open} onClose={() => setOpen(false)} title={tt("Record exit")}>
        <form onSubmit={submit} className="space-y-3">
          <Field label={tt("New status")}><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            <option value="on_notice">{tt("On notice")}</option><option value="inactive">Left (inactive)</option><option value="terminated">{tt("Terminated")}</option></Select></Field>
          <Field label={tt("Last working date")}><Input type="date" required value={f.lastWorkingDate} onChange={(e) => setF({ ...f, lastWorkingDate: e.target.value })} /></Field>
          <Field label={tt("Reason")}><Textarea required maxLength={1000} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          <p className="text-xs text-muted">{tt("Final settlement runs as a separate payroll run. This is recorded in history and the audit log.")}</p>
          <ErrorText error={s.err} />
          <Actions onCancel={() => setOpen(false)} busy={s.busy} label={tt("Record")} />
        </form>
      </Modal>
    </>
  );
}

/* ======================= Shifts for one employee ======================= */
type Shift = { id: string; name: string; startTime: string; endTime: string; isActive: boolean };
export function ShiftsCard({ employeeId }: { employeeId: string }) {
  const can = useCan();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['emp-shifts', employeeId], queryFn: () => api<{ items: { id: string; shift: Shift; effectiveFrom: string; effectiveTo: string | null }[] }>(`/employees/${employeeId}/shifts`) });
  const shifts = useQuery({ queryKey: ['shifts'], queryFn: () => call('/shifts', 'get') });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ shiftId: '', effectiveFrom: today(), effectiveTo: '' });
  const s = useSubmit();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(async () => {
      await api('/shifts/assignments', { method: 'POST', body: { employeeId, shiftId: f.shiftId, effectiveFrom: f.effectiveFrom, ...(f.effectiveTo && { effectiveTo: f.effectiveTo }) } });
      toast.ok('Shift assigned'); qc.invalidateQueries({ queryKey: ['emp-shifts', employeeId] }); setOpen(false);
    });
  };
  return (
    <Card pad={false} title={tt("Shifts")} action={can('shifts:create', 'all') && <Button size="sm" onClick={() => { setOpen(true); s.reset(); }}>{tt("Assign shift")}</Button>}>
      <Table head={['Shift', 'Hours', 'From', 'To']} emptyText="Default shift (none assigned)." empty={q.data?.items.length === 0}>
        {q.data?.items.map((a) => <tr key={a.id}><td className="font-semibold">{a.shift.name}</td><td className="num">{a.shift.startTime}–{a.shift.endTime}</td><td>{date(a.effectiveFrom)}</td><td>{a.effectiveTo ? date(a.effectiveTo) : <Badge tone="green">{tt("Current")}</Badge>}</td></tr>)}
      </Table>
      <Modal open={open} onClose={() => setOpen(false)} title={tt("Assign shift")}>
        <form onSubmit={submit} className="space-y-3">
          <Field label={tt("Shift")}><Select required value={f.shiftId} onChange={(e) => setF({ ...f, shiftId: e.target.value })}><option value="">{tt("Choose…")}</option>{shifts.data?.items.filter((x) => x.isActive).map((x) => <option key={x.id} value={x.id}>{x.name} · {x.startTime}–{x.endTime}</option>)}</Select></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tt("From")}><Input type="date" required value={f.effectiveFrom} onChange={(e) => setF({ ...f, effectiveFrom: e.target.value })} /></Field>
            <Field label={tt("To")} hint="Empty = open-ended"><Input type="date" min={f.effectiveFrom} value={f.effectiveTo} onChange={(e) => setF({ ...f, effectiveTo: e.target.value })} /></Field>
          </div>
          <p className="text-xs text-muted">{tt("An earlier open-ended shift ends the day before.")}</p>
          <ErrorText error={s.err} />
          <Actions onCancel={() => setOpen(false)} busy={s.busy} label={tt("Assign")} />
        </form>
      </Modal>
    </Card>
  );
}

/* ======================= Leave ledger + manual adjustment (employee Leave tab) ======================= */
/** FR-LEV-002/008: ledger and manual adjustment. */
export function LeaveLedger({ employeeId }: { employeeId: string }) {
  const can = useCan();
  const qc = useQueryClient();
  const [year, setYear] = useState(() => new Date().getFullYear());
  const q = useQuery({ queryKey: ['ledger', employeeId, year], queryFn: () => call('/leave/ledger', 'get', { query: { employeeId, year } }) });
  const types = useQuery({ queryKey: ['leave-types'], queryFn: () => call('/leave-types', 'get') });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ leaveTypeId: '', days: '', note: '' });
  const s = useSubmit();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(async () => {
      await api('/leave/adjustments', { method: 'POST', idempotent: true, body: { employeeId, leaveTypeId: f.leaveTypeId, year, days: Number(f.days), note: f.note } });
      toast.ok('Balance adjusted'); qc.invalidateQueries({ queryKey: ['ledger', employeeId] }); qc.invalidateQueries({ queryKey: ['balances', employeeId] }); setOpen(false);
    });
  };
  return (
    <Card pad={false} className="mt-4" title={tt("Leave ledger")} action={
      <div className="flex gap-2">
        <Select aria-label={tt("Year")} className="w-28" value={year} onChange={(e) => setYear(Number(e.target.value))}>{[0, 1, 2].map((i) => { const y = new Date().getFullYear() - i; return <option key={y} value={y}>{y}</option>; })}</Select>
        {can('leave_policies:update', 'all') && <Button size="sm" onClick={() => { setOpen(true); s.reset(); setF({ leaveTypeId: '', days: '', note: '' }); }}>{tt("Adjust balance")}</Button>}
      </div>}>
      <Table head={['Date', 'Type', 'Entry', 'Days', 'Note']} emptyText="No ledger entries this year." empty={q.data?.items.length === 0}>
        {q.data?.items.map((l, i) => <tr key={i}><td className="whitespace-nowrap">{date(l.at)}</td><td className="font-mono">{l.leaveType}</td><td>{titleCase(l.entryType)}</td><td className={`num ${l.days < 0 ? 'text-danger' : ''}`}>{l.days > 0 ? `+${l.days}` : l.days}</td><td className="text-muted">{l.note ?? ''}</td></tr>)}
      </Table>
      <Modal open={open} onClose={() => setOpen(false)} title={`Adjust balance · ${year}`}>
        <form onSubmit={submit} className="space-y-3">
          <Field label={tt("Leave type")}><Select required value={f.leaveTypeId} onChange={(e) => setF({ ...f, leaveTypeId: e.target.value })}><option value="">{tt("Choose…")}</option>{types.data?.items.filter((t) => t.isActive).map((t) => <option key={t.id} value={t.id}>{t.code} · {t.name}</option>)}</Select></Field>
          <Field label={tt("Days")} hint={tt("Positive adds, negative removes · steps of 0.5")}><Input required type="number" step="0.5" min="-365" max="365" className="num" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></Field>
          <Field label={tt("Note")}><Input required maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          <ErrorText error={s.err} />
          <Actions onCancel={() => setOpen(false)} busy={s.busy} label={tt("Adjust")} />
        </form>
      </Modal>
    </Card>
  );
}

/* ======================= Leave year-end (Configuration → Leave types) ======================= */
type Sum = { code: string; employees: number; carry: number; lapse: number };
/** FR-LEV-011: year-end carry-forward and lapse, previewed before it is committed. */
export function YearEndCard() {
  const qc = useQueryClient();
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [plan, setPlan] = useState<Sum[] | null>(null);
  const [confirm, setConfirm] = useState(false);
  const s = useSubmit();
  const run = (dryRun: boolean) => s.run(async () => {
    const r = await call('/leave/year-end', 'post', { body: { year, dryRun } });
    if (dryRun) setPlan(r.summary);
    else { toast.ok(`Leave year ${year} closed`); setPlan(null); setConfirm(false); qc.invalidateQueries(); }
  });
  const sum = (plan ?? []).reduce((a, p) => ({ carry: a.carry + p.carry, lapse: a.lapse + p.lapse }), { carry: 0, lapse: 0 });
  return (
    <Card className="mt-4" title={tt("Year-end carry-forward")} sub="Preview first. Unused days carry forward up to each type's limit; the rest lapse.">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={tt("Year")} className="w-32"><Input type="number" min={2000} max={2100} value={year} onChange={(e) => { setYear(Number(e.target.value)); setPlan(null); }} /></Field>
        <Button loading={s.busy && !confirm} onClick={() => run(true)}>{tt("Preview")}</Button>
        {plan && plan.length > 0 && <Button variant="danger" onClick={() => setConfirm(true)}>{tt("Close year")} {year}</Button>}
      </div>
      <div className="mt-3"><ErrorText error={s.err} /></div>
      {plan && (plan.length ? (
        <Table head={['Type', 'Employees', 'Carry forward', 'Lapse']}>
          {plan.map((x) => <tr key={x.code}><td className="font-mono font-semibold">{x.code}</td><td className="num">{x.employees}</td><td className="num">{x.carry}</td><td className="num">{x.lapse}</td></tr>)}
          <tr className="font-semibold"><td>{tt("Total")}</td><td /><td className="num">{sum.carry}</td><td className="num">{sum.lapse}</td></tr>
        </Table>
      ) : <Empty text="Nothing to carry forward for this year." />)}
      <Modal open={confirm} onClose={() => setConfirm(false)} title={`Close leave year ${year}?`}>
        <p className="mb-3">{sum.carry} days carry forward and {sum.lapse} days lapse. This cannot be undone.</p>
        <ErrorText error={s.err} />
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setConfirm(false)}>{tt("Cancel")}</Button><Button variant="danger" loading={s.busy} onClick={() => run(false)}>{tt("Close year")}</Button></div>
      </Modal>
    </Card>
  );
}

/* ======================= Salary preview (one structure) ======================= */
type Preview = import('../lib/api-schema').ApiResponse<'/salary-structures/{id}/preview'>;
export function SalaryPreviewButton({ structureId }: { structureId: string }) {
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['ss-preview', structureId], enabled: open, queryFn: () => api<Preview>(`/salary-structures/${structureId}/preview`) });
  const amount = (value: number) => money(value, q.data?.currency);
  const lines = q.data?.lines ?? [];
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>{tt("Preview month")}</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="One full month (no loss of pay)" width="max-w-lg">
        {q.isLoading ? <p className="text-muted">{tt("Calculating…")}</p> : q.error ? <ErrorText error={q.error} /> : q.data && (
          <div className="space-y-3">
            {(['earning', 'deduction', 'employer'] as const).map((k) => {
              const rows = lines.filter((l) => l.kind === k || (k === 'employer' && l.kind === 'employer_contribution'));
              return rows.length > 0 && <div key={k}><h3 className="mb-1 text-xs font-semibold uppercase text-muted">{k === 'employer' ? 'Employer cost' : `${k}s`}</h3>
                {rows.map((l) => <div key={l.code} className="flex justify-between border-b border-line/60 py-1"><span>{l.name}</span><span className="num">{amount(l.amount)}</span></div>)}</div>;
            })}
            <div className="grid grid-cols-2 gap-2 rounded-lg bg-canvas p-3 text-sm">
              <span>{tt("Gross")}</span><span className="num text-end">{amount(q.data.gross)}</span>
              <span>{tt("Deductions")}</span><span className="num text-end">{amount(q.data.deductions)}</span>
              <span className="font-semibold">{tt("Net pay")}</span><span className="num text-end font-semibold">{amount(q.data.net)}</span>
              <span className="text-muted">{tt("Employer cost")}</span><span className="num text-end text-muted">{amount(q.data.employerCost)}</span>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

/* ======================= Team attendance (HR / manager) ======================= */
const DAY_STATUSES = ['present', 'absent', 'half_day', 'on_leave', 'holiday', 'weekly_off', 'on_duty'] as const;
type DayStatus = typeof DAY_STATUSES[number];
type DayRow = { employee: { id: string; code: string; name: string }; date: string; status: DayStatus; firstIn: string | null; lastOut: string | null; workedMinutes: number; isLocked: boolean; version: number };

/** FR-ATT-010/012: daily team view, HR correction, period lock. */
export function TeamAttendance() {
  const can = useCan();
  const qc = useQueryClient();
  const [day, setDay] = useState(today());
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['daily', day, status, page], queryFn: () => api<Paged<DayRow> & { counts: Record<string, number> }>(`/attendance/daily${qs({ date: day, status, page })}`) });
  const [edit, setEdit] = useState<DayRow | null>(null);
  const [f, setF] = useState({ status: '' as DayStatus | '', firstIn: '', lastOut: '', reason: '' });
  const [lock, setLock] = useState(false);
  const [range, setRange] = useState({ from: '', to: '' });
  const s = useSubmit();
  const hr = can('attendance:update', 'all');
  const editLocked = edit && (edit.isLocked || q.data?.items.some((d) => d.employee.id === edit.employee.id && d.date === edit.date && d.isLocked));
  const iso = (d: string, hhmm: string) => hhmm ? new Date(`${d}T${hhmm}:00`).toISOString() : undefined;
  const hhmmOf = (v: string | null) => v ? new Date(v).toTimeString().slice(0, 5) : '';
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!edit || editLocked) return;
    s.run(async () => {
      await call('/attendance/days/{employeeId}/{date}', 'patch', {
        path: { employeeId: edit.employee.id, date: edit.date },
        body: { reason: f.reason, version: edit.version, ...(f.status && f.status !== edit.status && { status: f.status }), ...(f.firstIn && { firstIn: iso(edit.date, f.firstIn) }), ...(f.lastOut && { lastOut: iso(edit.date, f.lastOut) }) },
      });
      toast.ok('Day corrected'); qc.invalidateQueries({ queryKey: ['daily'] }); setEdit(null);
    });
  };
  const doLock = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(async () => {
      const r = await api<{ locked: number }>('/attendance/lock', { method: 'POST', body: range });
      toast.ok(`${r.locked} days locked`); qc.invalidateQueries({ queryKey: ['daily'] }); setLock(false);
    });
  };
  const counts = q.data?.counts ?? {};
  return (
    <>
      <PageHeader title={tt("Team attendance")} actions={hr && <div className="flex gap-2"><DevicePunchImport /><Button onClick={() => { setLock(true); s.reset(); }}>{tt("Lock period")}</Button></div>} />
      <Toolbar>
        <Field label={tt("Date")} className="w-44"><Input type="date" max={today()} value={day} onChange={(e) => { setDay(e.target.value); setPage(1); }} /></Field>
        <Field label={tt("Status")} className="w-44"><Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">{tt("All")}</option>{DAY_STATUSES.map((x) => <option key={x} value={x}>{titleCase(x)}</option>)}</Select></Field>
        <div className="flex flex-wrap items-end gap-2 pb-1">{Object.entries(counts).map(([k, n]) => <Badge key={k}>{titleCase(k)} {n}</Badge>)}</div>
      </Toolbar>
      <Card pad={false}>
        <Table head={['Employee', 'Status', 'In', 'Out', '']} emptyText="No attendance records for this date." empty={q.data?.items.length === 0}>
          {q.data?.items.map((d) => (
            <tr key={d.employee.id}>
              <td><Link to={`/employees/${d.employee.id}`} className="font-semibold hover:underline">{d.employee.name}</Link><div className="text-xs text-muted">{d.employee.code}</div></td>
              <td><Status value={d.status} /></td>
              <td className="num">{d.firstIn ? time(d.firstIn) : '—'}</td>
              <td className="num">{d.lastOut ? time(d.lastOut) : '—'}</td>
              <td className="text-end">{hr && !d.isLocked && <Button size="sm" variant="ghost" onClick={() => { setEdit(d); s.reset(); setF({ status: d.status, firstIn: hhmmOf(d.firstIn), lastOut: hhmmOf(d.lastOut), reason: '' }); }}>{tt("Correct")}</Button>}{d.isLocked && <Badge>{tt("Locked")}</Badge>}</td>
            </tr>
          ))}
        </Table>
        {q.data && <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />}
      </Card>
      <Modal open={!!edit && !editLocked} onClose={() => setEdit(null)} title={`Correct ${edit?.employee.name ?? ''} · ${edit ? date(edit.date) : ''}`}>
        <form onSubmit={save} className="space-y-3">
          <Field label={tt("Status")}><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as DayStatus })}>{DAY_STATUSES.map((x) => <option key={x} value={x}>{titleCase(x)}</option>)}</Select></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tt("First in")}><Input type="time" value={f.firstIn} onChange={(e) => setF({ ...f, firstIn: e.target.value })} /></Field>
            <Field label={tt("Last out")}><Input type="time" value={f.lastOut} onChange={(e) => setF({ ...f, lastOut: e.target.value })} /></Field>
          </div>
          <Field label={tt("Reason")} hint={tt("Recorded in the audit log")}><Input required minLength={5} maxLength={500} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          <ErrorText error={s.err} />
          <Actions onCancel={() => setEdit(null)} busy={s.busy} />
        </form>
      </Modal>
      <Modal open={lock} onClose={() => setLock(false)} title={tt("Lock attendance period")}>
        <form onSubmit={doLock} className="space-y-3">
          <p className="text-muted">{tt("Locked days cannot be punched, regularised or corrected. Payroll processing also locks its month.")}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tt("From")}><Input type="date" required value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
            <Field label={tt("To")}><Input type="date" required min={range.from} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field>
          </div>
          <ErrorText error={s.err} />
          <Actions onCancel={() => setLock(false)} busy={s.busy} label={tt("Lock")} />
        </form>
      </Modal>
    </>
  );
}

/* ======================= HR requests: profile changes, resignations, expiring documents ======================= */
type EmpRef = { id: string; code: string; name: string };
/** N-01, FR-DOC-004: HR queues. */
import { ChecklistWorklist } from './Partials';
export function HrRequests() {
  const can = useCan();
  const tabs = [
    ...(can('employee_sensitive:update', 'team') ? [['profile', tt("Profile changes")]] : []),
    ...(can('employees:update', 'dept') ? [['exits', tt("Resignations")]] : []),
    ...(can('documents:read', 'team') ? [['expiring', tt("Expiring documents")]] : []),
    ...(can('employees:update', 'dept') ? [['checklists', tt("Checklists")]] : []),
  ] as [string, string][];
  const [tab, setTab] = useState(tabs[0]?.[0] ?? 'profile');
  const [status, setStatus] = useState('pending');
  const [days, setDays] = useState(30);
  const [page, setPage] = useState(1);
  const pc = useQuery({ queryKey: ['hr-pcr', status, page], enabled: tab === 'profile', queryFn: () => api<Paged<{ id: string; field: PcField; status: string; createdAt: string; employee: EmpRef }>>(`/profile-change-requests${qs({ status, page })}`) });
  const sep = useQuery({ queryKey: ['hr-sep', status, page], enabled: tab === 'exits', queryFn: () => api<Paged<{ id: string; status: string; lastWorkingDate: string; reason: string; createdAt: string; employee: EmpRef }>>(`/separation-requests${qs({ status, page })}`) });
  const exp = useQuery({ queryKey: ['hr-exp', days, page], enabled: tab === 'expiring', queryFn: () => api<Paged<{ id: string; docType: string; fileName: string; expiryDate: string; employee: EmpRef }>>(`/documents/expiring${qs({ days, page })}`) });
  if (!tabs.length) return <Card>{tt("No access.")}</Card>;
  const who = (e: EmpRef) => <td><Link to={`/employees/${e.id}`} className="font-semibold hover:underline">{e.name}</Link><div className="text-xs text-muted">{e.code}</div></td>;
  const statusFilter = <Field label={tt("Status")} className="w-40"><Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>{['pending', 'approved', 'rejected', 'cancelled'].map((x) => <option key={x} value={x}>{titleCase(x)}</option>)}</Select></Field>;
  const soon = (d: string) => (new Date(d).getTime() - Date.now()) / 86_400_000;
  return (
    <>
      <PageHeader title={tt("HR requests")} sub="Decide pending items from Approvals." />
      <Tabs value={tab} onChange={(t) => { setTab(t); setPage(1); }} items={tabs} />
      {tab === 'profile' && <><Toolbar>{statusFilter}</Toolbar><Card pad={false}>
        <Table head={['Employee', 'Field', 'Requested', 'Status']} emptyText="No profile change requests." empty={pc.data?.items.length === 0}>
          {pc.data?.items.map((r) => <tr key={r.id}>{who(r.employee)}<td className="font-semibold">{PC_FIELDS[r.field] ?? r.field}</td><td>{date(r.createdAt)}</td><td><Status value={r.status} /></td></tr>)}
        </Table>{pc.data && <Pager page={pc.data.page} pageSize={pc.data.pageSize} total={pc.data.total} onPage={setPage} />}</Card></>}
      {tab === 'exits' && <><Toolbar>{statusFilter}</Toolbar><Card pad={false}>
        <Table head={['Employee', 'Last working day', 'Reason', 'Requested', 'Status']} emptyText="No resignations." empty={sep.data?.items.length === 0}>
          {sep.data?.items.map((r) => <tr key={r.id}>{who(r.employee)}<td className="whitespace-nowrap">{date(r.lastWorkingDate)}</td><td className="max-w-xs truncate text-muted">{r.reason}</td><td>{date(r.createdAt)}</td><td><Status value={r.status} /></td></tr>)}
        </Table>{sep.data && <Pager page={sep.data.page} pageSize={sep.data.pageSize} total={sep.data.total} onPage={setPage} />}</Card></>}
      {tab === 'checklists' && <ChecklistWorklist />}
      {tab === 'expiring' && <><Toolbar><Field label={tt("Expiring within")} className="w-40"><Select value={days} onChange={(e) => { setDays(Number(e.target.value)); setPage(1); }}>{[7, 30, 60, 90].map((d) => <option key={d} value={d}>{d} days</option>)}</Select></Field></Toolbar><Card pad={false}>
        <Table head={['Employee', 'Document', 'File', 'Expires']} emptyText="Nothing expiring in this window." empty={exp.data?.items.length === 0}>
          {exp.data?.items.map((d) => <tr key={d.id}>{who(d.employee)}<td className="font-semibold">{titleCase(d.docType)}</td><td className="max-w-xs truncate text-muted">{d.fileName}</td><td>{soon(d.expiryDate) < 0 ? <Badge tone="red">{tt("Expired")} {date(d.expiryDate)}</Badge> : soon(d.expiryDate) < 15 ? <Badge tone="amber">{date(d.expiryDate)}</Badge> : date(d.expiryDate)}</td></tr>)}
        </Table>{exp.data && <Pager page={exp.data.page} pageSize={exp.data.pageSize} total={exp.data.total} onPage={setPage} />}</Card></>}
    </>
  );
}

/* ======================= Team leave calendar ======================= */
type LeaveRow = { id: string; employee: { name: string; code: string }; leaveType: { code: string }; startDate: string; endDate: string; isHalfDay: boolean; totalDays: number; status: string };
/** FR-LEV-010: team leave calendar. */
export function TeamLeaveCalendar() {
  const [month, setMonth] = useState(today().slice(0, 7));
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const from = `${month}-01`, to = `${month}-${String(last).padStart(2, '0')}`;
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['leave-cal', month, page], queryFn: () => api<Paged<LeaveRow>>(`/leave/calendar${qs({ from, to, page })}`) });
  const people = [...new Map((q.data?.items ?? []).map((r) => [r.employee.code, r.employee.name])).entries()];
  const days = Array.from({ length: last }, (_, i) => i + 1);
  const cell = (code: string, d: number) => {
    const ds = `${month}-${String(d).padStart(2, '0')}`;
    return q.data?.items.find((r) => r.employee.code === code && r.startDate <= ds && r.endDate >= ds);
  };
  const wk = (d: number) => [0, 6].includes(new Date(Date.UTC(y, m - 1, d)).getUTCDay());
  return (
    <Card pad={false} className="mt-5" title={tt("Team leave calendar")} action={<Input type="month" className="w-44" value={month} onChange={(e) => { if (e.target.value) { setMonth(e.target.value); setPage(1); } }} />}>
      {q.isLoading ? <p className="p-4 text-muted">{tt("Loading…")}</p> : !people.length ? <Empty text="No team leave this month." /> : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead><tr><th className="sticky start-0 bg-white px-3 py-2 text-start">{tt("Employee")}</th>{days.map((d) => <th key={d} className={`w-7 px-0 py-2 text-center font-medium ${wk(d) ? 'text-muted' : ''}`}>{d}</th>)}</tr></thead>
            <tbody>{people.map(([code, name]) => (
              <tr key={code} className="border-t border-line">
                <td className="sticky start-0 whitespace-nowrap bg-white px-3 py-1.5 font-semibold">{name}</td>
                {days.map((d) => { const r = cell(code, d); return <td key={d} className={`h-7 text-center ${wk(d) ? 'bg-canvas' : ''}`} title={r ? `${r.leaveType.code} · ${titleCase(r.status)}` : ''}>
                  {r && <span className={`inline-block h-4 w-5 rounded-sm text-[10px] leading-4 text-white ${r.status === 'approved' ? 'bg-brand' : 'bg-amber-500'}`}>{r.leaveType.code.slice(0, 2)}</span>}</td>; })}
              </tr>
            ))}</tbody>
          </table>
          <p className="px-3 py-2 text-xs text-muted"><span className="me-1 inline-block size-2.5 rounded-sm bg-brand" />{tt("Approved")} <span className="ms-3 me-1 inline-block size-2.5 rounded-sm bg-amber-500" />{tt("Pending")}</p>
        </div>
      )}
      {q.data && <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />}
    </Card>
  );
}

/* ======================= GST summary for finance (Claims page) ======================= */
type GstRow = { taxType: string | null; itcEligible: boolean; bills: number; taxableValue: number; cgst: number; sgst: number; igst: number; total: number };
/** FR-GST-003: GST input summary for finance. */
export function GstSummary() {
  const [range, setRange] = useState({ from: `${today().slice(0, 7)}-01`, to: today() });
  const q = useQuery({ queryKey: ['gst-sum', range], queryFn: () => api<{ items: GstRow[] }>(`/reimbursements/gst-summary${qs(range)}`) });
  const rows = q.data?.items ?? [];
  const tot = rows.reduce((a, r) => ({ bills: a.bills + r.bills, taxable: a.taxable + r.taxableValue, cgst: a.cgst + r.cgst, sgst: a.sgst + r.sgst, igst: a.igst + r.igst, total: a.total + r.total }), { bills: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 });
  return (
    <Card pad={false} className="mt-5" title={tt("GST input summary")} sub="Approved and paid claims, for GSTR-3B reconciliation." action={
      <div className="flex gap-2"><Input type="date" className="w-40" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /><Input type="date" className="w-40" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></div>}>
      <Table head={['Tax type', 'Credit', 'Bills', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total']} emptyText="No approved claims in this range." empty={q.data && !rows.length}>
        {q.data && <>{rows.map((r, i) => <tr key={i}><td className="font-semibold">{r.taxType ? titleCase(r.taxType) : '—'}</td><td>{r.itcEligible ? <Badge tone="green">{tt("Eligible")}</Badge> : <Badge>{tt("Not eligible")}</Badge>}</td><td className="num">{r.bills}</td><td className="num">{money(r.taxableValue)}</td><td className="num">{money(r.cgst)}</td><td className="num">{money(r.sgst)}</td><td className="num">{money(r.igst)}</td><td className="num font-semibold">{money(r.total)}</td></tr>)}
          {rows.length > 1 && <tr className="font-semibold"><td>{tt("Total")}</td><td /><td className="num">{tot.bills}</td><td className="num">{money(tot.taxable)}</td><td className="num">{money(tot.cgst)}</td><td className="num">{money(tot.sgst)}</td><td className="num">{money(tot.igst)}</td><td className="num">{money(tot.total)}</td></tr>}</>}
      </Table>
    </Card>
  );
}

/* ======================= Anomaly rules (Anomalies page) ======================= */
type RuleRow = { version: number; code: string; params: Record<string, number>; isEnabled: boolean; location: { id: string; name: string } | null };
/** FR-ANO-002: anomaly rule settings. */
export function AnomalyRules() {
  const can = useCan();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['anomaly-rules'], queryFn: () => api<{ defaults: Record<string, Record<string, number>>; items: RuleRow[] }>('/anomaly-rules') });
  const [edit, setEdit] = useState<{ version?: number; code: string; isEnabled: boolean; params: Record<string, string> } | null>(null);
  const s = useSubmit();
  const save = (e: React.FormEvent) => {
    e.preventDefault(); if (!edit) return;
    s.run(async () => {
      await api(`/anomaly-rules/${edit.code}`, { method: 'PUT', body: { version: edit.version, locationId: null, isEnabled: edit.isEnabled, params: Object.fromEntries(Object.entries(edit.params).map(([k, v]) => [k, Number(v)])) } });
      toast.ok('Rule saved'); qc.invalidateQueries({ queryKey: ['anomaly-rules'] }); setEdit(null);
    });
  };
  if (!q.data) return null;
  const rules = Object.entries(q.data.defaults).map(([code, def]) => {
    const o = q.data!.items.find((r) => r.code === code && !r.location);
    return { code, version: o?.version, isEnabled: o?.isEnabled ?? true, params: { ...def, ...(o?.params ?? {}) }, overridden: !!o };
  });
  return (
    <Card pad={false} className="mt-5" title={tt("Rules")} sub="Company-wide settings. Flags never change attendance or pay.">
      <Table head={['Rule', 'Settings', 'Status', '']}>
        {rules.map((r) => (
          <tr key={r.code}>
            <td className="font-semibold">{titleCase(r.code.toLowerCase())}</td>
            <td className="text-label text-muted">{Object.entries(r.params).map(([k, v]) => `${titleCase(k.replace(/([A-Z])/g, '_$1').toLowerCase())}: ${v}`).join(' · ') || '—'}</td>
            <td>{r.isEnabled ? <Badge tone="green">{tt("On")}</Badge> : <Badge>{tt("Off")}</Badge>}{r.overridden && <span className="ms-2 text-xs text-muted">{tt("custom")}</span>}</td>
            <td className="text-end">{can('anomalies:update', 'all') && <Button size="sm" variant="ghost" onClick={() => { s.reset(); setEdit({ version: r.version, code: r.code, isEnabled: r.isEnabled, params: Object.fromEntries(Object.entries(r.params).map(([k, v]) => [k, String(v)])) }); }}>{tt("Edit")}</Button>}</td>
          </tr>
        ))}
      </Table>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit ? titleCase(edit.code.toLowerCase()) : ''}>
        {edit && <form onSubmit={save} className="space-y-3">
          <Field label={tt("Status")}><Select value={edit.isEnabled ? 'on' : 'off'} onChange={(e) => setEdit({ ...edit, isEnabled: e.target.value === 'on' })}><option value="on">{tt("On")}</option><option value="off">{tt("Off")}</option></Select></Field>
          {Object.keys(edit.params).map((k) => <Field key={k} label={titleCase(k.replace(/([A-Z])/g, '_$1').toLowerCase())}><Input required type="number" min={0} max={100000} className="num" value={edit.params[k]} onChange={(e) => setEdit({ ...edit, params: { ...edit.params, [k]: e.target.value } })} /></Field>)}
          <ErrorText error={s.err} />
          <Actions onCancel={() => setEdit(null)} busy={s.busy} />
        </form>}
      </Modal>
    </Card>
  );
}

/* ======================= Letter templates (Configuration) ======================= */
type Tpl = { version?: number; id: string; code: string; name: string; docType: string; body: string; isActive: boolean };
const DOC_KINDS = ['offer_letter', 'appointment_letter', 'experience_letter', 'relieving_letter', 'other'];
/** FR-LET-001/002: letter templates. */
export function LetterTemplates() {
  const can = useCan();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['letter-templates'], queryFn: () => call('/letter-templates', 'get') });
  const [edit, setEdit] = useState<(Omit<Tpl, 'id'> & { isNew?: boolean }) | null>(null);
  const s = useSubmit();
  const save = (e: React.FormEvent) => {
    e.preventDefault(); if (!edit) return;
    s.run(async () => {
      await api(`/letter-templates/${edit.code}`, { method: 'PUT', body: { version: edit.version, name: edit.name, body: edit.body, docType: edit.docType, isActive: edit.isActive } });
      toast.ok('Template saved'); qc.invalidateQueries({ queryKey: ['letter-templates'] }); setEdit(null);
    });
  };
  const editable = can('letters:update', 'all');
  return (
    <Card pad={false} title={tt("Letter templates")} sub="Used to generate offer, appointment and experience letters as PDFs."
      action={editable && <Button size="sm" variant="primary" onClick={() => { s.reset(); setEdit({ code: '', name: '', docType: 'other', body: '', isActive: true, isNew: true }); }}><Plus className="size-3.5" />{tt("New template")}</Button>}>
      <Table head={['Code', 'Name', 'Document type', 'Status', '']} emptyText="No letter templates." empty={q.data?.items.length === 0}>
        {q.data?.items.map((t) => (
          <tr key={t.id}>
            <td className="font-mono text-label">{t.code}</td><td className="font-semibold">{t.name}</td><td>{titleCase(t.docType)}</td>
            <td><Status value={t.isActive ? 'active' : 'inactive'} /></td>
            <td className="text-end">{editable && <Button size="sm" variant="ghost" onClick={() => { s.reset(); setEdit({ ...t }); }}>{tt("Edit")}</Button>}</td>
          </tr>
        ))}
      </Table>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.isNew ? 'New letter template' : `Edit ${edit?.code ?? ''}`} width="max-w-2xl">
        {edit && <form onSubmit={save} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={tt("Code")} hint={tt("lowercase, e.g. offer_v2")}><Input required disabled={!edit.isNew} pattern="[a-z0-9_]{2,40}" className="font-mono" value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} /></Field>
            <Field label={tt("Name")}><Input required maxLength={120} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label={tt("Document type")}><Select value={edit.docType} onChange={(e) => setEdit({ ...edit, docType: e.target.value })}>{DOC_KINDS.map((k) => <option key={k} value={k}>{titleCase(k)}</option>)}</Select></Field>
          </div>
          <Field label={tt("Body")} hint={`Placeholders: ${q.data?.placeholders.map((p) => `{{${p}}}`).join(' ')}`}><Textarea required rows={12} maxLength={20000} className="font-mono text-xs" value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></Field>
          <Field label={tt("Status")}><Select value={edit.isActive ? 'on' : 'off'} onChange={(e) => setEdit({ ...edit, isActive: e.target.value === 'on' })}><option value="on">{tt("Active")}</option><option value="off">{tt("Inactive")}</option></Select></Field>
          <ErrorText error={s.err} />
          <Actions onCancel={() => setEdit(null)} busy={s.busy} />
        </form>}
      </Modal>
    </Card>
  );
}

/* ======================= Payroll: loss-of-pay override ======================= */
/** FR-PAY-005: loss-of-pay override with reason, before finalise. */
export function LopOverrideButton({ runId, employeeId, name, current }: { runId: string; employeeId: string; name: string; current: number }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ lopDays: String(current), reason: '' });
  const s = useSubmit();
  const send = (lopDays: number | null) => s.run(async () => {
    await call('/payroll-runs/{id}/lop', 'put', { path: { id: runId }, body: { employeeId, lopDays, reason: f.reason } });
    toast.ok('Saved. Process the run again to apply it.'); qc.invalidateQueries({ queryKey: ['run', runId] }); setOpen(false);
  });
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => { setOpen(true); s.reset(); setF({ lopDays: String(current), reason: '' }); }}>{tt("LOP")}</Button>
      <Modal open={open} onClose={() => setOpen(false)} title={`Loss of pay · ${name}`}>
        <form onSubmit={(e) => { e.preventDefault(); send(Number(f.lopDays)); }} className="space-y-3">
          <Field label={tt("LOP days")} hint={`From attendance: ${current} · steps of 0.5`}><Input required type="number" min={0} max={31} step="0.5" className="num" value={f.lopDays} onChange={(e) => setF({ ...f, lopDays: e.target.value })} /></Field>
          <Field label={tt("Reason")} hint={tt("Recorded in the audit log")}><Input required minLength={3} maxLength={300} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          <ErrorText error={s.err} />
          <div className="flex justify-between gap-2">
            <Button type="button" variant="ghost" disabled={s.busy || f.reason.length < 3} onClick={() => send(null)}>{tt("Use attendance")}</Button>
            <Actions onCancel={() => setOpen(false)} busy={s.busy} />
          </div>
        </form>
      </Modal>
    </>
  );
}

