import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, openFileLink, qs, uploadFile, type Paged } from '../lib/api';
import { useCan } from '../lib/auth';
import { date, inr } from '../lib/format';
import { Button, Input, Select, Field, Card, Status, PageHeader, Table, ErrorText, Pager } from '../components/ui';
import { toast } from '../components/toast';
import { call } from '../lib/api-client';
import { tt } from '../lib/i18n';

type Decl = {
  id: string; taxYear: number; label: string; regime: 'old' | 'new'; prevEmployerIncome: number; prevEmployerTds: number; rentPaidAnnual: number; metroCity: boolean;
  sections: Record<string, number>; status: string; reviewNote: string | null; reviewedAt: string | null; version: number; employee: { id: string; code: string; name: string };
};
type Mine = { declaration: Decl | null; sections: string[]; limits: Record<string, number>; yearLabel: string; annualCertificate: string; currentTaxYear: number };

/** FR-PAY-011 / CR-11: employee tax declaration (regime, earlier employer, rent, deductions); payroll approves. */
export default function TaxDeclaration() {
  const can = useCan();
  const reviewer = can('tax_declarations:approve', 'all');
  const [currentYear] = useState(() => {
    const now = new Date();
    return now.getFullYear() - (now.getMonth() < 3 ? 1 : 0);
  });
  const [year, setYear] = useState(currentYear);
  return (
    <>
      <PageHeader title={tt("Tax declaration")} sub="Payroll uses approved declarations to calculate TDS." />
      <MyDeclaration key={`declaration-${year}`} currentYear={currentYear} year={year} setYear={setYear} />
      <Proofs key={`proofs-${year}`} year={year} />
      {reviewer && <Review />}
    </>
  );
}

