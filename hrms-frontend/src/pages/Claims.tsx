import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Plus, XCircle } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useCan } from '../lib/auth';
import { date, inr, money, titleCase, today } from '../lib/format';
import { Button, Input, Select, Textarea, Field, Card, Badge, Status, PageHeader, Table, Pager, Modal, ErrorText } from '../components/ui';
import { toast } from '../components/toast';
import { GstSummary } from './HrExtras';
import { call } from '../lib/api-client';
import { tt } from '../lib/i18n';

type Claim = {
  id: string; employee: { name: string; code: string }; category: string; billNumber: string; billDate: string; vendorName: string; vendorGstin: string | null;
  taxableValue: number; gstRate: number; taxType: string; cgst: number; sgst: number; igst: number; total: number; itcEligible: boolean; status: string;
  supplyKind: string; buyerGstin: string | null; itcReason: string | null;
  taxKind: string; vendorTaxId: string | null; taxLines: { code: string; rate: number; amount: number }[]; currency: string;
};
type Juris = { pack: string; currency: string; claimTax: { kind: string; label: string; rates: number[] } | null };
const taxOf = (c: Claim) => c.taxKind === 'gst' ? { amount: c.cgst + c.sgst + c.igst, rate: c.gstRate, label: c.taxType === 'InterState' ? 'IGST' : 'CGST+SGST' } : { amount: c.taxLines[0]?.amount ?? 0, rate: c.taxLines[0]?.rate ?? 0, label: c.taxKind.toUpperCase() };
const KINDS = [['service', tt("Service")], ['goods', tt("Goods")], ['hotel', tt("Hotel stay")], ['restaurant', tt("Restaurant")]] as const;
const kindFor = (cat: string) => (cat === 'lodging' ? 'hotel' : cat === 'food' ? 'restaurant' : 'service');
const CATS = ['travel', 'local_conveyance', 'food', 'lodging', 'internet', 'mobile', 'medical', 'fuel', 'other'];
const RATES = [0, 5, 12, 18, 28];

