import { NavLink, Navigate, Outlet } from 'react-router';
import { useCan } from '../../lib/auth';
import { PageHeader } from '../../components/ui';
import { tt } from '../../lib/i18n';

const TABS: [string, string, string][] = [
  ['entities', 'Entities', 'org:update'], ['leave-types', 'Leave types', 'leave_policies:read'], ['shifts', 'Shifts & holidays', 'shifts:read'], ['approval-flows', 'Approval flows', 'approval_flows:read'],
  ['components', 'Salary components', 'payroll_config:read'], ['statutory', 'Statutory (India)', 'payroll_config:read'], ['roles', 'Roles & users', 'roles:read'], ['templates', 'Email templates', 'settings:read'], ['letters', 'Letter templates', 'letters:read'], ['settings', 'Settings', 'settings:read'],
];

export default function Configuration() {
  const can = useCan();
  const tabs = TABS.filter(([, , p]) => can(p));
  return (
    <>
      <PageHeader title={tt("Configuration")} />
      <nav aria-label={tt("Configuration")} className="tab-bar">
        {tabs.map(([to, label]) => <NavLink key={to} to={to}>{label}</NavLink>)}
      </nav>
      <Outlet />
    </>
  );
}
export function ConfigIndex() {
  const can = useCan();
  const first = TABS.find(([, , p]) => can(p));
  return first ? <Navigate to={first[0]} replace /> : <p className="text-muted">{tt("No access.")}</p>;
}
