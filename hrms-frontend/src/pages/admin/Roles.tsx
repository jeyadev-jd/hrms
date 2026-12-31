import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus , Lock } from 'lucide-react';
import { api} from '../../lib/api';
import { useCan } from '../../lib/auth';
import { date, titleCase } from '../../lib/format';
import { cx, Button, Input, Select, Field, Card, Badge, Status, Table, Pager, Modal, ErrorText, Empty } from '../../components/ui';
import { toast } from '../../components/toast';
import { call } from '../../lib/api-client';
import { tt } from '../../lib/i18n';

type Perm = { resource: string; action: string; scope: string };
type Role = { id: string; name: string; description: string | null; isSystem: boolean; requiresMfa: boolean; version?: number; permissions: Perm[] };
type User = { id: string; email: string; isActive: boolean; mfaEnabled: boolean; lastLoginAt: string | null; roles: string[] };
const SCOPES = ['', 'own', 'team', 'dept', 'all'];

/** FR-RBAC-001..009: roles × permissions × scope, and user role assignment. */
export default function Roles() {
  const can = useCan();
  const qc = useQueryClient();
  const meta = useQuery({ queryKey: ['perm-meta'], enabled: can('roles:read', 'all'), queryFn: () => call('/permissions', 'get') });
  const canRoles = can('roles:read', 'all');
  const roles = useQuery({ queryKey: ['roles'], enabled: canRoles, queryFn: () => api<{ items: Role[] }>('/roles') });
  const [sel, setSel] = useState<string>('');
  const role = roles.data?.items.find((r) => r.id === sel) ?? roles.data?.items[0];
  const [grid, setGrid] = useState<Record<string, string>>({});
  const [draftRole, setDraftRole] = useState<Role>();
  const [dirty, setDirty] = useState(false);
  const [newRole, setNewRole] = useState(false);
  const [nr, setNr] = useState({ name: '', description: '', requiresMfa: false });
  const editable = can('roles:update', 'all');

  useEffect(() => { if (role && (!dirty || role.id !== draftRole?.id)) { setDraftRole(role); setGrid(Object.fromEntries(role.permissions.map((p) => [`${p.resource}:${p.action}`, p.scope]))); setDirty(false); } }, [role, dirty, draftRole]);
  const save = async () => {
    try {
      await api(`/roles/${role!.id}/permissions`, { method: 'PUT', body: { version: draftRole?.version, permissions: Object.entries(grid).filter(([, s]) => s).map(([k, scope]) => { const [resource, action] = k.split(':'); return { resource, action, scope }; }) } });
      toast.ok('Permissions saved'); setDirty(false); qc.invalidateQueries({ queryKey: ['roles'] });
    } catch (e) { toast.err(e); }
  };

  // HR can manage users but not role definitions; say so instead of an empty card.
  const noRoles = !canRoles || (roles.error as { status?: number } | null)?.status === 403;
  return (
    <div className="space-y-5">
      {noRoles ? <Card><Empty icon={Lock} text="Role definitions are managed by the Super Admin." /></Card> :
      <div className="grid gap-5 lg:grid-cols-[14rem_minmax(0,1fr)]">
        <Card pad={false} title={tt("Roles")} className="h-fit" action={editable && <Button size="sm" variant="ghost" onClick={() => setNewRole(true)} aria-label={tt("New role")}><Plus className="size-3.5" /></Button>}>
          {roles.data?.items.map((r) => (
            <button key={r.id} onClick={() => setSel(r.id)} className={cx('flex w-full items-center justify-between border-b border-line/70 px-4 py-2.5 text-start last:border-0', role?.id === r.id ? 'bg-brand-50 font-semibold text-brand-700' : 'hover:bg-canvas')}>
              {r.name}{r.requiresMfa && <Badge>{tt("MFA")}</Badge>}
            </button>
          ))}
        </Card>
        {role && meta.data && (
          <Card pad={false} title={role.name} sub={role.description} action={editable && <Button size="sm" variant="primary" disabled={!dirty} onClick={save}>{tt("Save")}</Button>}>
            <div className="max-h-[65vh] overflow-auto overscroll-contain">
              <table className="w-full text-label">
                <thead className="sticky top-0 z-10"><tr className="border-b border-line bg-canvas text-label capitalize text-ink-2"><th className="sticky start-0 bg-canvas px-3 py-2 text-start">{tt("Resource")}</th>{meta.data.actions.map((a) => <th key={a} className="px-1 py-2">{a.replace("_", " ")}</th>)}</tr></thead>
                <tbody>
                  {meta.data.resources.map((res) => (
                    <tr key={res} className="border-b border-line/60">
                      <td className="sticky start-0 border-e border-line bg-white px-3 py-1.5 font-medium">{titleCase(res)}</td>
                      {meta.data.actions.map((a) => {
                        const k = `${res}:${a}`;
                        return (
                          <td key={a} className="px-1 py-1 text-center">
                            <select aria-label={`${titleCase(res)} · ${titleCase(a)}`} disabled={!editable} value={grid[k] ?? ''} onChange={(e) => { setGrid({ ...grid, [k]: e.target.value }); setDirty(true); }}
                              className={cx('h-9 w-24 cursor-pointer appearance-none rounded-lg border px-2 pe-7 text-label hover:border-brand', grid[k] ? 'border-brand/60 bg-brand-50 font-semibold text-brand-700' : 'border-control bg-white text-muted')}>
                              {SCOPES.map((s) => <option key={s} value={s}>{s || '—'}</option>)}
                            </select>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>}
      <Users roles={roles.data?.items.map((r) => r.name) ?? []} />
      <Modal open={newRole} onClose={() => setNewRole(false)} title={tt("New role")}>
        <form onSubmit={async (e) => { e.preventDefault(); try { await call('/roles', 'post', { body: { ...nr, description: nr.description || undefined } }); toast.ok('Role added'); qc.invalidateQueries({ queryKey: ['roles'] }); setNewRole(false); } catch (e) { toast.err(e); } }} className="space-y-3">
          <Field label={tt("Name")}><Input required value={nr.name} onChange={(e) => setNr({ ...nr, name: e.target.value })} /></Field>
          <Field label={tt("Description")}><Input value={nr.description} onChange={(e) => setNr({ ...nr, description: e.target.value })} /></Field>
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-600" checked={nr.requiresMfa} onChange={(e) => setNr({ ...nr, requiresMfa: e.target.checked })} />{tt("Require 2-step sign-in")}</label>
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setNewRole(false)}>{tt("Cancel")}</Button><Button variant="primary">{tt("Create")}</Button></div>
        </form>
      </Modal>
    </div>
  );
}

function Users({ roles }: { roles: string[] }) {
  const can = useCan();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const { data } = useQuery({ queryKey: ['users', q, page], queryFn: () => call('/users', 'get', { query: { q, page } }) });
  const [edit, setEdit] = useState<User | null>(null);
  const [access, setAccess] = useState<User | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [err, setErr] = useState<unknown>(null);
  const save = async () => {
    setErr(null);
    try { await call('/users/{id}/roles', 'put', { path: { id: edit!.id }, body: picked }); toast.ok('Roles updated'); qc.invalidateQueries({ queryKey: ['users'] }); setEdit(null); } catch (e) { setErr(e); }
  };
  const [statusFor, setStatusFor] = useState<User | null>(null);
  const [reason, setReason] = useState('');
  const toggle = (u: User) => { setReason(''); setErr(null); setStatusFor(u); };
  const saveStatus = async () => {
    const u = statusFor!;
    try { await api(`/users/${u.id}/status`, { method: 'PATCH', body: { isActive: !u.isActive, reason: reason.trim() } }); qc.invalidateQueries({ queryKey: ['users'] }); setStatusFor(null); toast.ok(u.isActive ? 'Account disabled' : 'Account enabled'); } catch (e) { setErr(e); }
  };
  return (
    <Card pad={false} title={tt("Users")} action={<Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label={tt("Search users")} placeholder={tt("Search by email")} className="w-56" />}>
      <Table head={['Email', 'Roles', '2-step', 'Last login', 'Status', '']}>
        {data?.items.map((u) => (
          <tr key={u.id}>
            <td className="font-semibold">{u.email}</td>
            <td className="space-x-1">{u.roles.map((r) => <Badge key={r}>{r}</Badge>)}</td>
            <td>{u.mfaEnabled ? <Badge tone="green">{tt("on")}</Badge> : <span className="text-muted">{tt("off")}</span>}</td>
            <td className="text-muted">{date(u.lastLoginAt)}</td>
            <td><Status value={u.isActive ? 'active' : 'inactive'} /></td>
            <td className="whitespace-nowrap text-end">
              {can('roles:update', 'all') && <Button size="sm" variant="ghost" onClick={() => { setEdit(u); setPicked(u.roles); }}>{tt("Roles")}</Button>}
              {can('roles:read', 'all') && <Button size="sm" variant="ghost" onClick={() => setAccess(u)}>{tt("Access")}</Button>}
              {can('users:update', 'all') && <Button size="sm" variant="ghost" onClick={() => toggle(u)}>{u.isActive ? tt("Disable") : tt("Enable")}</Button>}
            </td>
          </tr>
        ))}
      </Table>
      {data && <Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.email ?? ''}>
        <div className="space-y-2">
          {roles.map((r) => <label key={r} className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-600" checked={picked.includes(r)} onChange={(e) => setPicked(e.target.checked ? [...picked, r] : picked.filter((x) => x !== r))} />{r}</label>)}
          <ErrorText error={err} />
          <div className="flex justify-end gap-2 pt-2"><Button variant="ghost" onClick={() => setEdit(null)}>{tt("Cancel")}</Button><Button variant="primary" disabled={!picked.length} onClick={save}>{tt("Save")}</Button></div>
        </div>
      </Modal>
      <Modal open={!!statusFor} onClose={() => setStatusFor(null)} title={statusFor ? `${statusFor.isActive ? tt('Disable') : tt('Enable')}: ${statusFor.email}` : ''}>
        <div className="space-y-3">
          <Field label={tt("Reason")}><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder={tt("Why? Saved in the audit log")} /></Field>
          <ErrorText error={err} />
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setStatusFor(null)}>{tt("Cancel")}</Button><Button variant="primary" disabled={reason.trim().length < 5} onClick={saveStatus}>{tt("Save")}</Button></div>
        </div>
      </Modal>
      {access && <UserAccess user={access} onClose={() => setAccess(null)} />}
    </Card>
  );
}

type Override = { resource: string; action: string; effect: 'grant' | 'deny'; scope: string; expiresAt?: string | null };
type Sess = { ip: string | null; userAgent: string | null; createdAt: string; lastSeenAt: string };

/** N-10: per-user grant/deny on top of roles, and the user's live sessions. Saving ends the user's sessions. */
function UserAccess({ user, onClose }: { user: User; onClose: () => void }) {
  const can = useCan();
  const qc = useQueryClient();
  const meta = useQuery({ queryKey: ['perm-meta'], queryFn: () => call('/permissions', 'get') });
  const ov = useQuery({ queryKey: ['overrides', user.id], queryFn: () => api<{ items: Override[] }>(`/users/${user.id}/permission-overrides`) });
  const sess = useQuery({ queryKey: ['sessions', user.id], enabled: can('users:read', 'all'), queryFn: () => api<{ items: Sess[] }>(`/users/${user.id}/sessions`) });
  const [rows, setRows] = useState<Override[] | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (ov.data && rows === null) setRows(ov.data.items.map((o) => ({ ...o, expiresAt: o.expiresAt ? o.expiresAt.slice(0, 10) : '' }))); }, [ov.data, rows]);
  const set = (i: number, k: keyof Override, v: string) => setRows(rows!.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const overrides = rows!.map(({ expiresAt, ...o }) => ({ ...o, ...(expiresAt ? { expiresAt: new Date(`${expiresAt}T23:59:59Z`).toISOString() } : {}) }));
      await api(`/users/${user.id}/permission-overrides`, { method: 'PUT', body: { overrides } });
      toast.ok('Access saved; the user must sign in again'); qc.invalidateQueries({ queryKey: ['overrides', user.id] }); qc.invalidateQueries({ queryKey: ['sessions', user.id] }); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const endSessions = async () => {
    try { await call('/users/{id}/sessions', 'delete', { path: { id: user.id } }); toast.ok('Sessions ended'); qc.invalidateQueries({ queryKey: ['sessions', user.id] }); } catch (e) { toast.err(e); }
  };
  const res = meta.data?.resources ?? [];
  const acts = meta.data?.actions ?? [];
  return (
    <Modal open onClose={onClose} title={`Access: ${user.email}`} width="max-w-3xl">
      <div className="space-y-5">
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold">{tt("Permission overrides")}</h3>
            {can('roles:update', 'all') && <Button size="sm" variant="ghost" onClick={() => setRows([...(rows ?? []), { resource: res[0] ?? '', action: acts[0] ?? 'read', effect: 'grant', scope: 'own', expiresAt: '' }])}><Plus className="size-3.5" />{tt("Add")}</Button>}
          </div>
          <p className="mb-2 text-xs text-muted">{tt("Added on top of the user's roles. Deny wins over grant. Broad access to sensitive data turns on 2-step sign-in.")}</p>
          {!rows?.length ? <Empty text="No overrides" /> : (
            <Table head={['Resource', 'Action', 'Effect', 'Scope', 'Expires', '']}>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td><Select className="h-8" value={r.resource} onChange={(e) => set(i, 'resource', e.target.value)}>{res.map((x) => <option key={x} value={x}>{titleCase(x)}</option>)}</Select></td>
                  <td><Select className="h-8" value={r.action} onChange={(e) => set(i, 'action', e.target.value)}>{acts.map((x) => <option key={x} value={x}>{x.replace('_', ' ')}</option>)}</Select></td>
                  <td><Select className="h-8" value={r.effect} onChange={(e) => set(i, 'effect', e.target.value)}><option value="grant">{tt("grant")}</option><option value="deny">{tt("deny")}</option></Select></td>
                  <td><Select className="h-8" value={r.scope} onChange={(e) => set(i, 'scope', e.target.value)}>{SCOPES.filter(Boolean).map((x) => <option key={x} value={x}>{x}</option>)}</Select></td>
                  <td><Input type="date" className="h-8" value={r.expiresAt ?? ''} onChange={(e) => set(i, 'expiresAt', e.target.value)} /></td>
                  <td className="text-end"><Button size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>{tt("Remove")}</Button></td>
                </tr>
              ))}
            </Table>
          )}
          <ErrorText error={err} />
          {can('roles:update', 'all') && <div className="mt-3 flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>{tt("Cancel")}</Button><Button variant="primary" loading={busy} disabled={rows === null} onClick={save}>{tt("Save access")}</Button></div>}
        </section>
        {can('users:read', 'all') && <section>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold">{tt("Signed-in sessions")}</h3>
            {can('users:update', 'all') && !!sess.data?.items.length && <Button size="sm" variant="ghost" onClick={endSessions}>{tt("End all")}</Button>}
          </div>
          {!sess.data?.items.length ? <Empty text="No active sessions" /> : (
            <Table head={['Device', 'IP', 'Started', 'Last seen']}>
              {sess.data.items.map((x, i) => <tr key={i}><td className="max-w-72 truncate" title={x.userAgent ?? ''}>{x.userAgent ?? '—'}</td><td className="font-mono">{x.ip ?? '—'}</td><td>{date(x.createdAt)}</td><td>{date(x.lastSeenAt)}</td></tr>)}
            </Table>
          )}
        </section>}
      </div>
    </Modal>
  );
}
