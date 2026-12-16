import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { ArrowRight, Check, CalendarOff, Clock3, UserCheck, Users, X } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { hm, time } from '../lib/format';
import { Button, Card, Badge, Status, PageLoader, Empty, Stat } from '../components/ui';
import { PunchButton } from './Attendance';
import { toast } from '../components/toast';

type Dash = {
  date: string;
  me?: { today: { status: string; firstIn: string | null; lastOut: string | null; workedMinutes: number } | null; shift: { name: string; startTime: string; endTime: string } | null; leaveBalances: { code: string; name: string; available: number }[]; notifications: { id: string; title: string }[] };
  pendingApprovals: { id: string; type: string; title: string }[];
  team?: { totalEmployees: number; present: number; onLeave: number; absent: number; onLeaveThisWeek: number };
  openAnomalies?: number;
};

const greet = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };

export default function Dashboard() {
  const me = useAuth((s) => s.me)!;
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dash>('/dashboard') });
  if (isLoading || !data) return <PageLoader />;
  const first = me.employee?.name.split(' ')[0] ?? '';

  const decide = async (id: string, d: 'approve' | 'reject') => {
    try { await api(`/approvals/${id}/${d}`, { method: 'POST', body: {} }); toast.ok(d === 'approve' ? 'Approved' : 'Rejected'); qc.invalidateQueries(); } catch (e) { toast.err(e); }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[24px] font-bold tracking-tight">{greet()}{first && `, ${first}`}</h1>
          <p className="text-muted">{new Date(data.date).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        </div>
      </div>

      {data.me && (
        <div className="grid gap-5 md:grid-cols-[1.15fr_1fr]">
          <div className="flex flex-col justify-between gap-4 rounded-[var(--radius-card)] bg-ink p-5 text-white">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-[12px] text-white/50">Today</div>
                <div className="num mt-1 text-[26px] font-semibold">{data.me.today ? hm(data.me.today.workedMinutes) : '0h 00m'}</div>
                <div className="mt-1 text-[12.5px] text-white/60">
                  {data.me.shift ? `${data.me.shift.name} · ${data.me.shift.startTime}–${data.me.shift.endTime}` : 'No shift assigned'}
                </div>
              </div>
              {data.me.today && <Status value={data.me.today.status} />}
            </div>
            <div className="flex items-center justify-between gap-3">
              <div className="text-[12.5px] text-white/60">In {time(data.me.today?.firstIn)} · Out {time(data.me.today?.lastOut)}</div>
              <PunchButton onDone={() => qc.invalidateQueries({ queryKey: ['dashboard'] })} />
            </div>
          </div>
          <Card title="Leave balance" action={<Link to="/leave" className="text-[12px] font-semibold text-brand-700">Apply</Link>}>
            {data.me.leaveBalances.length ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {data.me.leaveBalances.map((b) => (
                  <div key={b.code} title={b.name} className="rounded-lg bg-canvas px-3.5 py-3 ring-1 ring-line-2">
                    <div className="num text-[24px] font-bold leading-none">{b.available}</div>
                    <div className="mt-2 truncate text-[12px] font-medium text-muted">{b.name.replace(' Leave', '')}</div>
                  </div>
                ))}
              </div>
            ) : <p className="text-muted">No balances yet.</p>}
          </Card>
        </div>
      )}

      {data.team && (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Stat label="Headcount" icon={Users} value={data.team.totalEmployees} />
          <Stat label="Present today" icon={UserCheck} value={data.team.present} accent />
          <Stat label="On leave" icon={CalendarOff} value={data.team.onLeave} sub={`${data.team.onLeaveThisWeek} this week`} />
          <Stat label="Not in yet" icon={Clock3} value={data.team.absent} sub={data.openAnomalies !== undefined ? <Link to="/anomalies" className="font-semibold text-brand-700">{data.openAnomalies} open flags</Link> : undefined} />
        </div>
      )}

      <Card title={<span className="flex items-center gap-2">Waiting for you {data.pendingApprovals.length > 0 && <Badge tone="amber">{data.pendingApprovals.length}</Badge>}</span>}
        action={<Link to="/approvals" className="inline-flex items-center gap-1 text-[12px] font-semibold text-brand-700">All <ArrowRight className="size-3" /></Link>} pad={false}>
        {data.pendingApprovals.length ? data.pendingApprovals.map((a) => (
          <div key={a.id} className="flex items-center gap-3 border-b border-line/70 px-4 py-2.5 last:border-0">
            <Badge>{a.type.replace('_', ' ')}</Badge>
            <span className="min-w-0 flex-1 truncate">{a.title}</span>
            <Button size="sm" variant="primary" onClick={() => decide(a.id, 'approve')}><Check className="size-3.5" />Approve</Button>
            <Button size="sm" variant="ghost" onClick={() => decide(a.id, 'reject')} aria-label="Reject"><X className="size-3.5" /></Button>
          </div>
        )) : <Empty text="Nothing pending." />}
      </Card>
    </div>
  );
}
