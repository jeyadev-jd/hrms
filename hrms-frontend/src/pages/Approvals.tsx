import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { titleCase, DL } from '../lib/format';
import { Tabs, Button, Input, Card, Badge, Empty, PageHeader, Pager } from '../components/ui';
import { toast } from '../components/toast';
import { useCan } from '../lib/auth';
import { Delegations } from './Delegations';
import { call, type ApiQuery } from '../lib/api-client';
import { tt } from '../lib/i18n';


type ApprovalType = ApiQuery<'/approvals/pending', 'get'>['type'];

// JD-11 / FR-ESS-004: filter the whole worklist, including later pages.
export default function Approvals() {
  const can = useCan();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<ApprovalType>();
  const { data, isLoading } = useQuery({
    queryKey: ['approvals', filter, page],
    queryFn: () => call('/approvals/pending', 'get', { query: { page, pageSize: 20, type: filter } }),
  });
  const [comment, setComment] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const types = data?.types ?? [];
  const items = data?.items ?? [];
  if (data && filter && !types.includes(filter)) {
    setFilter(undefined);
    setPage(1);
  } else if (data && page > 1 && !items.length) {
    setPage(Math.max(1, Math.ceil(data.total / data.pageSize)));
  }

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
      <PageHeader title={tt("Approvals")} sub={data ? `${data.total} ${tt("pending")}` : undefined} />
      {types.length > 1 && (
        <Tabs value={filter ?? ''} onChange={(value) => {
          setFilter((value || undefined) as ApprovalType);
          setPage(1);
        }} items={['', ...types].map((t) => [t, t ? titleCase(t) : 'All requests'])} />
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
        {data && <Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      {can('leave_requests:approve', 'team') && <Delegations />}
    </>
  );
}
