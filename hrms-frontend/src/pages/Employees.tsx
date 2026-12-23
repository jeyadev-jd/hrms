import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft, Plus, Search } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useAuth, useCan } from '../lib/auth';
import { useOrg } from '../lib/org';
import { date, inr, titleCase, today } from '../lib/format';
import { Tabs, Toolbar, Button, Input, Select, Field, Card, Status, Skeleton, PageLoader, Empty, PageHeader, Table, Pager, Modal, ErrorText } from '../components/ui';
import { Avatar } from '../layout/Shell';
import { toast } from '../components/toast';
import Payslips from './Payslips';
import { SalaryRevision } from './admin/SalaryEditor';
import { DocumentsTab, ProbationButton } from './Documents';

type Emp = {
  id: string; employeeCode: string; name: string; firstName: string; lastName: string | null; workEmail: string | null; status: string; employmentType: string;
  joiningDate: string; probationEndDate: string | null; lastWorkingDate: string | null;
  department: { id: string; name: string } | null; designation: { id: string; name: string } | null; location: { id: string; name: string } | null; manager: { id: string; name: string } | null;
  user: { email: string; roles: string[] } | null; version: number;
  phone?: string | null; dateOfBirth?: string | null; gender?: string | null; uan?: string | null; esiNumber?: string | null; panNumber?: string | null; aadhaarNumber?: string | null;
};

