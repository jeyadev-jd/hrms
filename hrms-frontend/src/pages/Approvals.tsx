import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { titleCase, DL } from '../lib/format';
import { Tabs, Button, Input, Card, Badge, Empty, PageHeader } from '../components/ui';
import { toast } from '../components/toast';
import { useCan } from '../lib/auth';
import { Delegations } from './Delegations';
import { call } from '../lib/api-client';
import { tt } from '../lib/i18n';


export default function Approvals() {
  const can = useCan();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['approvals'], queryFn: () => call('/approvals/pending', 'get') });
  const [filter, setFilter] = useState('');
  const [comment, setComment] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const types = [...new Set(data?.items.map((i) => i.type))];
  const activeFilter = types.includes(filter) ? filter : '';
  const items = data?.items.filter((i) => !activeFilter || i.type === activeFilter) ?? [];

  const decide = async (id: string, d: 'approve' | 'reject') => {
    if (d === 'reject' && !comment[id]?.trim()) return toast.err('Add a reason to reject');
    setBusy(id);
    try {
      await call('/approvals/{id}/{decision}', 'post', { path: { id, decision: d }, body: comment[id] ? { comment: comment[id] } : {} });
      toast.ok(d === 'approve' ? tt("Approved") : tt("Rejected"));
      qc.invalidateQueries();
    } catch (e) { toast.err(e); } finally { setBusy(null); }
  };

  return (
    <>
      <PageHeader title={tt("Approvals")} sub={data ? `${data.items.length}${data.hasMore ? '+' : ''} pending` : undefined} />
      {types.length > 1 && (
        <Tabs value={activeFilter} onChange={setFilter} items={['', ...types].map((t) => [t, t ? titleCase(t) : 'All requests'])} />
      )}
      <Card pad={false}>
        {isLoading ? <Empty text="Loading…" /> : items.length ? items.map((a) => (
          <div key={a.id} className="flex flex-wrap items-center gap-3 border-b border-line/70 px-4 py-3 last:border-0">
            <div className="min-w-0 flex-[1_1_14rem]">
              <div className="flex items-center gap-2"><Badge>{a.type.replace('_', ' ')}</Badge>{a.level > 1 && <Badge tone="blue">L{a.level}</Badge>}<span className="text-xs text-muted">{new Date(a.createdAt).toLocaleDateString(DL, { day: 'numeric', month: 'short' })}</span></div>
              <div className="mt-1 font-semibold">{a.title}</div>
            </div>
            <Input aria-label={tt("Approval comment")} placeholder={tt("Comment or rejection reason")} value={comment[a.id] ?? ''} onChange={(e) => setComment({ ...comment, [a.id]: e.target.value })} className="w-64" />
            <Button variant="primary" loading={busy === a.id} onClick={() => decide(a.id, 'approve')}><Check className="size-3.5" />{tt("Approve")}</Button>
            <Button variant="danger" disabled={busy === a.id} onClick={() => decide(a.id, 'reject')}><X className="size-3.5" />{tt("Reject")}</Button>
          </div>
        )) : <Empty text="No requests awaiting approval." />}
      </Card>
      {can('leave_requests:approve', 'team') && <Delegations />}
    </>
  );
}
