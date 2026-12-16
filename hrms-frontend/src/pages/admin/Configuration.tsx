import { NavLink, Navigate, Outlet } from 'react-router';
import { useCan } from '../../lib/auth';
import { cx, PageHeader } from '../../components/ui';

const TABS: [string, string, string][] = [
  ['entities', 'Entities', 'org:update'], ['leave-types', 'Leave types', 'leave_policies:read'], ['shifts', 'Shifts & holidays', 'shifts:read'], ['approval-flows', 'Approval flows', 'approval_flows:read'],
  ['statutory', 'Statutory', 'payroll_config:read'], ['roles', 'Roles & users', 'roles:read'], ['settings', 'Settings', 'settings:read'],
];

export default function Configuration() {
  const can = useCan();
  const tabs = TABS.filter(([, , p]) => can(p));
  return (
    <>
      <PageHeader title="Configuration" />
      <div className="mb-4 flex flex-wrap gap-1 border-b border-line">
        {tabs.map(([to, l]) => <NavLink key={to} to={to} className={({ isActive }) => cx('-mb-px border-b-2 px-3 py-2 text-[13px] font-semibold', isActive ? 'border-brand text-ink' : 'border-transparent text-muted hover:text-ink')}>{l}</NavLink>)}
      </div>
      <Outlet />
    </>
  );
}
export function ConfigIndex() {
  const can = useCan();
  const first = TABS.find(([, , p]) => can(p));
  return first ? <Navigate to={first[0]} replace /> : <p className="text-muted">No access.</p>;
}
