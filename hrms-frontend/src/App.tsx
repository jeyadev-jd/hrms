import { useEffect, useState } from 'react';
import { createBrowserRouter, Navigate, Outlet, RouterProvider, useLocation } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { api, refreshSession } from './lib/api';
import { createSessionQueryClient } from './lib/query-cache';
import { useAuth, type Me } from './lib/auth';
import {  } from './components/ui';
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
import Employees, { EmployeeDetail } from './pages/Employees';
import { HrRequests, LetterTemplates, TeamAttendance } from './pages/HrExtras';
import { tt } from './lib/i18n';
import type { ComponentType } from 'react';

/** NFR-PERF-004: rarely used and admin screens load on demand (route-level code splitting). */
const L = (load: () => Promise<Record<string, unknown>>, name: string) => async () => ({ Component: (await load())[name] as ComponentType });

function SessionQueries({ userId }: { userId: string }) {
  const [client] = useState(() => createSessionQueryClient(userId));
  useEffect(() => () => client.clear(), [client]);
  return <QueryClientProvider client={client}><Shell /></QueryClientProvider>;
}

function SessionShell() {
  const userId = useAuth((s) => s.me?.id);
  return userId ? <SessionQueries key={userId} userId={userId} /> : null;
}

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
  if (!ready) return (
    <div className="flex h-screen flex-col items-center justify-center gap-4 bg-canvas">
      <img src="/brand/gm-mark.png" alt="" className="h-9 animate-pulse" />
      <div className="h-1 w-40 overflow-hidden rounded-full bg-line"><div className="h-full w-full origin-left animate-progress rounded-full bg-brand" /></div>
    </div>
  );
  return <Outlet />;
}

function RequireAuth() {
  const { me, mustChangePassword } = useAuth();
  const loc = useLocation();
  if (!me) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search + loc.hash }} />;
  if (mustChangePassword && loc.pathname !== '/change-password') return <Navigate to="/change-password" replace state={{ from: loc.pathname + loc.search + loc.hash }} />;
  return <Outlet />;
}

function Guest() {
  return useAuth((s) => s.me) ? <Navigate to="/" replace /> : <Outlet />;
}

const NotFound = () => <div className="py-20 text-center"><div className="num text-[2.5rem] font-semibold text-brand-600">404</div><p className="text-muted">{tt("Page not found.")}</p></div>;

import { MyRequests } from './pages/Partials';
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
            Component: SessionShell,
            children: [
              { index: true, Component: Dashboard },
              { path: 'attendance', Component: Attendance },
              { path: 'leave', Component: Leave },
              { path: 'team-attendance', Component: TeamAttendance },
              { path: 'hr-requests', Component: HrRequests },
              { path: 'approvals', Component: Approvals },
              { path: 'payslips', Component: () => <Payslips /> },
              { path: 'reimbursements', Component: Claims },
              { path: 'tax-declaration', lazy: L(() => import('./pages/TaxDeclaration'), 'default') },
              { path: 'payroll', lazy: L(() => import('./pages/Payroll'), 'default') },
              { path: 'payroll/:id', lazy: L(() => import('./pages/Payroll'), 'PayrollRun') },
              { path: 'employees', Component: Employees },
              { path: 'employees/:id', Component: () => <EmployeeDetail /> },
              { path: 'profile', Component: () => <EmployeeDetail self /> },
              { path: 'org', lazy: L(() => import('./pages/Admin'), 'OrgSetup') },
              { path: 'org-chart', lazy: L(() => import('./pages/NotBuiltBatch1'), 'OrgChart') },
              { path: 'assets', lazy: L(() => import('./pages/Talent'), 'Assets') },
              { path: 'my-requests', Component: MyRequests },
              { path: 'exports', lazy: L(() => import('./pages/Partials'), 'MyExports') },
              { path: 'system', lazy: L(() => import('./pages/Partials'), 'SystemHealth') },
              { path: 'training', lazy: L(() => import('./pages/Talent'), 'Training') },
              { path: 'performance', lazy: L(() => import('./pages/Talent'), 'Performance') },
              { path: 'recruitment', lazy: L(() => import('./pages/Talent'), 'Recruitment') },
              { path: 'config', lazy: L(() => import('./pages/admin/Configuration'), 'default'), children: [
                { index: true, lazy: L(() => import('./pages/admin/Configuration'), 'ConfigIndex') },
                { path: 'entities', lazy: L(() => import('./pages/admin/Entities'), 'default') },
                { path: 'leave-types', lazy: L(() => import('./pages/admin/LeaveTypes'), 'default') },
                { path: 'shifts', lazy: L(() => import('./pages/admin/Shifts'), 'default') },
                { path: 'approval-flows', lazy: L(() => import('./pages/admin/Flows'), 'default') },
                { path: 'components', lazy: L(() => import('./pages/admin/Components'), 'default') },
                { path: 'statutory', lazy: L(() => import('./pages/admin/Statutory'), 'default') },
                { path: 'roles', lazy: L(() => import('./pages/admin/Roles'), 'default') },
                { path: 'templates', lazy: L(() => import('./pages/admin/Templates'), 'default') },
                { path: 'letters', Component: LetterTemplates },
                { path: 'settings', lazy: L(() => import('./pages/admin/Settings'), 'default') },
              ] },
              { path: 'anomalies', lazy: L(() => import('./pages/Admin'), 'Anomalies') },
              { path: 'audit', lazy: L(() => import('./pages/Admin'), 'Audit') },
              { path: 'announcements', lazy: L(() => import('./pages/Announcements'), 'default') },
              { path: 'reports', lazy: L(() => import('./pages/Reports'), 'default') },
              { path: 'imports', lazy: L(() => import('./pages/Imports'), 'default') },
              { path: 'privacy', lazy: L(() => import('./pages/Privacy'), 'default') },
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
    <>
      <RouterProvider router={router} />
      <Toasts />
    </>
  );
}
