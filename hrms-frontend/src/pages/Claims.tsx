import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Plus, XCircle } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useCan } from '../lib/auth';
import { date, inr, titleCase, today } from '../lib/format';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Pager, Select, Status, Table, Textarea } from '../components/ui';
import { toast } from '../components/toast';

type Claim = {
  id: string; employee: { name: string; code: string }; category: string; billNumber: string; billDate: string; vendorName: string; vendorGstin: string | null;
  taxableValue: number; gstRate: number; taxType: string; cgst: number; sgst: number; igst: number; total: number; itcEligible: boolean; status: string;
};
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
  const cancel = async (id: string) => { try { await api(`/reimbursements/${id}/cancel`, { method: 'POST' }); qc.invalidateQueries({ queryKey: ['claims'] }); toast.ok('Cancelled'); } catch (e) { toast.err(e); } };

  return (
    <>
      <PageHeader title="Claims" sub="Paid with your next salary." actions={can('reimbursements:create') && <Button variant="primary" onClick={() => setOpen(true)}><Plus className="size-4" />New claim</Button>} />
      <Card pad={false} action={
        <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="h-7 w-32 text-[12.5px]">
          <option value="">All</option>{['pending', 'approved', 'paid', 'rejected', 'cancelled'].map((s) => <option key={s}>{s}</option>)}
        </Select>} title="Claims">
        <Table head={[...(others ? ['Employee'] : []), 'Bill', 'Category', 'Taxable', 'GST', 'Total', 'Status', '']} empty={data?.items.length === 0}>
          {data?.items.map((c) => (
            <tr key={c.id}>
              {others && <td><div className="font-semibold">{c.employee.name}</div><div className="text-[12px] text-muted">{c.employee.code}</div></td>}
              <td><div className="font-semibold">{c.vendorName}</div><div className="text-[12px] text-muted">{c.billNumber} · {date(c.billDate)}</div></td>
              <td>{titleCase(c.category)}</td>
              <td className="num">{inr(c.taxableValue)}</td>
              <td className="num whitespace-nowrap">
                {c.gstRate ? <>{inr(c.cgst + c.sgst + c.igst)} <span className="text-[11.5px] text-muted">{c.taxType === 'InterState' ? 'IGST' : 'CGST+SGST'} {c.gstRate}%</span></> : <span className="text-muted">—</span>}
                {c.itcEligible && <span className="ml-1"><Badge tone="green">ITC</Badge></span>}
              </td>
              <td className="num font-semibold">{inr(c.total)}</td>
              <td><Status value={c.status} /></td>
              <td className="text-right">{c.status === 'pending' && !others && <Button size="sm" variant="ghost" onClick={() => cancel(c.id)}>Cancel</Button>}</td>
            </tr>
          ))}
        </Table>
        {data && <Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      <ClaimModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function ClaimModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const blank = { category: 'travel', billNumber: '', billDate: today(), vendorName: '', vendorGstin: '', hsnSac: '', taxableValue: '', gstRate: 0, billedToCompanyGstin: false, description: '' };
  const [f, setF] = useState(blank);
  const [gst, setGst] = useState<{ ok: boolean; reason?: string; state?: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  useEffect(() => {
    if (f.vendorGstin.length !== 15) return setGst(null);
    api<{ ok: boolean; reason?: string; state: string | null }>(`/gst/validate/${f.vendorGstin.toUpperCase()}`).then(setGst).catch(() => setGst(null));
  }, [f.vendorGstin]);

  const tax = useMemo(() => { const t = Number(f.taxableValue) || 0; const g = Math.round(t * f.gstRate) / 100; return { g, total: t + g }; }, [f.taxableValue, f.gstRate]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      await api('/reimbursements', { method: 'POST', idempotent: true, body: {
        category: f.category, billNumber: f.billNumber, billDate: f.billDate, vendorName: f.vendorName, taxableValue: Number(f.taxableValue), gstRate: f.gstRate,
        billedToCompanyGstin: f.billedToCompanyGstin, ...(f.vendorGstin && { vendorGstin: f.vendorGstin.toUpperCase() }), ...(f.hsnSac && { hsnSac: f.hsnSac }), ...(f.description && { description: f.description }),
      } });
      toast.ok('Claim submitted'); qc.invalidateQueries({ queryKey: ['claims'] }); setF(blank); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  return (
    <Modal open={open} onClose={onClose} title="New claim" width="max-w-lg">
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category"><Select value={f.category} onChange={set('category')}>{CATS.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}</Select></Field>
          <Field label="Bill date"><Input type="date" max={today()} required value={f.billDate} onChange={set('billDate')} /></Field>
          <Field label="Vendor"><Input required value={f.vendorName} onChange={set('vendorName')} /></Field>
          <Field label="Bill no."><Input required value={f.billNumber} onChange={set('billNumber')} /></Field>
        </div>
        <Field label="Vendor GSTIN" hint="Needed to claim GST" error={gst && !gst.ok ? `Invalid (${gst.reason})` : undefined}>
          <div className="relative">
            <Input value={f.vendorGstin} maxLength={15} onChange={(e) => setF({ ...f, vendorGstin: e.target.value.toUpperCase(), gstRate: e.target.value ? f.gstRate : 0 })} className="font-mono uppercase" placeholder="33AAAAA0000A1Z5" />
            {gst && <span className="absolute right-2.5 top-1/2 flex -translate-y-1/2 items-center gap-1 text-[12px]">{gst.ok ? <><CheckCircle2 className="size-4 text-brand-600" />{gst.state}</> : <XCircle className="size-4 text-danger" />}</span>}
          </div>
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Taxable value (₹)"><Input type="number" min="1" step="0.01" required value={f.taxableValue} onChange={set('taxableValue')} className="num" /></Field>
          <Field label="GST %"><Select value={f.gstRate} disabled={!gst?.ok} onChange={(e) => setF({ ...f, gstRate: Number(e.target.value) })}>{RATES.map((r) => <option key={r} value={r}>{r}%</option>)}</Select></Field>
          <Field label="HSN/SAC"><Input value={f.hsnSac} onChange={set('hsnSac')} inputMode="numeric" maxLength={8} /></Field>
        </div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={f.billedToCompanyGstin} onChange={(e) => setF({ ...f, billedToCompanyGstin: e.target.checked })} className="size-4 accent-brand-600" />Bill is in company's GSTIN</label>
        <Field label="Note"><Textarea value={f.description} onChange={set('description')} className="min-h-[52px]" /></Field>
        <div className="flex items-center justify-between rounded-md bg-canvas px-3 py-2">
          <span className="text-muted">GST {inr(tax.g)}</span>
          <span className="num font-semibold">Total {inr(tax.total)}</span>
        </div>
        <ErrorText error={err} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy}>Submit</Button></div>
      </form>
    </Modal>
  );
}
