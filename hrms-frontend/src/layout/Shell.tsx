import { useState, useRef, useEffect } from 'react';
import { NavLink, Outlet, useNavigate, Link, useLocation, useNavigation } from 'react-router';
import { useIsFetching, useIsMutating, useQuery, useQueryClient } from '@tanstack/react-query';
import { Network,
  LayoutGrid, Clock, CalendarDays, Inbox, Users, Wallet, Receipt, FileText, ShieldAlert, ScrollText, Building2, Bell, Search, Menu, X, LogOut, KeyRound, ChevronDown, Languages, Megaphone, BarChart3, FileUp, Lock, Settings2, Landmark, ClipboardList, ClipboardCheck, Target, GraduationCap, Laptop, UserPlus, Activity, ListChecks, Download } from 'lucide-react';
import { api} from '../lib/api';
import { useAuth, useCan } from '../lib/auth';
import { cx } from '../components/ui';
import { call } from '../lib/api-client';
import { lang, setLang, tt } from '../lib/i18n';

type Item = { to: string; label: string; icon: typeof LayoutGrid; show: boolean };

export default function Shell() {
  const me = useAuth((s) => s.me)!;
  const can = useCan();
  const [open, setOpen] = useState(false);

  const { pathname } = useLocation();
  const sidebar = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const desktop = window.matchMedia('(min-width: 64rem)');
    const dismiss = () => setOpen(false);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') dismiss(); };
    const previousOverflow = document.body.style.overflow;
    const trigger = menuButton.current;
    document.body.style.overflow = 'hidden';
    closeButton.current?.focus();
    desktop.addEventListener('change', dismiss);
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      desktop.removeEventListener('change', dismiss);
      window.removeEventListener('keydown', onKey);
      if (!desktop.matches) trigger?.focus({ preventScroll: true });
    };
  }, [open]);

  useEffect(() => {
    const nav = sidebar.current;
    const active = nav?.querySelector('[aria-current="page"]');
    if (!nav || !active) return;
    const reveal = () => {
      const link = active.getBoundingClientRect();
      const bounds = nav.getBoundingClientRect();
      if (link.bottom + nav.scrollTop <= bounds.bottom) {
        nav.scrollTop = 0;
      } else if (link.bottom > bounds.bottom || link.top < bounds.top) {
        nav.scrollTop += link.top - bounds.top - (bounds.height - link.height) / 2;
      }
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [pathname]);

  const mods = useQuery({ queryKey: ['modules'], queryFn: () => call('/modules', 'get'), staleTime: 60_000 });
  const groups: { label: string; items: Item[] }[] = [
    { label: '', items: [
      { to: '/', label: tt("Dashboard"), icon: LayoutGrid, show: true },
      { to: '/attendance', label: tt("Attendance"), icon: Clock, show: can('attendance:read') },
      { to: '/leave', label: tt("Leave"), icon: CalendarDays, show: can('leave_requests:read') },
      { to: '/team-attendance', label: tt("Team attendance"), icon: ClipboardList, show: can('attendance:read', 'team') },
      { to: '/approvals', label: tt("Approvals"), icon: Inbox, show: true },
      { to: '/my-requests', label: tt("My requests"), icon: ListChecks, show: true },
      { to: '/announcements', label: tt("Announcements"), icon: Megaphone, show: true },
    ] },
    { label: tt("Pay"), items: [
      { to: '/payslips', label: tt("Payslips"), icon: FileText, show: can('payslips:read') },
      { to: '/reimbursements', label: tt("Claims"), icon: Receipt, show: can('reimbursements:read') },
      { to: '/tax-declaration', label: tt("Tax declaration"), icon: Landmark, show: can('tax_declarations:read') },
      { to: '/payroll', label: tt("Payroll runs"), icon: Wallet, show: can('payroll_runs:read', 'all') },
    ] },
    { label: tt("Organisation"), items: [
      { to: '/employees', label: tt("Employees"), icon: Users, show: can('employees:read', 'team') },
      { to: '/org-chart', label: tt("Org chart"), icon: Network, show: can('employees:read', 'team') },
      { to: '/performance', label: tt("Performance"), icon: Target, show: can('performance:read') },
      { to: '/training', label: tt("Training"), icon: GraduationCap, show: can('training:read', 'team') },
      { to: '/assets', label: tt("Assets"), icon: Laptop, show: can('assets:read', 'all') },
      { to: '/recruitment', label: tt("Recruitment"), icon: UserPlus, show: can('recruitment:read', 'all') },
      { to: '/hr-requests', label: tt("HR requests"), icon: ClipboardCheck, show: can('employee_sensitive:update', 'team') || can('employees:update', 'dept') || can('documents:read', 'team') },
      { to: '/reports', label: tt("Reports"), icon: BarChart3, show: can('reports:read', 'team') },
      { to: '/imports', label: tt("Data imports"), icon: FileUp, show: can('imports:create', 'all') },
      { to: '/org', label: tt("Organisation setup"), icon: Building2, show: can('org:update', 'all') },
      { to: '/config', label: tt("Configuration"), icon: Settings2, show: ['leave_policies:update', 'shifts:update', 'approval_flows:update', 'payroll_config:read', 'roles:read', 'settings:read'].some((p) => can(p, 'all')) },
      { to: '/anomalies', label: tt("Anomalies"), icon: ShieldAlert, show: can('anomalies:read', 'all') },
      { to: '/system', label: tt("System health"), icon: Activity, show: can('settings:update', 'all') },
      { to: '/audit', label: tt("Audit log"), icon: ScrollText, show: can('audit:read', 'all') },
    ] },
  ];

  // FR-MOD-001: hide menu items for modules this client switched off.
  const off = new Set(Object.entries(mods.data ?? {}).filter(([, on]) => !on).map(([k]) => k));
  const MOD_OF: Record<string, string> = { '/reimbursements': 'claims', '/announcements': 'announcements', '/reports': 'reports', '/imports': 'imports', '/assets': 'assets', '/training': 'training', '/performance': 'performance', '/recruitment': 'recruitment' };
  for (const g of groups) g.items = g.items.filter((i) => !off.has(MOD_OF[i.to] ?? ''));

  return (
    <div className="min-h-dvh [--sidebar:min(18rem,88vw)] [--gutter:0.875rem] lg:[--sidebar:14rem] sm:[--gutter:1.5rem] lg:ps-(--sidebar) xl:[--sidebar:15.5rem] xl:[--gutter:1.875rem]">
      <TopProgress />
      <aside id="sidebar" className={cx('fixed inset-y-0 start-0 z-40 flex w-(--sidebar) flex-col bg-ink text-white transition-transform duration-200 lg:visible lg:translate-x-0', open ? 'translate-x-0' : 'invisible -translate-x-full')}>
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-white/[.06] px-5">
          <Link to="/" className="flex items-center gap-3" onClick={() => setOpen(false)}>
            <img src="/brand/gm-mark.png" alt="" className="h-6" />
            <span className="text-[0.9375rem] font-bold tracking-tight">{tt("HRMS")}</span>
          </Link>
          <button ref={closeButton} className="grid size-11 place-items-center rounded-lg hover:bg-white/10 lg:hidden"
            onClick={() => setOpen(false)} aria-label={tt("Close menu")}><X className="size-5" /></button>
        </div>
        <nav ref={sidebar} aria-label={tt("Main navigation")} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 [scrollbar-width:thin]">
          {groups.map((g) => {
            const items = g.items.filter((i) => i.show);
            if (!items.length) return null;
            return (
              <div key={g.label} className="mt-5 first:mt-0">
                {g.label && <div className="px-3 pb-2 text-[0.6875rem] font-bold uppercase tracking-[0.14em] text-white/60">{g.label}</div>}
                {items.map((i) => (
                  <NavLink key={i.to} to={i.to} end={i.to === '/'} onClick={() => setOpen(false)}
                    className={({ isActive }) => cx('mb-1 flex min-h-11 items-center lg:min-h-10 gap-3 rounded-lg px-3 text-sm font-medium transition-colors duration-150',
                      isActive ? 'bg-brand font-semibold text-white hover:bg-brand-600' : 'text-white/75 hover:bg-white/10 hover:text-white')}>
                    <i.icon className="size-4.5 shrink-0" strokeWidth={1.8} />
                    {i.label}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="hidden items-center gap-3 border-t border-white/[.06] lg:flex px-5 py-4">
          <span className="grid size-8 place-items-center rounded-lg bg-white/[.06] text-[0.6875rem] font-bold text-brand-100">{tt("GM")}</span>
          <span className="min-w-0 leading-tight"><span className="block truncate text-label font-semibold text-white/80">{tt("GM IT Solutions")}</span><span className="block text-[0.6875rem] text-white/60">{tt("HRMS v0.4")}</span></span>
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-ink/40 lg:hidden" onClick={() => setOpen(false)} />}

      <header inert={open} className="sticky top-0 z-20 flex h-16 items-center gap-1 sm:gap-3 border-b border-line bg-white px-(--gutter)">
        <button ref={menuButton} aria-expanded={open} aria-controls="sidebar" className="-ms-2 grid size-11 shrink-0 place-items-center rounded-lg hover:bg-ink/5 lg:hidden" onClick={() => setOpen(true)} aria-label={tt("Menu")}><Menu className="size-5" /></button>
        <GlobalSearch />
        <div className="ms-auto flex items-center gap-1">
          <Notifications />
          <UserMenu name={me.employee?.name ?? me.email} sub={me.roles.join(' · ')} />
        </div>
      </header>

      <main inert={open} className="w-full min-w-0 px-(--gutter) py-4 sm:py-6 xl:py-7"><PageTransition><Outlet /></PageTransition></main>
    </div>
  );
}

function GlobalSearch() {
  const can = useCan();
  const [q, setQ] = useState('');
  const [focus, setFocus] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const me = useAuth((s) => s.me);
  const term = q.trim();
  const { data, isLoading } = useQuery({
    queryKey: ['directory', term], enabled: focus && term.length >= 2,
    queryFn: () => call('/directory', 'get', { query: { q: term, pageSize: 6 } }),
  });
  const close = () => { setFocus(false); setSelected(null); };
  return (
    <div className="relative min-w-0 flex-1 max-w-md"
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) close(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
      <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
      <input value={q} maxLength={100} onChange={(e) => { setQ(e.target.value); setSelected(null); setFocus(true); }} onFocus={() => setFocus(true)}
        placeholder={tt("Search people")} aria-label={tt("Search people")}
        className="h-10 w-full rounded-lg border border-line bg-canvas ps-9 pe-3 text-sm transition-all placeholder:text-muted focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand/15" />
      {focus && term.length >= 2 && (
        <div className="fixed inset-x-(--gutter) top-16 max-h-[60dvh] sm:absolute sm:inset-x-0 sm:top-12 animate-pop-in overflow-y-auto rounded-xl border border-line bg-white py-1 shadow-[var(--shadow-pop)]">
          {data?.items.length ? data.items.map((p) => {
            const profile = me?.employee?.id === p.id ? '/profile' : can('employees:read', 'all') ? `/employees/${p.id}` : null;
            const content = <>
              <Avatar name={p.name} />
              <div className="min-w-0"><div className="truncate font-semibold">{p.name}</div><div className="truncate text-xs text-muted">{[p.designation, p.department].filter(Boolean).join(' · ')}</div></div>
            </>;
            const className = 'flex w-full items-center gap-3 px-3 py-2 text-start hover:bg-brand-50 focus-visible:bg-brand-50';
            return profile ? <Link key={p.id} to={profile} className={className} onClick={() => { setQ(''); close(); }}>{content}</Link> :
              <div key={p.id}>
                <button type="button" className={className} aria-expanded={selected === p.id}
                  onClick={() => setSelected(selected === p.id ? null : p.id)}>{content}</button>
                {selected === p.id && <div className="px-3 pb-2 text-sm">
                  {p.workEmail ? <a className="break-all text-brand-700 underline" href={`mailto:${p.workEmail}`}>{p.workEmail}</a> : tt("No work email")}
                </div>}
              </div>;
          }) : <div className="px-3 py-3 text-muted">{isLoading ? tt("Loading…") : tt("No employees found")}</div>}
        </div>
      )}
    </div>
  );
}

export const Avatar = ({ name, size = 28 }: { name: string; size?: number }) => (
  <span style={{ width: `${size / 16}rem`, height: `${size / 16}rem` }} className="inline-flex shrink-0 items-center justify-center rounded-full bg-brand-100 text-[0.6875rem] font-bold text-brand-700">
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
    if (!n.readAt) await call('/notifications/{id}/read', 'post', { path: { id: n.id } });
    qc.invalidateQueries({ queryKey: ['notifications'] });
    setOpen(false);
    if (n.link) nav(n.link.startsWith('/leave/requests') ? '/leave' : n.link.startsWith('/payslips') ? '/payslips' : n.link);
  };
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="relative grid size-10 place-items-center rounded-lg transition-colors hover:bg-ink/5" aria-label={data?.unread ? `${data.unread > 9 ? '9+' : data.unread} ${tt("Notifications")}` : tt("Notifications")}>
        <Bell className="size-4.5" strokeWidth={1.8} />
        {!!data?.unread && <span className="num absolute end-1 top-1 min-w-4 rounded-full bg-brand px-1 text-center text-[0.625rem] font-bold leading-4 text-white">{data.unread > 9 ? '9+' : data.unread}</span>}
      </button>
      {open && (
        <div className="fixed inset-x-4 top-16 sm:absolute sm:inset-x-auto sm:end-0 sm:top-12 sm:w-[min(24rem,55vw)] animate-pop-in overflow-hidden rounded-xl border border-line bg-white shadow-[var(--shadow-pop)]">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <span className="font-semibold">{tt("Notifications")}</span>
            {!!data?.unread && <button className="text-xs font-semibold text-brand-700" onClick={async () => { await call('/notifications/read-all', 'post'); qc.invalidateQueries({ queryKey: ['notifications'] }); }}>{tt("Mark all read")}</button>}
          </div>
          <div className="max-h-[min(24rem,100dvh-8rem)] overflow-y-auto overscroll-contain">
            {data?.items.length ? data.items.map((n) => (
              <button key={n.id} onClick={() => read(n)} className="flex w-full gap-3 border-b border-line-2 px-4 py-3 text-start transition-colors last:border-0 hover:bg-brand-50">
                <span className={cx('mt-1.5 size-1.5 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-brand')} />
                <span className="min-w-0"><span className="block">{n.title}</span><span className="text-xs text-muted">{new Date(n.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</span></span>
              </button>
            )) : <div className="px-3 py-6 text-center text-muted">{tt("All caught up")}</div>}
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
      <button aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex items-center gap-2.5 rounded-lg p-1.5 sm:pe-2.5 transition-colors hover:bg-ink/5">
        <span aria-hidden><Avatar name={name} size={32} /></span>
        <span className="sr-only">{name}, {tt("Account menu")}</span>
        <span className="hidden text-start sm:block"><span className="block max-w-40 truncate text-label font-semibold leading-tight">{name}</span><span className="block max-w-40 truncate text-[0.6875rem] text-muted">{sub}</span></span>
        <ChevronDown className="hidden size-3.5 text-muted sm:block" />
      </button>
      {open && (
        <div className="absolute end-0 top-12 max-h-[calc(100dvh-5rem)] w-56 animate-pop-in overflow-y-auto rounded-xl border border-line bg-white p-1.5 shadow-[var(--shadow-pop)]">
          <Link to="/profile" onClick={() => setOpen(false)} className="flex items-center gap-2.5 rounded-lg px-3 py-2 transition-colors hover:bg-brand-50"><Users className="size-4 text-muted" />{tt("My profile")}</Link>
          <Link to="/privacy" onClick={() => setOpen(false)} className="flex items-center gap-2.5 rounded-lg px-3 py-2 transition-colors hover:bg-brand-50"><Lock className="size-4 text-muted" />{tt("Privacy")}</Link>
          <Link to="/exports" onClick={() => setOpen(false)} className="flex items-center gap-2.5 rounded-lg px-3 py-2 transition-colors hover:bg-brand-50"><Download className="size-4 text-muted" />{tt("My exports")}</Link>
          <Link to="/change-password" onClick={() => setOpen(false)} className="flex items-center gap-2.5 rounded-lg px-3 py-2 transition-colors hover:bg-brand-50"><KeyRound className="size-4 text-muted" />{tt("Change password")}</Link>
          <button onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-start transition-colors hover:bg-brand-50"><Languages className="size-4 text-muted" />{lang === 'ar' ? 'English' : 'العربية'}</button>
          <button onClick={logout} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-start text-danger transition-colors hover:bg-red-50"><LogOut className="size-4" />{tt("Sign out")}</button>
        </div>
      )}
    </div>
  );
}

/** Thin brand bar under the header while any request or route change is in flight. */
function TopProgress() {
  const fetching = useIsFetching();
  const mutating = useIsMutating();
  const nav = useNavigation();
  const busy = fetching + mutating > 0 || nav.state !== 'idle';
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (busy) { const t = setTimeout(() => setShow(true), 120); return () => clearTimeout(t); } // skip flicker on fast calls
    setShow(false);
  }, [busy]);
  return (
    <div aria-hidden className={cx('pointer-events-none fixed inset-x-0 top-0 z-[60] h-[3px] overflow-hidden transition-opacity duration-300', show ? 'opacity-100' : 'opacity-0')}>
      <div className="h-full w-full origin-left animate-progress bg-brand" />
    </div>
  );
}

/** Each route fades up when it opens. */
function PageTransition({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior }); }, [pathname]);
  return <div key={pathname} className="animate-fade-up">{children}</div>;
}
