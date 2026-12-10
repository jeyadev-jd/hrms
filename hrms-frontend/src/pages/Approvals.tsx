import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { api } from '../lib/api';
import { Badge, Button, Card, Empty, Input, PageHeader } from '../components/ui';
import { toast } from '../components/toast';

type P = { id: string; type: string; level: number; title: string; createdAt: string };

export default function Approvals() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['approvals'], queryFn: () => api<{ items: P[] }>('/approvals/pending') });
  const [filter, setFilter] = useState('');
  const [comment, setComment] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const types = [...new Set(data?.items.map((i) => i.type))];
  const items = data?.items.filter((i) => !filter || i.type === filter) ?? [];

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
      <PageHeader title="Approvals" sub={data ? `${data.items.length} waiting` : undefined} />
      {types.length > 1 && (
        <div className="mb-3 flex gap-1.5">
          {['', ...types].map((t) => (
            <button key={t} onClick={() => setFilter(t)} className={`h-7 rounded-full px-3 text-[12.5px] font-semibold ${filter === t ? 'bg-ink text-white' : 'bg-white text-ink-2 ring-1 ring-line'}`}>{t ? t.replace('_', ' ') : 'All'}</button>
          ))}
        </div>
      )}
      <Card pad={false}>
        {isLoading ? <Empty text="Loading…" /> : items.length ? items.map((a) => (
          <div key={a.id} className="flex flex-wrap items-center gap-3 border-b border-line/70 px-4 py-3 last:border-0">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2"><Badge>{a.type.replace('_', ' ')}</Badge>{a.level > 1 && <Badge tone="blue">L{a.level}</Badge>}<span className="text-[12px] text-muted">{new Date(a.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span></div>
              <div className="mt-1 font-semibold">{a.title}</div>
            </div>
            <Input placeholder="Comment" value={comment[a.id] ?? ''} onChange={(e) => setComment({ ...comment, [a.id]: e.target.value })} className="h-8 w-56" />
            <Button size="sm" variant="primary" loading={busy === a.id} onClick={() => decide(a.id, 'approve')}><Check className="size-3.5" />Approve</Button>
            <Button size="sm" variant="danger" disabled={busy === a.id} onClick={() => decide(a.id, 'reject')}><X className="size-3.5" />Reject</Button>
          </div>
        )) : <Empty text="You're all caught up." />}
      </Card>
    </>
  );
}
