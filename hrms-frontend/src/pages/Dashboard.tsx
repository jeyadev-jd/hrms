import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { ArrowRight, Check, CalendarOff, Clock3, UserCheck, Users, X } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { hm, time, DL } from '../lib/format';
import { Button, Card, Badge, Status, PageLoader, Empty, Stat, PageHeader, Modal, Field, Textarea, ErrorText } from '../components/ui';
import { PunchButton } from './Attendance';
import { toast } from '../components/toast';
import { call } from '../lib/api-client';
import { tt } from '../lib/i18n';

type Dash = {
  date: string;
  me?: { today: { status: string; firstIn: string | null; lastOut: string | null; workedMinutes: number } | null; shift: { name: string; startTime: string; endTime: string } | null; leaveBalances: { code: string; name: string; available: number }[]; notifications: { id: string; title: string }[] };
  pendingApprovals: { id: string; type: string; title: string }[];
  team?: { totalEmployees: number; present: number; onLeave: number; absent: number; onLeaveThisWeek: number };
  openAnomalies?: number;
};

const greet = () => { const h = new Date().getHours(); return h < 12 ? tt("Good morning") : h < 17 ? tt("Good afternoon") : tt("Good evening"); };

import { MyInterviews } from './Talent';
import { Celebrations } from './Partials';
export default function Dashboard() {
  const me = useAuth((s) => s.me)!;
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dash>('/dashboard') });
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  if (isLoading || !data) return <PageLoader />;
  const first = me.employee?.name.split(' ')[0] ?? '';

  // C-02: rejection requires a comment.
  const decide = async (id: string, d: 'approve' | 'reject') => {
    if (busy || (d === 'reject' && !comment.trim())) return;
    setBusy(id);
    setError(null);
    try {
      await call('/approvals/{id}/{decision}', 'post', { path: { id, decision: d }, body: d === 'reject' ? { comment: comment.trim() } : {} });
      if (d === 'reject') setRejectId(null);
      toast.ok(d === 'approve' ? tt("Approved") : tt("Rejected"));
      void qc.invalidateQueries();
    } catch (e) {
      if (d === 'reject') setError(e);
      else toast.err(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title={first ? `${greet()}, ${first}` : greet()}
        sub={new Date(data.date).toLocaleDateString(DL, { weekday: 'long', day: 'numeric', month: 'long' })} />

      {data.me && (
        <div className="grid gap-5 md:grid-cols-2">
          <Card pad={false} className="flex flex-col justify-center">
            <div className="space-y-5 p-5">
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-sm font-semibold text-ink-2">{tt("Hours worked today")}</div>
                  <div className="num mt-1 text-[1.625rem] font-semibold">{data.me.today ? hm(data.me.today.workedMinutes) : '0h 00m'}</div>
                  <div className="mt-1 text-label text-muted">
                    {data.me.shift ? <>{data.me.shift.name} · <bdi>{data.me.shift.startTime}–{data.me.shift.endTime}</bdi></> : tt("No shift assigned")}
                  </div>
                </div>
                {data.me.today && <Status value={data.me.today.status} />}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-label text-muted">{tt("In")} {time(data.me.today?.firstIn)} · {tt("Out")} {time(data.me.today?.lastOut)}</div>
                <PunchButton onDone={() => qc.invalidateQueries({ queryKey: ['dashboard'] })} />
              </div>
            </div>
          </Card>
          <Card title={tt("Leave balance")} action={<Link to="/leave" className="text-xs font-semibold text-brand-700">{tt("Apply")}</Link>}>
            {data.me.leaveBalances.length ? (
              <div className="grid grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-3">
                {data.me.leaveBalances.map((b) => (
                  <div key={b.code} title={b.name} className="rounded-lg bg-canvas px-3.5 py-3 ring-1 ring-line-2">
                    <div className="num text-2xl font-bold leading-none">{b.available}</div>
                    <div className="mt-2 wrap-anywhere text-xs font-medium text-muted">{b.name.replace(' Leave', '')}</div>
                  </div>
                ))}
              </div>
            ) : <p className="text-muted">{tt("No leave balances available.")}</p>}
          </Card>
        </div>
      )}

      {data.team && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4">
          <Stat label={tt("Headcount")} icon={Users} value={data.team.totalEmployees} />
          <Stat label={tt("Present today")} icon={UserCheck} value={data.team.present} accent />
          <Stat label={tt("On leave")} icon={CalendarOff} value={data.team.onLeave} sub={`${data.team.onLeaveThisWeek} this week`} />
          <Stat label={tt("Not in yet")} icon={Clock3} value={data.team.absent} sub={data.openAnomalies !== undefined ? <Link to="/anomalies" className="font-semibold text-brand-700">{data.openAnomalies} open flags</Link> : undefined} />
        </div>
      )}

      <Card title={<span className="flex items-center gap-2">{tt("Pending approvals")} {data.pendingApprovals.length > 0 && <Badge tone="amber">{data.pendingApprovals.length}</Badge>}</span>}
        action={<Link to="/approvals" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700">{tt("All approvals")} <ArrowRight className="size-3" /></Link>} pad={false}>
        {data.pendingApprovals.length ? data.pendingApprovals.map((a) => (
          <div key={a.id} className="flex flex-wrap items-center gap-3 border-b border-line/70 px-4 py-2.5 last:border-0">
            <Badge>{tt(a.type.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase()))}</Badge>
            <span className="min-w-0 flex-1 truncate">{a.title}</span>
            <Button size="sm" variant="primary" disabled={!!busy} onClick={() => decide(a.id, 'approve')}><Check className="size-3.5" />{tt("Approve")}</Button>
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => { setRejectId(a.id); setComment(''); setError(null); }} aria-label={tt("Reject")}><X className="size-3.5" /></Button>
          </div>
        )) : <Empty text="Nothing pending." />}
      </Card>
      <Modal open={rejectId !== null} onClose={() => { if (!busy) setRejectId(null); }} title={tt("Reject")}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (rejectId) void decide(rejectId, 'reject'); }}>
          <Field label={tt("Reason")}><Textarea autoFocus required maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
          <ErrorText error={error} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={!!busy} onClick={() => setRejectId(null)}>{tt("Cancel")}</Button>
            <Button variant="danger" loading={!!busy} disabled={!comment.trim()}>{tt("Reject")}</Button>
          </div>
        </form>
      </Modal>
      <Celebrations items={(data as { celebrations?: Parameters<typeof Celebrations>[0]['items'] }).celebrations} />
      <MyInterviews />
    </div>
  );
}