export default function Claims() {
  const can = useCan();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const { data } = useQuery({ queryKey: ['claims', page, status], queryFn: () => api<{ items: Claim[]; total: number; pageSize: number }>(`/reimbursements${qs({ page, status })}`) });
  const others = can('reimbursements:read', 'team');
  const juris = useQuery({ queryKey: ['me-jurisdiction'], queryFn: () => call('/me/jurisdiction', 'get') });
  const finance = can('reimbursements:update', 'all'); // CR-07: finance owns the credit flag
  const itc = async (id: string, eligible: boolean) => { try { await call('/reimbursements/{id}/itc', 'post', { path: { id }, body: { eligible } }); qc.invalidateQueries({ queryKey: ['claims'] }); toast.ok(eligible ? tt("Credit claimed") : tt("Credit not claimed")); } catch (e) { toast.err(e); } };
  const cancel = async (id: string) => { try { await call('/reimbursements/{id}/cancel', 'post', { path: { id } }); qc.invalidateQueries({ queryKey: ['claims'] }); toast.ok('Cancelled'); } catch (e) { toast.err(e); } };

  return (
    <>
      <PageHeader title={tt("Expense claims")} sub="Approved claims are paid with your salary." actions={can('reimbursements:create') && <Button variant="primary" onClick={() => setOpen(true)}><Plus className="size-4" />{tt("New claim")}</Button>} />
      <Card pad={false} action={
        <Select aria-label={tt("Filter by status")} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-48">
          <option value="">{tt("All statuses")}</option>{['pending', 'approved', 'paid', 'rejected', 'cancelled'].map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
        </Select>} title={tt("Expense claims")}>
        <Table head={[...(others ? ['Employee'] : []), 'Bill', 'Category', 'Taxable', 'Tax', 'Total', 'Status', '']} emptyText="No expense claims match this status." empty={data?.items.length === 0}>
          {data?.items.map((c) => (
            <tr key={c.id}>
              {others && <td><div className="font-semibold">{c.employee.name}</div><div className="text-xs text-muted">{c.employee.code}</div></td>}
              <td><div className="font-semibold">{c.vendorName}</div><div className="text-xs text-muted">{c.billNumber} · {date(c.billDate)}</div></td>
              <td>{titleCase(c.category)}</td>
              <td className="num">{money(c.taxableValue, c.currency)}</td>
              <td className="num whitespace-nowrap">
                {taxOf(c).rate ? <>{money(taxOf(c).amount, c.currency)} <span className="text-xs text-muted">{taxOf(c).label} {taxOf(c).rate}%</span></> : <span className="text-muted">—</span>}
                {c.itcEligible ? <span className="ms-1"><Badge tone="green">{c.taxKind === 'gst' ? 'ITC' : 'Recoverable'}</Badge></span> : taxOf(c).rate > 0 && c.itcReason && <div className="text-xs text-muted" title={c.itcReason}>Not recovered: {c.itcReason}</div>}
              </td>
              <td className="num font-semibold">{money(c.total, c.currency)}</td>
              <td><Status value={c.status} /></td>
              <td className="text-end whitespace-nowrap">
                {c.status === 'pending' && !others && <Button size="sm" variant="ghost" onClick={() => cancel(c.id)}>{tt("Cancel")}</Button>}
                {finance && taxOf(c).rate > 0 && ['pending', 'approved'].includes(c.status) && (c.itcEligible
                  ? <Button size="sm" variant="ghost" onClick={() => itc(c.id, false)}>{tt("Drop ITC")}</Button>
                  : <Button size="sm" variant="ghost" onClick={() => itc(c.id, true)}>{tt("Claim ITC")}</Button>)}
              </td>
            </tr>
          ))}
        </Table>
        {data && <Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      {juris.data?.claimTax && juris.data.claimTax.kind !== 'gst'
        ? <PackTaxClaimModal open={open} onClose={() => setOpen(false)} j={juris.data} />
        : <ClaimModal open={open} onClose={() => setOpen(false)} />}
      {can('reimbursements:export', 'all') && <GstSummary />}
    </>
  );
}

function ClaimModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const blank = { category: 'travel', supplyKind: 'service', billNumber: '', billDate: today(), vendorName: '', vendorGstin: '', buyerGstin: '', hsnSac: '', taxableValue: '', gstRate: 0, description: '' };
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  // The result belongs only to the GSTIN that was submitted for validation.
  const gstin = f.vendorGstin.trim().toUpperCase();
  const { data: gst } = useQuery({
    queryKey: ['gstin-validation', gstin],
    enabled: open && /^[A-Z0-9]{15}$/.test(gstin),
    queryFn: () => call('/gst/validate/{gstin}', 'get', { path: { gstin } }) as Promise<{ ok: boolean; reason?: string; state: string | null }>,
  });

  const tax = useMemo(() => { const t = Number(f.taxableValue) || 0; const g = Math.round(t * f.gstRate) / 100; return { g, total: t + g }; }, [f.taxableValue, f.gstRate]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      await api('/reimbursements', { method: 'POST', idempotent: true, body: {
        category: f.category, billNumber: f.billNumber, billDate: f.billDate, vendorName: f.vendorName, taxableValue: Number(f.taxableValue), gstRate: f.gstRate,
        supplyKind: f.supplyKind, ...(f.buyerGstin && { buyerGstin: f.buyerGstin.toUpperCase() }), ...(f.vendorGstin && { vendorGstin: f.vendorGstin.toUpperCase() }), ...(f.hsnSac && { hsnSac: f.hsnSac }), ...(f.description && { description: f.description }),
      } });
      toast.ok('Claim submitted'); qc.invalidateQueries({ queryKey: ['claims'] }); setF(blank); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  return (
    <Modal open={open} onClose={onClose} title={tt("New claim")} width="max-w-lg">
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={tt("Category")}><Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value, supplyKind: kindFor(e.target.value) })}>{CATS.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}</Select></Field>
          <Field label={tt("Supply")} hint={f.supplyKind === 'hotel' || f.supplyKind === 'restaurant' ? tt("Taxed in the state of the property") : undefined}><Select value={f.supplyKind} onChange={set('supplyKind')}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          <Field label={tt("Bill date")}><Input type="date" max={today()} required value={f.billDate} onChange={set('billDate')} /></Field>
          <Field label={tt("Vendor")}><Input required value={f.vendorName} onChange={set('vendorName')} /></Field>
          <Field label={tt("Bill no.")}><Input required value={f.billNumber} onChange={set('billNumber')} /></Field>
        </div>
        <Field label={tt("Vendor GSTIN")} hint={tt("Needed to claim GST")} error={gst && !gst.ok ? `Invalid (${gst.reason})` : undefined}>
          <div className="relative">
            <Input value={f.vendorGstin} maxLength={15} onChange={(e) => setF({ ...f, vendorGstin: e.target.value.toUpperCase(), gstRate: 0 })} className="font-mono uppercase" placeholder={tt("33AAAAA0000A1Z5")} />
            {gst && <span className="absolute end-2.5 top-1/2 flex -translate-y-1/2 items-center gap-1 text-xs">{gst.ok ? <><CheckCircle2 className="size-4 text-brand-600" />{gst.state}</> : <XCircle className="size-4 text-danger" />}</span>}
          </div>
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Taxable value (₹)"><Input type="number" min="1" step="0.01" required value={f.taxableValue} onChange={set('taxableValue')} className="num" /></Field>
          <Field label={tt("GST %")}><Select value={f.gstRate} disabled={!gst?.ok} onChange={(e) => setF({ ...f, gstRate: Number(e.target.value) })}>{RATES.map((r) => <option key={r} value={r}>{r}%</option>)}</Select></Field>
          <Field label={tt("HSN/SAC")}><Input value={f.hsnSac} onChange={set('hsnSac')} inputMode="numeric" maxLength={8} /></Field>
        </div>
        <Field label={tt("Company GSTIN on the bill")} hint={tt("Leave empty if the bill has none")}><Input value={f.buyerGstin} maxLength={15} onChange={(e) => setF({ ...f, buyerGstin: e.target.value.toUpperCase() })} className="font-mono uppercase" /></Field>
        <Field label={tt("Note")}><Textarea value={f.description} onChange={set('description')} className="min-h-13" /></Field>
        <div className="flex items-center justify-between rounded-md bg-canvas px-3 py-2">
          <span className="text-muted">GST {inr(tax.g)}</span>
          <span className="num font-semibold">{tt("Total")} {inr(tax.total)}</span>
        </div>
        <ErrorText error={err} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>{tt("Cancel")}</Button><Button variant="primary" loading={busy}>{tt("Submit")}</Button></div>
      </form>
    </Modal>
  );
}

