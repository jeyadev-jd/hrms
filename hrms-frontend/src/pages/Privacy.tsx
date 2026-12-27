import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { api, download } from '../lib/api';
import { call, type ApiResponse } from '../lib/api-client';
import { useCan } from '../lib/auth';
import { date, titleCase } from '../lib/format';
import { cx, Button, Textarea, Field, Card, Status, Empty, PageHeader, Table, Modal, ErrorText, Pager, Badge } from '../components/ui';
import { toast } from '../components/toast';
import { BreachRegister } from './NotBuiltBatch1';
import { tt } from '../lib/i18n';

const LABEL: Record<string, string> = { geo_location: 'Location at check-in', birthday_display: 'Show my birthday to colleagues', photo: 'Profile photo', marketing: 'Company newsletters' };

export default function Privacy() {
  const can = useCan();
  const qc = useQueryClient();
  const c = useQuery({ queryKey: ['consents'], queryFn: () => api<{ noticeVersion: string; items: { purpose: string; granted: boolean; at: string | null }[] }>('/me/consents') });
  const mine = useQuery({ queryKey: ['my-dr'], queryFn: () => api<{ items: { id: string; type: string; status: string; decisionNote: string | null; createdAt: string }[] }>('/me/data-requests') });
  const [erase, setErase] = useState(false);
  const [reason, setReason] = useState('');
  const set = async (purpose: string, granted: boolean) => { try { await api('/me/consents', { method: 'POST', body: { purpose, granted } }); qc.invalidateQueries({ queryKey: ['consents'] }); } catch (e) { toast.err(e); } };
  const ask = async () => { try { await call('/me/data-requests', 'post', { body: { type: 'erasure', ...(reason && { reason }) } }); toast.ok('Request sent to HR'); setErase(false); qc.invalidateQueries({ queryKey: ['my-dr'] }); } catch (e) { toast.err(e); } };

  return (
    <>
      <PageHeader title={tt("Privacy")} sub={c.data ? `Notice version ${c.data.noticeVersion}` : undefined} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={tt("Consents")}>
          {c.data?.items.map((i) => (
            <label key={i.purpose} className="flex items-center justify-between border-b border-line/60 py-2.5 last:border-0">
              <span><span className="font-semibold">{tt(LABEL[i.purpose] ?? titleCase(i.purpose))}</span>{i.at && <span className="block text-xs text-muted">changed {date(i.at)}</span>}</span>
              <button type="button" role="switch" aria-checked={i.granted} onClick={() => set(i.purpose, !i.granted)}
                className={cx('relative h-5 w-9 shrink-0 rounded-full transition-colors', i.granted ? 'bg-brand-600' : 'bg-line')}>
                <span className={cx('absolute top-0.5 size-4 rounded-full bg-white shadow transition-all', i.granted ? 'start-4.5' : 'start-0.5')} />
              </button>
            </label>
          ))}
        </Card>
        <Card title={tt("My data")}>
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3"><span>{tt("Download a copy of your personal data.")}</span><Button onClick={() => download('/me/data-export', 'my-data.json').catch(toast.err)}><Download className="size-4" />{tt("Download")}</Button></div>
            <div className="flex flex-wrap items-center justify-between gap-3"><span>{tt("Ask for your data to be erased after you leave.")}</span><Button variant="danger" onClick={() => setErase(true)}>{tt("Request erasure")}</Button></div>
            {mine.data?.items.map((r) => <div key={r.id} className="flex items-center justify-between rounded-md bg-canvas px-3 py-2 text-label"><span>{tt("Erasure request ·")} {date(r.createdAt)}{r.decisionNote && ` · ${r.decisionNote}`}</span><Status value={r.status} /></div>)}
          </div>
        </Card>
      </div>
      {can('privacy:read', 'all') && <RetentionCard />}
      {can('privacy:update', 'all') && <HrRequests />}
      {can('privacy:update', 'all') && <BreachRegister />}
      <Modal open={erase} onClose={() => setErase(false)} title={tt("Request erasure")}>
        <div className="space-y-3">
          <p className="text-ink-2">Payroll and tax records must be kept for the legal period (8 years after you leave by default). HR will erase the rest once that has passed.</p>
          <Field label="Reason (optional)"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setErase(false)}>{tt("Cancel")}</Button><Button variant="danger" onClick={ask}>{tt("Send")}</Button></div>
        </div>
      </Modal>
    </>
  );
}

