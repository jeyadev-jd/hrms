import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { api } from '../lib/api';
import { titleCase } from '../lib/format';
import { Tabs, Button, Input, Card, Badge, Empty, PageHeader } from '../components/ui';
import { toast } from '../components/toast';

type P = { id: string; type: string; level: number; title: string; createdAt: string };

export default function Approvals() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['approvals'], queryFn: () => api<{ items: P[] }>('/approvals/pending') });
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
      await api(`/approvals/${id}/${d}`, { method: 'POST', body: comment[id] ? { comment: comment[id] } : {} });
      toast.ok(d === 'approve' ? 'Approved' : 'Rejected');
      qc.invalidateQueries();
    } catch (e) { toast.err(e); } finally { setBusy(null); }
  };

  return (
    <>
      <PageHeader title="Approvals" sub={data ? `${data.items.length} pending` : undefined} />
      {types.length > 1 && (
        <Tabs value={activeFilter} onChange={setFilter} items={['', ...types].map((t) => [t, t ? titleCase(t) : 'All requests'])} />
      )}
      <Card pad={false}>
        {isLoading ? <Empty text="Loading…" /> : items.length ? items.map((a) => (
          <div key={a.id} className="flex flex-wrap items-center gap-3 border-b border-line/70 px-4 py-3 last:border-0">
            <div className="min-w-0 flex-[1_1_14rem]">
              <div className="flex items-center gap-2"><Badge>{a.type.replace('_', ' ')}</Badge>{a.level > 1 && <Badge tone="blue">L{a.level}</Badge>}<span className="text-xs text-muted">{new Date(a.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span></div>
              <div className="mt-1 font-semibold">{a.title}</div>
            </div>
            <Input aria-label="Approval comment" placeholder="Comment or rejection reason" value={comment[a.id] ?? ''} onChange={(e) => setComment({ ...comment, [a.id]: e.target.value })} className="w-64" />
            <Button variant="primary" loading={busy === a.id} onClick={() => decide(a.id, 'approve')}><Check className="size-3.5" />Approve</Button>
            <Button variant="danger" disabled={busy === a.id} onClick={() => decide(a.id, 'reject')}><X className="size-3.5" />Reject</Button>
          </div>
        )) : <Empty text="No requests awaiting approval." />}
      </Card>
    </>
  );
}