/** FR-CLM-001: claim for a non-GST pack (UAE VAT ...): supplier tax id and the tax printed on the bill. */
function PackTaxClaimModal({ open, onClose, j }: { open: boolean; onClose: () => void; j: Juris }) {
  const qc = useQueryClient();
  const ct = j.claimTax!;
  const blank = { category: 'travel', billNumber: '', billDate: today(), vendorName: '', vendorTaxId: '', taxableValue: '', taxRate: 0, printed: '', description: '' };
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const t = Number(f.taxableValue) || 0;
  const tax = f.printed !== '' ? Number(f.printed) : Math.round(t * f.taxRate) / 100;
  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      await api('/reimbursements', { method: 'POST', idempotent: true, body: {
        category: f.category, billNumber: f.billNumber, billDate: f.billDate, vendorName: f.vendorName, taxableValue: t, taxRate: f.taxRate,
        ...(f.vendorTaxId && { vendorTaxId: f.vendorTaxId }), ...(f.printed !== '' && { printedTaxAmount: Number(f.printed) }), ...(f.description && { description: f.description }),
      } });
      toast.ok('Claim submitted'); qc.invalidateQueries({ queryKey: ['claims'] }); setF(blank); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={tt("New claim")} width="max-w-lg">
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={tt("Category")}><Select value={f.category} onChange={set('category')}>{CATS.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}</Select></Field>
          <Field label={tt("Bill date")}><Input type="date" max={today()} required value={f.billDate} onChange={set('billDate')} /></Field>
          <Field label={tt("Vendor")}><Input required value={f.vendorName} onChange={set('vendorName')} /></Field>
          <Field label={tt("Bill no.")}><Input required value={f.billNumber} onChange={set('billNumber')} /></Field>
        </div>
        <Field label={`Supplier ${ct.kind === 'vat' ? 'TRN' : 'tax ID'}`} hint={`Needed to claim ${ct.label}`}><Input value={f.vendorTaxId} maxLength={20} onChange={(e) => setF({ ...f, vendorTaxId: e.target.value.replace(/\s/g, ''), taxRate: e.target.value ? f.taxRate : 0 })} className="font-mono" placeholder={tt("100XXXXXXXXXXXX")} /></Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label={`Amount (${j.currency})`}><Input type="number" min="1" step="0.01" required value={f.taxableValue} onChange={set('taxableValue')} className="num" /></Field>
          <Field label={`${ct.label} %`}><Select value={f.taxRate} disabled={!f.vendorTaxId} onChange={(e) => setF({ ...f, taxRate: Number(e.target.value) })}>{ct.rates.map((r) => <option key={r} value={r}>{r}%</option>)}</Select></Field>
          <Field label={`${ct.label} on bill`}><Input type="number" min="0" step="0.01" value={f.printed} onChange={set('printed')} className="num" placeholder={String(Math.round(t * f.taxRate) / 100)} /></Field>
        </div>
        <Field label={tt("Note")}><Textarea value={f.description} onChange={set('description')} className="min-h-13" /></Field>
        <div className="flex items-center justify-between rounded-md bg-canvas px-3 py-2">
          <span className="text-muted">{ct.label} {money(tax, j.currency)}</span>
          <span className="num font-semibold">{tt("Total")} {money(t + tax, j.currency)}</span>
        </div>
        <ErrorText error={err} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>{tt("Cancel")}</Button><Button variant="primary" loading={busy}>{tt("Submit")}</Button></div>
      </form>
    </Modal>
  );
}