type DR = ApiResponse<'/data-requests'>['items'][number];

/** S-08: retention minimums per country pack; the company setting can only lengthen them. */
function RetentionCard() {
  const { data } = useQuery({ queryKey: ['retention'], queryFn: () => call('/privacy/retention', 'get') });
  return (
    <Card pad={false} title={tt("How long records are kept")} className="mt-4">
      <Table head={['Country pack', 'Employee file', 'Payroll & tax', 'Kept for', 'Breach notice', 'Law', 'Checked']} empty={data?.packs.length === 0} emptyText="No packs.">
        {data?.packs.map((p) => (
          <tr key={p.pack}>
            <td><div className="font-semibold">{p.name}</div><div className="text-xs text-muted">{p.pack} · v{p.version}</div></td>
            <td className="num">{p.employeeRecordYears} yrs</td>
            <td className="num">{p.payrollYears} yrs</td>
            <td className="num font-semibold">{p.effectiveEmployeeRecordYears} yrs</td>
            <td className="num">{p.breachNotifyHours ? `${p.breachNotifyHours} h` : '—'}</td>
            <td className="max-w-md text-xs text-muted">{p.sources.join(' · ')}</td>
            <td>{p.verified ? <Badge tone="green">{tt("Signed off")}</Badge> : <Badge tone="amber">{tt("Needs legal check")}</Badge>}</td>
          </tr>
        ))}
      </Table>
      <p className="border-t border-line px-5 py-3 text-xs text-muted">{tt("Kept for = longest of the pack minimums and the company setting (Settings → Retention). Erasure is refused before this date.")}</p>
    </Card>
  );
}
function HrRequests() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const { data } = useQuery({ queryKey: ['dr', page], queryFn: () => call('/data-requests', 'get', { query: { page } }) });
  const [sel, setSel] = useState<DR | null>(null);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const decide = async (approve: boolean) => {
    if (approve && !window.confirm('This permanently removes personal details and files. Continue?')) return;
    setErr(null);
    try { await call('/data-requests/{id}/decide', 'post', { path: { id: sel!.id }, body: { approve, note } }); toast.ok(approve ? tt("Erased") : tt("Rejected")); setSel(null); setNote(''); qc.invalidateQueries({ queryKey: ['dr'] }); }
    catch (e) { setErr(e); }
  };
  return (
    <Card pad={false} title={tt("Erasure requests")} className="mt-4">
      {data?.items.length ? (<>
        <Table head={['Employee', 'Requested', 'Can erase from', 'Status', '']}>
          {data.items.map((r) => (
            <tr key={r.id}>
              <td><div className="font-semibold">{r.employee.name}</div><div className="text-xs text-muted">{r.employee.code} · {titleCase(r.employee.status)}</div></td>
              <td>{date(r.createdAt)}</td>
              <td>{typeof r.eligibleFrom === "string" ? date(r.eligibleFrom) : <span className="text-muted">{tt("after separation")}</span>}<div className="text-xs text-muted">{r.pack} · {r.retentionYears} yrs</div></td>
              <td><Status value={r.status} /></td>
              <td className="text-end">{r.status === 'pending' && <Button size="sm" onClick={() => setSel(r)}>{tt("Decide")}</Button>}</td>
            </tr>
          ))}
        </Table>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
      </>) : <Empty text="No requests." />}
      <Modal open={!!sel} onClose={() => setSel(null)} title={`Erasure: ${sel?.employee.name ?? ''}`}>
        <div className="space-y-3">
          {sel?.reason && <p className="rounded-md bg-canvas px-3 py-2">{sel.reason}</p>}
          <Field label={tt("Note")}><Textarea required value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <ErrorText error={err} />
          <div className="flex justify-end gap-2"><Button disabled={!note} onClick={() => decide(false)}>{tt("Reject")}</Button><Button variant="danger" disabled={!note} onClick={() => decide(true)}>{tt("Erase")}</Button></div>
        </div>
      </Modal>
    </Card>
  );
}
