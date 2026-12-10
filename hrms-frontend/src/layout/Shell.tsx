import { useState, useRef, useEffect } from 'react';
import { NavLink, Outlet, useNavigate, Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LayoutGrid, Clock, CalendarDays, Inbox, Users, Wallet, Receipt, FileText, ShieldAlert, ScrollText, Building2, Bell, Search, Menu, LogOut, KeyRound, ChevronDown, Megaphone, BarChart3, FileUp, Lock, Settings2 } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useAuth, useCan } from '../lib/auth';
import { cx } from '../components/ui';

type Item = { to: string; label: string; icon: typeof LayoutGrid; show: boolean };

export default function Shell() {
  const me = useAuth((s) => s.me)!;
  const can = useCan();
  const [open, setOpen] = useState(false);

  const groups: { label: string; items: Item[] }[] = [
    { label: '', items: [
      { to: '/', label: 'Dashboard', icon: LayoutGrid, show: true },
      { to: '/attendance', label: 'Attendance', icon: Clock, show: can('attendance:read') },
      { to: '/leave', label: 'Leave', icon: CalendarDays, show: can('leave_requests:read') },
      { to: '/approvals', label: 'Approvals', icon: Inbox, show: true },
      { to: '/announcements', label: 'Announcements', icon: Megaphone, show: true },
    ] },
    { label: 'Pay', items: [
      { to: '/payslips', label: 'Payslips', icon: FileText, show: can('payslips:read') },
      { to: '/reimbursements', label: 'Claims', icon: Receipt, show: can('reimbursements:read') },
      { to: '/payroll', label: 'Payroll runs', icon: Wallet, show: can('payroll_runs:read', 'all') },
    ] },
    { label: 'Organisation', items: [
      { to: '/employees', label: 'Employees', icon: Users, show: can('employees:read', 'team') },
      { to: '/reports', label: 'Reports', icon: BarChart3, show: can('reports:read', 'team') },
      { to: '/imports', label: 'Import', icon: FileUp, show: can('imports:create', 'all') },
      { to: '/org', label: 'Org setup', icon: Building2, show: can('org:update', 'all') },
      { to: '/config', label: 'Configuration', icon: Settings2, show: ['leave_policies:update', 'shifts:update', 'approval_flows:update', 'payroll_config:read', 'roles:read', 'settings:read'].some((p) => can(p, 'all')) },
      { to: '/anomalies', label: 'Anomalies', icon: ShieldAlert, show: can('anomalies:read', 'all') },
      { to: '/audit', label: 'Audit log', icon: ScrollText, show: can('audit:read', 'all') },
    ] },
  ];

  return (
    <div className="min-h-screen lg:pl-[232px]">
      <aside className={cx('fixed inset-y-0 left-0 z-40 flex w-[232px] flex-col bg-ink text-white transition-transform lg:translate-x-0', open ? 'translate-x-0' : '-translate-x-full')}>
        <Link to="/" className="flex h-16 items-center gap-2.5 px-5" onClick={() => setOpen(false)}>
          <img src="/brand/gm-mark.png" alt="" className="h-6" />
          <span className="font-display text-[15px] font-semibold tracking-tight">HRMS</span>
        </Link>
        <nav className="flex-1 overflow-y-auto px-3 pb-4">
          {groups.map((g) => {
            const items = g.items.filter((i) => i.show);
            if (!items.length) return null;
            return (
              <div key={g.label} className="mt-3 first:mt-1">
                {g.label && <div className="px-2.5 pb-1.5 pt-2 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-white/35">{g.label}</div>}
                {items.map((i) => (
                  <NavLink key={i.to} to={i.to} end={i.to === '/'} onClick={() => setOpen(false)}
                    className={({ isActive }) => cx('group relative mb-0.5 flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors',
                      isActive ? 'bg-white/[0.07] text-white' : 'text-white/60 hover:bg-white/[0.04] hover:text-white')}>
                    {({ isActive }) => (<>
                      {isActive && <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r bg-brand" />}
                      <i.icon className={cx('size-[17px]', isActive ? 'text-brand' : '')} strokeWidth={1.8} />
                      {i.label}
                    </>)}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="border-t border-white/10 px-5 py-3 text-[11px] text-white/35">GM IT Solutions</div>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-ink/40 lg:hidden" onClick={() => setOpen(false)} />}

      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-white/90 px-4 backdrop-blur lg:px-6">
        <button className="rounded p-1.5 hover:bg-ink/5 lg:hidden" onClick={() => setOpen(true)} aria-label="Menu"><Menu className="size-5" /></button>
        <GlobalSearch />
        <div className="ml-auto flex items-center gap-1">
          <Notifications />
          <UserMenu name={me.employee?.name ?? me.email} sub={me.roles.join(' · ')} />
        </div>
      </header>

      <main className="mx-auto max-w-[1240px] px-4 py-6 lg:px-8"><Outlet /></main>
    </div>
  );
}

function GlobalSearch() {
  const [q, setQ] = useState('');
  const [focus, setFocus] = useState(false);
  const { data } = useQuery({
    queryKey: ['directory', q], enabled: q.trim().length >= 2,
    queryFn: () => api<{ items: { id: string; name: string; designation: string | null; department: string | null; workEmail: string | null }[] }>(`/directory${qs({ q, pageSize: 6 })}`),
  });
  return (
    <div className="relative w-full max-w-sm">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
      <input value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 150)}
        placeholder="Search people" aria-label="Search people"
        className="h-9 w-full rounded-md border border-transparent bg-canvas pl-8 pr-3 text-[13px] placeholder:text-muted focus:border-line focus:bg-white focus:outline-none" />
      {focus && q.length >= 2 && (
        <div className="absolute left-0 right-0 top-11 overflow-hidden rounded-lg border border-line bg-white shadow-lg">
          {data?.items.length ? data.items.map((p) => (
            <div key={p.id} className="flex items-center gap-3 px-3 py-2 hover:bg-canvas">
              <Avatar name={p.name} />
              <div className="min-w-0"><div className="truncate font-semibold">{p.name}</div><div className="truncate text-[12px] text-muted">{[p.designation, p.department].filter(Boolean).join(' · ')}</div></div>
            </div>
          )) : <div className="px-3 py-3 text-muted">No match</div>}
        </div>
      )}
    </div>
  );
}

export const Avatar = ({ name, size = 28 }: { name: string; size?: number }) => (
  <span style={{ width: size, height: size }} className="inline-flex shrink-0 items-center justify-center rounded-full bg-brand-100 text-[11px] font-bold text-brand-700">
    {name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}
  </span>
);

function useOutside(onOut: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onOut();
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [onOut]);
  return ref;
}

type Notif = { id: string; title: string; link: string | null; readAt: string | null; createdAt: string };
function Notifications() {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const nav = useNavigate();
  const ref = useOutside(() => setOpen(false));
  const { data } = useQuery({ queryKey: ['notifications'], queryFn: () => api<{ unread: number; items: Notif[] }>('/notifications?limit=12'), refetchInterval: 60_000 });
  const read = async (n: Notif) => {
    if (!n.readAt) await api(`/notifications/${n.id}/read`, { method: 'POST' });
    qc.invalidateQueries({ queryKey: ['notifications'] });
    setOpen(false);
    if (n.link) nav(n.link.startsWith('/leave/requests') ? '/leave' : n.link.startsWith('/payslips') ? '/payslips' : n.link);
  };
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="relative rounded-md p-2 hover:bg-ink/5" aria-label="Notifications">
        <Bell className="size-[18px]" strokeWidth={1.8} />
        {!!data?.unread && <span className="num absolute right-1 top-1 min-w-4 rounded-full bg-brand px-1 text-center text-[10px] font-bold leading-4 text-ink">{data.unread > 9 ? '9+' : data.unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-11 w-80 overflow-hidden rounded-lg border border-line bg-white shadow-lg">
          <div className="flex items-center justify-between border-b border-line px-3 py-2">
            <span className="font-semibold">Notifications</span>
            {!!data?.unread && <button className="text-[12px] font-semibold text-brand-700" onClick={async () => { await api('/notifications/read-all', { method: 'POST' }); qc.invalidateQueries({ queryKey: ['notifications'] }); }}>Mark all read</button>}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {data?.items.length ? data.items.map((n) => (
              <button key={n.id} onClick={() => read(n)} className="flex w-full gap-2 border-b border-line/60 px-3 py-2.5 text-left last:border-0 hover:bg-canvas">
                <span className={cx('mt-1.5 size-1.5 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-brand')} />
                <span className="min-w-0"><span className="block">{n.title}</span><span className="text-[11.5px] text-muted">{new Date(n.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</span></span>
              </button>
            )) : <div className="px-3 py-6 text-center text-muted">All caught up</div>}
          </div>
        </div>
      )}
    </div>
  );
}

function UserMenu({ name, sub }: { name: string; sub: string }) {
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const ref = useOutside(() => setOpen(false));
  const logout = async () => {
    const csrf = document.cookie.split('; ').find((c) => c.startsWith('hrms_csrf='))?.split('=')[1] ?? '';
    await fetch('/api/v1/auth/logout', { method: 'POST', headers: { 'X-CSRF-Token': csrf } }).catch(() => undefined);
    useAuth.getState().clear();
    nav('/login', { replace: true });
  };
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 rounded-md py-1 pl-1 pr-2 hover:bg-ink/5">
        <Avatar name={name} />
        <span className="hidden text-left sm:block"><span className="block text-[12.5px] font-semibold leading-tight">{name}</span><span className="block max-w-40 truncate text-[11px] text-muted">{sub}</span></span>
        <ChevronDown className="size-3.5 text-muted" />
      </button>
      {open && (
        <div className="absolute right-0 top-11 w-48 overflow-hidden rounded-lg border border-line bg-white py-1 shadow-lg">
          <Link to="/profile" onClick={() => setOpen(false)} className="flex items-center gap-2 px-3 py-2 hover:bg-canvas"><Users className="size-4 text-muted" />My profile</Link>
          <Link to="/privacy" onClick={() => setOpen(false)} className="flex items-center gap-2 px-3 py-2 hover:bg-canvas"><Lock className="size-4 text-muted" />Privacy</Link>
          <Link to="/change-password" onClick={() => setOpen(false)} className="flex items-center gap-2 px-3 py-2 hover:bg-canvas"><KeyRound className="size-4 text-muted" />Change password</Link>
          <button onClick={logout} className="flex w-full items-center gap-2 px-3 py-2 text-left text-danger hover:bg-red-50"><LogOut className="size-4" />Sign out</button>
        </div>
      )}
    </div>
  );
}