export default function Employees() {
  const can = useCan();
  const nav = useNavigate();
  const org = useOrg();
  const [q, setQ] = useState('');
  const [deb, setDeb] = useState('');
  const [dept, setDept] = useState('');
  const [status, setStatus] = useState('active');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  useEffect(() => { const t = setTimeout(() => { setDeb(q); setPage(1); }, 250); return () => clearTimeout(t); }, [q]);
  const { data } = useQuery({ queryKey: ['employees', deb, dept, status, page], queryFn: () => api<{ items: Emp[]; total: number; pageSize: number }>(`/employees${qs({ q: deb, departmentId: dept, status, page })}`) });

  return (
    <>
      <PageHeader title="Employees" sub={data ? `${data.total} ${status ? status.replace('_', ' ') + ' ' : ''}${data.total === 1 ? 'employee' : 'employees'}` : undefined} actions={can('employees:create', 'all') && <Button variant="primary" onClick={() => setOpen(true)}><Plus className="size-4" />Add employee</Button>} />
      <Card pad={false}>
        <Toolbar>
          <div className="relative min-w-0 flex-[1_1_14rem]">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search employees" placeholder="Name, employee code or email" className="w-full pl-9" />
          </div>
          <Select aria-label="Department" value={dept} onChange={(e) => { setDept(e.target.value); setPage(1); }} className="w-56"><option value="">All departments</option>{org.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>
          <Select aria-label="Employment status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-44"><option value="">All statuses</option>{['active', 'on_notice', 'inactive', 'terminated'].map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select>
        </Toolbar>
        <Table stackOnMobile head={['Name', 'Code', 'Department', 'Designation', 'Manager', 'Joined', 'Status']} emptyText="No employees match these filters." empty={data?.items.length === 0}>
          {data?.items.map((e) => (
            <tr key={e.id} onClick={() => nav(`/employees/${e.id}`)} className="cursor-pointer">
              <td><div className="flex items-center gap-2.5 sm:min-w-44"><Avatar name={e.name} /><div className="min-w-0"><Link to={`/employees/${e.id}`} onClick={(event) => event.stopPropagation()} className="font-semibold hover:text-brand">{e.name}</Link><div className="text-xs font-normal text-muted">{e.workEmail}</div></div></div></td>
              <td data-label="Code" className="num text-muted">{e.employeeCode}</td>
              <td data-label="Department">{e.department?.name ?? '—'}</td>
              <td data-label="Designation">{e.designation?.name ?? '—'}</td>
              <td data-label="Manager" className="text-muted">{e.manager?.name ?? '—'}</td>
              <td data-label="Joined" className="whitespace-nowrap text-muted">{date(e.joiningDate)}</td>
              <td className="record-status"><Status value={e.status} /></td>
            </tr>
          ))}
        </Table>
        {data && <Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      <NewEmployee open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function NewEmployee({ open, onClose }: { open: boolean; onClose: () => void }) {
  const org = useOrg(open);
  const qc = useQueryClient();
  const nav = useNavigate();
  const blank = { firstName: '', lastName: '', workEmail: '', phone: '', joiningDate: today(), employmentType: 'full_time', departmentId: '', designationId: '', locationId: '', panNumber: '', nationality: '' };
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''));
      if (body.panNumber) body.panNumber = String(body.panNumber).toUpperCase();
      const r = await api<Emp>('/employees', { method: 'POST', idempotent: true, body });
      toast.ok(`${r.employeeCode} created`); qc.invalidateQueries({ queryKey: ['employees'] }); setF(blank); onClose(); nav(`/employees/${r.id}`);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Add employee" width="max-w-lg">
      <form onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="First name"><Input required value={f.firstName} onChange={set('firstName')} /></Field>
        <Field label="Last name"><Input value={f.lastName} onChange={set('lastName')} /></Field>
        <Field label="Work email"><Input type="email" value={f.workEmail} onChange={set('workEmail')} /></Field>
        <Field label="Phone"><Input value={f.phone} onChange={set('phone')} placeholder="+91" /></Field>
        <Field label="Joining date"><Input type="date" required value={f.joiningDate} onChange={set('joiningDate')} /></Field>
        <Field label="Type"><Select value={f.employmentType} onChange={set('employmentType')}>{['full_time', 'part_time', 'contract', 'intern'].map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</Select></Field>
        <Field label="Department"><Select value={f.departmentId} onChange={set('departmentId')}><option value="">—</option>{org.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
        <Field label="Designation"><Select value={f.designationId} onChange={set('designationId')}><option value="">—</option>{org.designations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
        <Field label="Location"><Select value={f.locationId} onChange={set('locationId')}><option value="">—</option>{org.locations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
        <Field label="PAN" hint="India only"><Input value={f.panNumber} onChange={set('panNumber')} maxLength={10} className="font-mono uppercase" /></Field>
        <Field label="Nationality" hint="Country code, e.g. IN, AE"><Input value={f.nationality} onChange={(e) => setF({ ...f, nationality: e.target.value.toUpperCase() })} maxLength={2} className="font-mono uppercase" /></Field>
        <div className="col-span-full"><ErrorText error={err} /></div>
        <div className="col-span-full flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy}>Create</Button></div>
      </form>
    </Modal>
  );
}

type Structure = { id: string; effectiveFrom: string; effectiveTo: string | null; ctcAnnual: number; taxRegime: string; lines: { code: string; name: string; monthly: number }[]; monthlyGross: number };

export function EmployeeDetail({ self }: { self?: boolean }) {
  const params = useParams();
  const me = useAuth((s) => s.me);
  const id = self ? me?.employee?.id : params.id;
  const can = useCan();
  const [tab, setTab] = useState('overview');
  const { data: e } = useQuery({ queryKey: ['employee', id], enabled: !!id, queryFn: () => api<Emp>(`/employees/${id}`) });
  const [revise, setRevise] = useState(false);
  const salary = useQuery({ queryKey: ['salary', id], enabled: !!id && tab === 'salary', queryFn: () => api<{ items: Structure[] }>(`/employees/${id}/salary-structures`) });
  const hist = useQuery({ queryKey: ['history', id], enabled: !!id && tab === 'history', queryFn: () => api<{ items: { field: string; oldValue: unknown; newValue: unknown; effectiveFrom: string }[] }>(`/employees/${id}/history`) });

  if (!id) return <Card>No employee record linked to this login.</Card>;
  if (!e) return <PageLoader />;
  const tabs = [['overview', 'Overview'], ...(can('salary_structures:read') ? [['salary', 'Salary']] : []), ...(can('payslips:read') && (self || can('payslips:read', 'all')) ? [['payslips', 'Payslips']] : []), ...(can('documents:read') ? [['documents', 'Documents']] : []), ['history', 'History']];
  const kv = (rows: [string, React.ReactNode][]) => (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">{rows.map(([k, v]) => <div key={k}><dt className="text-xs text-muted">{k}</dt><dd className="font-medium">{v || '—'}</dd></div>)}</dl>
  );

  return (
    <>
      {!self && <Link to="/employees" className="mb-3 inline-flex items-center gap-1 text-label font-semibold text-muted hover:text-ink"><ArrowLeft className="size-3.5" />Employees</Link>}
      <div className="mb-5 flex flex-wrap items-center gap-4">
        <Avatar name={e.name} size={52} />
        <div className="min-w-0 flex-1 wrap-anywhere">
          <h1 className="page-title">{e.name}</h1>
          <p className="text-muted">{[e.designation?.name, e.department?.name, e.employeeCode].filter(Boolean).join(' · ')}</p>
        </div>
        {!self && can('probation:create', 'team') && <ProbationButton employeeId={e.id} endDate={e.probationEndDate} />}
        <Status value={e.status} />
      </div>
      <Tabs value={tab} onChange={setTab} items={tabs.map(([key, label]) => [key, label])} />

      {tab === 'overview' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Employment">{kv([['Joined', date(e.joiningDate)], ['Type', titleCase(e.employmentType)], ['Probation ends', date(e.probationEndDate)], ['Manager', e.manager?.name], ['Location', e.location?.name], ['Work email', e.workEmail]])}</Card>
          {'phone' in e && <Card title="Personal">{kv([['Phone', e.phone], ['Date of birth', date(e.dateOfBirth)], ['Gender', e.gender], ['PAN', e.panNumber], ['Aadhaar', e.aadhaarNumber], ['UAN', e.uan], ['ESI IP no.', e.esiNumber]])}</Card>}
          {e.user && <Card title="Login">{kv([['Email', e.user.email], ['Roles', e.user.roles.join(', ')]])}</Card>}
        </div>
      )}
      {tab === 'salary' && can('salary_structures:create', 'all') && <div className="mb-3 flex justify-end"><Button size="sm" variant="primary" onClick={() => setRevise(true)}>Revise salary</Button></div>}
      {tab === 'salary' && <SalaryRevision employeeId={id} open={revise} onClose={() => setRevise(false)} />}
      {tab === 'salary' && (salary.data?.items.length ? salary.data.items.map((s) => (
        <Card key={s.id} className="mb-3" title={<span>CTC <span className="num">{inr(s.ctcAnnual)}</span> <span className="font-normal text-muted">/ yr · from {date(s.effectiveFrom)}{s.effectiveTo && ` to ${date(s.effectiveTo)}`} · {s.taxRegime} regime</span></span>}>
          <div className="grid gap-x-8 sm:grid-cols-2">
            {s.lines.map((l) => <div key={l.code} className="flex justify-between border-b border-line/60 py-1.5"><span>{l.name}</span><span className="num">{inr(l.monthly)}</span></div>)}
          </div>
          <div className="mt-2 flex justify-end gap-2 font-semibold">Monthly gross <span className="num">{inr(s.monthlyGross)}</span></div>
        </Card>
      )) : <Card>{salary.isLoading ? <div className="space-y-3"><Skeleton className="w-48" /><Skeleton /><Skeleton className="w-2/3" /></div> : <Empty text="No salary structure." />}</Card>)}
      {tab === 'payslips' && <Payslips employeeId={self ? undefined : id} />}
      {tab === 'documents' && <DocumentsTab employeeId={id} />}
      {tab === 'history' && (
        <Card pad={false}>
          <Table head={['Effective', 'Field', 'From', 'To']} emptyText="No changes to employment details." empty={hist.data?.items.length === 0}>
            {hist.data?.items.map((h, i) => <tr key={i}><td className="whitespace-nowrap">{date(h.effectiveFrom)}</td><td className="font-semibold">{titleCase(h.field)}</td><td className="text-muted">{show(h.oldValue)}</td><td>{show(h.newValue)}</td></tr>)}
          </Table>
        </Card>
      )}
    </>
  );
}

const show = (v: unknown) => v == null ? '—' : typeof v === 'object' ? Object.entries(v as object).map(([k, x]) => `${k}: ${x}`).join(', ') : String(v);
