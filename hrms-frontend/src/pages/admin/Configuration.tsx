import { NavLink, Navigate, Outlet } from 'react-router';
import { useCan } from '../../lib/auth';
import { PageHeader } from '../../components/ui';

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
      <nav aria-label="Configuration" className="tab-bar">
        {tabs.map(([to, label]) => <NavLink key={to} to={to}>{label}</NavLink>)}
      </nav>
      <Outlet />
    </>
  );
}
export function ConfigIndex() {
  const can = useCan();
  const first = TABS.find(([, , p]) => can(p));
  return first ? <Navigate to={first[0]} replace /> : <p className="text-muted">No access.</p>;
}