function MyDeclaration({ currentYear, year, setYear }: { currentYear: number; year: number; setYear: (year: number) => void }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['decl', year], queryFn: () => api<Mine>(`/me/tax-declarations/${year}`) });
  const d = data?.declaration;
  const empty = { regime: 'new' as 'old' | 'new', prevEmployerIncome: '0', prevEmployerTds: '0', rentPaidAnnual: '0', metroCity: false, sections: {} as Record<string, string> };
  const [f, loadForm] = useState(empty);
  const [draft, setDraft] = useState<{ year: number; version?: number }>();
  const setF = (next: typeof empty) => {
    setDraft(current => current ?? { year, version: d?.version });
    loadForm(next);
  };
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (draft?.year === year) return;
    loadForm(d ? { regime: d.regime, prevEmployerIncome: String(d.prevEmployerIncome), prevEmployerTds: String(d.prevEmployerTds), rentPaidAnnual: String(d.rentPaidAnnual), metroCity: d.metroCity, sections: Object.fromEntries(Object.entries(d.sections).map(([k, v]) => [k, String(v)])) } : empty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year, d?.id, d?.version, draft]);

  const submit = async () => {
    setBusy(true); setErr(null);
    const sections = f.regime === 'old' ? Object.fromEntries(Object.entries(f.sections).filter(([, v]) => Number(v) > 0).map(([k, v]) => [k, Number(v)])) : {};
    try {
      await api(`/me/tax-declarations/${year}`, { method: 'PUT', body: { regime: f.regime, prevEmployerIncome: Number(f.prevEmployerIncome), prevEmployerTds: Number(f.prevEmployerTds), rentPaidAnnual: Number(f.rentPaidAnnual), metroCity: f.metroCity, sections, version: draft ? draft.version : d?.version } });
      toast.ok('Submitted'); setDraft(undefined); qc.invalidateQueries({ queryKey: ['decl'] });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const num = (k: 'prevEmployerIncome' | 'prevEmployerTds' | 'rentPaidAnnual') => ({ value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value }), type: 'number', min: 0, className: 'num' });

  return (
    <Card title={data?.yearLabel ?? 'Tax year'} action={
      <div className="flex flex-wrap items-center gap-2">
        {d && <Status value={d.status} />}
        <Select aria-label={tt("Tax year")} value={year} onChange={(e) => setYear(Number(e.target.value))} className="w-48">
          {[currentYear, currentYear - 1].map((y) => <option key={y} value={y}>{y >= 2026 ? tt("Tax year") : 'FY'} {y}-{String(y + 1).slice(2)}</option>)}
        </Select>
      </div>}>
      {d?.status === 'rejected' && d.reviewNote && <p className="mb-3 text-label text-danger">Returned: {d.reviewNote}</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={tt("Regime")}><Select value={f.regime} onChange={(e) => setF({ ...f, regime: e.target.value as 'old' | 'new' })}><option value="new">{tt("New")}</option><option value="old">{tt("Old")}</option></Select></Field>
        <Field label="Earlier employer salary (₹)" hint={tt("This tax year, if you joined mid-year")}><Input {...num('prevEmployerIncome')} /></Field>
        <Field label="Earlier employer TDS (₹)"><Input {...num('prevEmployerTds')} /></Field>
      </div>
      {f.regime === 'old' && (
        <>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <Field label="Rent paid in the year (₹)" hint={tt("For HRA exemption")}><Input {...num('rentPaidAnnual')} /></Field>
            <Field label={tt("City")}><Select value={f.metroCity ? '1' : '0'} onChange={(e) => setF({ ...f, metroCity: e.target.value === '1' })}><option value="1">Metro (50%)</option><option value="0">Other (40%)</option></Select></Field>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-4">
            {data?.sections.map((k) => (
              <Field key={k} label={k} hint={data.limits[k] < 1e12 ? `Up to ${inr(data.limits[k])}` : 'No limit'}>
                <Input type="number" min={0} className="num" value={f.sections[k] ?? ''} onChange={(e) => setF({ ...f, sections: { ...f.sections, [k]: e.target.value } })} />
              </Field>
            ))}
          </div>
        </>
      )}
      <ErrorText error={err} />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-muted">{d?.reviewedAt ? `Reviewed ${date(d.reviewedAt)}` : 'Proofs may be asked for before approval.'}</span>
        <Button variant="primary" loading={busy} onClick={submit}>{d ? tt("Resubmit") : tt("Submit")}</Button>
      </div>
    </Card>
  );
}

type Proof = { id: string; fileName: string; section: string | null; amount: number | null; createdAt: string; url: string };

