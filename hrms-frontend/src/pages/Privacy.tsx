import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { api, download } from '../lib/api';
import { useCan } from '../lib/auth';
import { date, titleCase } from '../lib/format';
import { cx, Button, Textarea, Field, Card, Status, Empty, PageHeader, Table, Modal, ErrorText } from '../components/ui';
import { toast } from '../components/toast';

const LABEL: Record<string, string> = { geo_location: 'Location at check-in', birthday_display: 'Show my birthday to colleagues', photo: 'Profile photo', marketing: 'Company newsletters' };

export default function Privacy() {
  const can = useCan();
  const qc = useQueryClient();
  const c = useQuery({ queryKey: ['consents'], queryFn: () => api<{ noticeVersion: string; items: { purpose: string; granted: boolean; at: string | null }[] }>('/me/consents') });
  const mine = useQuery({ queryKey: ['my-dr'], queryFn: () => api<{ items: { id: string; type: string; status: string; decisionNote: string | null; createdAt: string }[] }>('/me/data-requests') });
  const [erase, setErase] = useState(false);
  const [reason, setReason] = useState('');
  const set = async (purpose: string, granted: boolean) => { try { await api('/me/consents', { method: 'POST', body: { purpose, granted } }); qc.invalidateQueries({ queryKey: ['consents'] }); } catch (e) { toast.err(e); } };
  const ask = async () => { try { await api('/me/data-requests', { method: 'POST', body: { type: 'erasure', ...(reason && { reason }) } }); toast.ok('Request sent to HR'); setErase(false); qc.invalidateQueries({ queryKey: ['my-dr'] }); } catch (e) { toast.err(e); } };

  return (
    <>
      <PageHeader title="Privacy" sub={c.data ? `Notice version ${c.data.noticeVersion}` : undefined} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Consents">
          {c.data?.items.map((i) => (
            <label key={i.purpose} className="flex items-center justify-between border-b border-line/60 py-2.5 last:border-0">
              <span><span className="font-semibold">{LABEL[i.purpose] ?? titleCase(i.purpose)}</span>{i.at && <span className="block text-xs text-muted">changed {date(i.at)}</span>}</span>
              <button type="button" role="switch" aria-checked={i.granted} onClick={() => set(i.purpose, !i.granted)}
                className={cx('relative h-5 w-9 shrink-0 rounded-full transition-colors', i.granted ? 'bg-brand-600' : 'bg-line')}>
                <span className={cx('absolute top-0.5 size-4 rounded-full bg-white shadow transition-all', i.granted ? 'left-4.5' : 'left-0.5')} />
              </button>
            </label>
          ))}
        </Card>
        <Card title="My data">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3"><span>Download a copy of your personal data.</span><Button onClick={() => download('/me/data-export', 'my-data.json').catch(toast.err)}><Download className="size-4" />Download</Button></div>
            <div className="flex flex-wrap items-center justify-between gap-3"><span>Ask for your data to be erased after you leave.</span><Button variant="danger" onClick={() => setErase(true)}>Request erasure</Button></div>
            {mine.data?.items.map((r) => <div key={r.id} className="flex items-center justify-between rounded-md bg-canvas px-3 py-2 text-label"><span>Erasure request · {date(r.createdAt)}{r.decisionNote && ` · ${r.decisionNote}`}</span><Status value={r.status} /></div>)}
          </div>
        </Card>
      </div>
      {can('privacy:update', 'all') && <HrRequests />}
      <Modal open={erase} onClose={() => setErase(false)} title="Request erasure">
        <div className="space-y-3">
          <p className="text-ink-2">Payroll and tax records must be kept for the legal period (8 years after you leave by default). HR will erase the rest once that has passed.</p>
          <Field label="Reason (optional)"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setErase(false)}>Cancel</Button><Button variant="danger" onClick={ask}>Send</Button></div>
        </div>
      </Modal>
    </>
  );
}

type DR = { id: string; status: string; reason: string | null; createdAt: string; eligibleFrom: string | null; employee: { code: string; name: string; status: string } };
function HrRequests() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['dr'], queryFn: () => api<{ items: DR[] }>('/data-requests') });
  const [sel, setSel] = useState<DR | null>(null);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const decide = async (approve: boolean) => {
    if (approve && !window.confirm('This permanently removes personal details and files. Continue?')) return;
    setErr(null);
    try { await api(`/data-requests/${sel!.id}/decide`, { method: 'POST', body: { approve, note } }); toast.ok(approve ? 'Erased' : 'Rejected'); setSel(null); setNote(''); qc.invalidateQueries({ queryKey: ['dr'] }); }
    catch (e) { setErr(e); }
  };
  return (
    <Card pad={false} title="Erasure requests" className="mt-4">
      {data?.items.length ? (
        <Table head={['Employee', 'Requested', 'Can erase from', 'Status', '']}>
          {data.items.map((r) => (
            <tr key={r.id}>
              <td><div className="font-semibold">{r.employee.name}</div><div className="text-xs text-muted">{r.employee.code} · {titleCase(r.employee.status)}</div></td>
              <td>{date(r.createdAt)}</td>
              <td>{r.eligibleFrom ? date(r.eligibleFrom) : <span className="text-muted">after separation</span>}</td>
              <td><Status value={r.status} /></td>
              <td className="text-right">{r.status === 'pending' && <Button size="sm" onClick={() => setSel(r)}>Decide</Button>}</td>
            </tr>
          ))}
        </Table>
      ) : <Empty text="No requests." />}
      <Modal open={!!sel} onClose={() => setSel(null)} title={`Erasure: ${sel?.employee.name ?? ''}`}>
        <div className="space-y-3">
          {sel?.reason && <p className="rounded-md bg-canvas px-3 py-2">{sel.reason}</p>}
          <Field label="Note"><Textarea required value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <ErrorText error={err} />
          <div className="flex justify-end gap-2"><Button disabled={!note} onClick={() => decide(false)}>Reject</Button><Button variant="danger" disabled={!note} onClick={() => decide(true)}>Erase</Button></div>
        </div>
      </Modal>
    </Card>
  );
}
