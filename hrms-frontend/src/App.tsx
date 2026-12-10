import { useEffect } from 'react';
import { createBrowserRouter, Navigate, Outlet, RouterProvider, useLocation } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, ApiError, refreshSession } from './lib/api';
import { useAuth, type Me } from './lib/auth';
import { Spinner } from './components/ui';
import { Toasts } from './components/toast';
import Shell from './layout/Shell';
import Login from './pages/Login';
import ChangePassword from './pages/ChangePassword';
import Dashboard from './pages/Dashboard';
import Attendance from './pages/Attendance';
import Leave from './pages/Leave';
import Approvals from './pages/Approvals';
import Payslips from './pages/Payslips';
import Claims from './pages/Claims';
import PayrollRuns, { PayrollRun } from './pages/Payroll';
import Employees, { EmployeeDetail } from './pages/Employees';
import { Anomalies, Audit, OrgSetup } from './pages/Admin';
import Configuration, { ConfigIndex } from './pages/admin/Configuration';
import LeaveTypes from './pages/admin/LeaveTypes';
import Shifts from './pages/admin/Shifts';
import Flows from './pages/admin/Flows';
import Statutory from './pages/admin/Statutory';
import Roles from './pages/admin/Roles';
import Settings from './pages/admin/Settings';
import Announcements from './pages/Announcements';
import Reports from './pages/Reports';
import Imports from './pages/Imports';
import Privacy from './pages/Privacy';

const qc = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2 } },
});

/** Restores the session from the refresh cookie on first load. */
function Boot() {
  const ready = useAuth((s) => s.ready);
  useEffect(() => {
    (async () => {
      if (await refreshSession()) {
        try { useAuth.getState().setMe(await api<Me>('/me')); } catch { useAuth.getState().clear(); }
      }
      useAuth.getState().setReady();
    })();
  }, []);
  if (!ready) return <div className="flex h-screen items-center justify-center"><Spinner className="size-6" /></div>;
  return <Outlet />;
}

function RequireAuth() {
  const { me, mustChangePassword } = useAuth();
  const loc = useLocation();
  if (!me) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  if (mustChangePassword && loc.pathname !== '/change-password') return <Navigate to="/change-password" replace />;
  return <Outlet />;
}

function Guest() {
  return useAuth((s) => s.me) ? <Navigate to="/" replace /> : <Outlet />;
}

const NotFound = () => <div className="py-20 text-center"><div className="num text-[40px] font-semibold text-brand-600">404</div><p className="text-muted">Page not found.</p></div>;

const router = createBrowserRouter([
  {
    Component: Boot,
    children: [
      { Component: Guest, children: [{ path: '/login', Component: Login }, { path: '/reset-password', Component: ChangePassword }] },
      {
        Component: RequireAuth,
        children: [
          { path: '/change-password', Component: ChangePassword },
          {
            Component: Shell,
            children: [
              { index: true, Component: Dashboard },
              { path: 'attendance', Component: Attendance },
              { path: 'leave', Component: Leave },
              { path: 'approvals', Component: Approvals },
              { path: 'payslips', Component: () => <Payslips /> },
              { path: 'reimbursements', Component: Claims },
              { path: 'payroll', Component: PayrollRuns },
              { path: 'payroll/:id', Component: PayrollRun },
              { path: 'employees', Component: Employees },
              { path: 'employees/:id', Component: () => <EmployeeDetail /> },
              { path: 'profile', Component: () => <EmployeeDetail self /> },
              { path: 'org', Component: OrgSetup },
              { path: 'config', Component: Configuration, children: [
                { index: true, Component: ConfigIndex },
                { path: 'leave-types', Component: LeaveTypes },
                { path: 'shifts', Component: Shifts },
                { path: 'approval-flows', Component: Flows },
                { path: 'statutory', Component: Statutory },
                { path: 'roles', Component: Roles },
                { path: 'settings', Component: Settings },
              ] },
              { path: 'anomalies', Component: Anomalies },
              { path: 'audit', Component: Audit },
              { path: 'announcements', Component: Announcements },
              { path: 'reports', Component: Reports },
              { path: 'imports', Component: Imports },
              { path: 'privacy', Component: Privacy },
              { path: '*', Component: NotFound },
            ],
          },
        ],
      },
    ],
  },
]);

export default function App() {
  return (
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
      <Toasts />
    </QueryClientProvider>
  );
}