/** N-08: proof documents (rent receipts, 80C statements) attached to this year's declaration. */
function Proofs({ year }: { year: number }) {
  const qc = useQueryClient();
  const meta = useQuery({ queryKey: ['decl', year], queryFn: () => api<Mine>(`/me/tax-declarations/${year}`) });
  const list = useQuery({ queryKey: ['decl-proofs', year], queryFn: () => call('/me/tax-declarations/{year}/proofs', 'get', { path: { year: String(year) } }) as Promise<{ items: Proof[] }> });
  const [section, setSection] = useState('80C');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const openProof = async (id: string) => {
    setOpening(id);
    setErr(null);
    try {
      const fresh = await list.refetch({ throwOnError: true });
      const proof = fresh.data?.items.find((p) => p.id === id);
      if (!proof) throw new Error(tt("Proof is no longer available."));
      openFileLink(proof.url);
    } catch (e) { setErr(e); } finally { setOpening(null); }
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setErr(null);
    try {
      await uploadFile(`/me/tax-declarations/${year}/proofs?${new URLSearchParams({ section, amount: amount || '0', fileName: file.name })}`, file);
      toast.ok('Proof uploaded'); setAmount(''); void qc.invalidateQueries({ queryKey: ['decl-proofs', year] });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const sections = [...(meta.data?.sections ?? []), 'HRA', 'PREV_EMPLOYER'];
  return (
    <Card className="mt-4" pad={false} title={tt("Proofs")} action={
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label={tt("Section")} value={section} onChange={(e) => setSection(e.target.value)} className="w-40">
          {sections.map((x) => <option key={x} value={x}>{x === 'PREV_EMPLOYER' ? tt("Earlier employer") : x}</option>)}
        </Select>
        <Input aria-label={tt("Amount")} type="number" min={0} placeholder={tt("Amount")} value={amount} onChange={(e) => setAmount(e.target.value)} className="w-36" />
        <label className={`inline-flex h-9 cursor-pointer items-center rounded-md bg-ink px-3 text-[13px] font-medium text-white ${busy ? 'opacity-50' : ''}`}>
          {busy ? tt("Uploading…") : tt("Upload")}
          <input type="file" accept=".pdf,.jpg,.jpeg,.png" className="sr-only" disabled={busy} onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
      </div>
    }>
      <div className="px-4"><ErrorText error={err} /></div>
      <Table head={['File', 'Section', 'Amount', 'Uploaded']} loading={list.isLoading} empty={!list.data?.items.length} emptyText="No proofs yet">
        {list.data?.items.map((p) => (
          <tr key={p.id}>
            <td data-label={tt("File")}><Button variant="ghost" size="sm" disabled={opening !== null} loading={opening === p.id} onClick={() => void openProof(p.id)}>{p.fileName}</Button></td>
            <td data-label={tt("Section")}>{p.section}</td>
            <td data-label={tt("Amount")} className="num">{p.amount !== null ? inr(p.amount) : '—'}</td>
            <td data-label={tt("Uploaded")}>{date(p.createdAt)}</td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

function Review() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('submitted');
  const [page, setPage] = useState(1);
  const { data } = useQuery({ queryKey: ['decls', status, page], queryFn: () => api<Paged<Decl>>(`/tax-declarations${qs({ status, page })}`) });
  const decide = async (id: string, decision: 'approve' | 'reject') => {
    const note = decision === 'reject' ? window.prompt('Reason') : undefined;
    if (decision === 'reject' && !note) return;
    try { await call('/tax-declarations/{id}/{decision}', 'post', { path: { id, decision }, body: note ? { note } : {} }); qc.invalidateQueries({ queryKey: ['decls'] }); toast.ok(decision === 'approve' ? tt("Approved") : tt("Returned")); } catch (e) { toast.err(e); }
  };
  return (
    <Card className="mt-4" pad={false} title={tt("To review")} action={
      <Select aria-label={tt("Filter by status")} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-48">{['submitted', 'approved', 'rejected'].map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}</Select>}>
      <Table head={['Employee', 'Year', 'Regime', 'Earlier employer', 'Rent', 'Deductions', 'Status', '']} emptyText="No declarations match this status." empty={data?.items.length === 0}>
        {data?.items.map((d) => (
          <tr key={d.id}>
            <td><div className="font-semibold">{d.employee.name}</div><div className="text-xs text-muted">{d.employee.code}</div></td>
            <td>{d.label}</td>
            <td>{d.regime === 'new' ? tt("New") : tt("Old")}</td>
            <td className="num">{inr(d.prevEmployerIncome)} <span className="text-xs text-muted">TDS {inr(d.prevEmployerTds)}</span></td>
            <td className="num">{inr(d.rentPaidAnnual)}</td>
            <td className="num">{inr(Object.values(d.sections).reduce((a, v) => a + Number(v), 0))}</td>
            <td><Status value={d.status} /></td>
            <td className="text-end whitespace-nowrap">{d.status === 'submitted' && <><Button size="sm" variant="ghost" onClick={() => decide(d.id, 'reject')}>{tt("Return")}</Button><Button size="sm" variant="primary" onClick={() => decide(d.id, 'approve')}>{tt("Approve")}</Button></>}</td>
          </tr>
        ))}
      </Table>
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </Card>
  );
}
