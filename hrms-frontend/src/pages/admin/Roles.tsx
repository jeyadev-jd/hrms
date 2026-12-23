import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus , Lock } from 'lucide-react';
import { api, qs } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { date, titleCase } from '../../lib/format';
import { cx, Button, Input, Field, Card, Badge, Status, Table, Pager, Modal, ErrorText, Empty } from '../../components/ui';
import { toast } from '../../components/toast';

type Perm = { resource: string; action: string; scope: string };
type Role = { id: string; name: string; description: string | null; isSystem: boolean; requiresMfa: boolean; permissions: Perm[] };
type User = { id: string; email: string; isActive: boolean; mfaEnabled: boolean; lastLoginAt: string | null; roles: string[] };
const SCOPES = ['', 'own', 'team', 'dept', 'all'];

/** FR-RBAC-001..009: roles × permissions × scope, and user role assignment. */
export default function Roles() {
  const can = useCan();
  const qc = useQueryClient();
  const meta = useQuery({ queryKey: ['perm-meta'], enabled: can('roles:read', 'all'), queryFn: () => api<{ resources: string[]; actions: string[] }>('/permissions') });
  const canRoles = can('roles:read', 'all');
  const roles = useQuery({ queryKey: ['roles'], enabled: canRoles, queryFn: () => api<{ items: Role[] }>('/roles') });
  const [sel, setSel] = useState<string>('');
  const role = roles.data?.items.find((r) => r.id === sel) ?? roles.data?.items[0];
  const [grid, setGrid] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);
  const [newRole, setNewRole] = useState(false);
  const [nr, setNr] = useState({ name: '', description: '', requiresMfa: false });
  const editable = can('roles:update', 'all');

  useEffect(() => { if (role) { setGrid(Object.fromEntries(role.permissions.map((p) => [`${p.resource}:${p.action}`, p.scope]))); setDirty(false); } }, [role]);
  const save = async () => {
    try {
      await api(`/roles/${role!.id}/permissions`, { method: 'PUT', body: Object.entries(grid).filter(([, s]) => s).map(([k, scope]) => { const [resource, action] = k.split(':'); return { resource, action, scope }; }) });
      toast.ok('Permissions saved'); setDirty(false); qc.invalidateQueries({ queryKey: ['roles'] });
    } catch (e) { toast.err(e); }
  };

  // HR can manage users but not role definitions; say so instead of an empty card.
  const noRoles = !canRoles || (roles.error as { status?: number } | null)?.status === 403;
  return (
    <div className="space-y-5">
      {noRoles ? <Card><Empty icon={Lock} text="Role definitions are managed by the Super Admin." /></Card> :
      <div className="grid gap-5 lg:grid-cols-[14rem_minmax(0,1fr)]">
        <Card pad={false} title="Roles" className="h-fit" action={editable && <Button size="sm" variant="ghost" onClick={() => setNewRole(true)} aria-label="New role"><Plus className="size-3.5" /></Button>}>
          {roles.data?.items.map((r) => (
            <button key={r.id} onClick={() => setSel(r.id)} className={cx('flex w-full items-center justify-between border-b border-line/70 px-4 py-2.5 text-left last:border-0', role?.id === r.id ? 'bg-brand-50 font-semibold text-brand-700' : 'hover:bg-canvas')}>
              {r.name}{r.requiresMfa && <Badge>MFA</Badge>}
            </button>
          ))}
        </Card>
        {role && meta.data && (
          <Card pad={false} title={role.name} sub={role.description} action={editable && <Button size="sm" variant="primary" disabled={!dirty} onClick={save}>Save</Button>}>
            <div className="max-h-[65vh] overflow-auto overscroll-contain">
              <table className="w-full text-label">
                <thead className="sticky top-0 z-10"><tr className="border-b border-line bg-canvas text-label capitalize text-ink-2"><th className="sticky left-0 bg-canvas px-3 py-2 text-left">Resource</th>{meta.data.actions.map((a) => <th key={a} className="px-1 py-2">{a}</th>)}</tr></thead>
                <tbody>
                  {meta.data.resources.map((res) => (
                    <tr key={res} className="border-b border-line/60">
                      <td className="sticky left-0 border-r border-line bg-white px-3 py-1.5 font-medium">{titleCase(res)}</td>
                      {meta.data.actions.map((a) => {
                        const k = `${res}:${a}`;
                        return (
                          <td key={a} className="px-1 py-1 text-center">
                            <select aria-label={`${titleCase(res)} · ${titleCase(a)}`} disabled={!editable} value={grid[k] ?? ''} onChange={(e) => { setGrid({ ...grid, [k]: e.target.value }); setDirty(true); }}
                              className={cx('h-9 w-24 cursor-pointer appearance-none rounded-lg border px-2 pr-7 text-label hover:border-brand', grid[k] ? 'border-brand/60 bg-brand-50 font-semibold text-brand-700' : 'border-control bg-white text-muted')}>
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
      <Modal open={newRole} onClose={() => setNewRole(false)} title="New role">
        <form onSubmit={async (e) => { e.preventDefault(); try { await api('/roles', { method: 'POST', body: { ...nr, description: nr.description || undefined } }); toast.ok('Role added'); qc.invalidateQueries({ queryKey: ['roles'] }); setNewRole(false); } catch (e) { toast.err(e); } }} className="space-y-3">
          <Field label="Name"><Input required value={nr.name} onChange={(e) => setNr({ ...nr, name: e.target.value })} /></Field>
          <Field label="Description"><Input value={nr.description} onChange={(e) => setNr({ ...nr, description: e.target.value })} /></Field>
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-600" checked={nr.requiresMfa} onChange={(e) => setNr({ ...nr, requiresMfa: e.target.checked })} />Require 2-step sign-in</label>
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setNewRole(false)}>Cancel</Button><Button variant="primary">Create</Button></div>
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
  const { data } = useQuery({ queryKey: ['users', q, page], queryFn: () => api<{ items: User[]; total: number; pageSize: number }>(`/users${qs({ q, page })}`) });
  const [edit, setEdit] = useState<User | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [err, setErr] = useState<unknown>(null);
  const save = async () => {
    setErr(null);
    try { await api(`/users/${edit!.id}/roles`, { method: 'PUT', body: picked }); toast.ok('Roles updated'); qc.invalidateQueries({ queryKey: ['users'] }); setEdit(null); } catch (e) { setErr(e); }
  };
  const toggle = async (u: User) => {
    try { await api(`/users/${u.id}/status`, { method: 'PATCH', body: { isActive: !u.isActive } }); qc.invalidateQueries({ queryKey: ['users'] }); } catch (e) { toast.err(e); }
  };
  return (
    <Card pad={false} title="Users" action={<Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search users" placeholder="Search by email" className="w-56" />}>
      <Table head={['Email', 'Roles', '2-step', 'Last login', 'Status', '']}>
        {data?.items.map((u) => (
          <tr key={u.id}>
            <td className="font-semibold">{u.email}</td>
            <td className="space-x-1">{u.roles.map((r) => <Badge key={r}>{r}</Badge>)}</td>
            <td>{u.mfaEnabled ? <Badge tone="green">on</Badge> : <span className="text-muted">off</span>}</td>
            <td className="text-muted">{date(u.lastLoginAt)}</td>
            <td><Status value={u.isActive ? 'active' : 'inactive'} /></td>
            <td className="whitespace-nowrap text-right">
              {can('roles:update', 'all') && <Button size="sm" variant="ghost" onClick={() => { setEdit(u); setPicked(u.roles); }}>Roles</Button>}
              {can('users:update', 'all') && <Button size="sm" variant="ghost" onClick={() => toggle(u)}>{u.isActive ? 'Disable' : 'Enable'}</Button>}
            </td>
          </tr>
        ))}
      </Table>
      {data && <Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.email ?? ''}>
        <div className="space-y-2">
          {roles.map((r) => <label key={r} className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-600" checked={picked.includes(r)} onChange={(e) => setPicked(e.target.checked ? [...picked, r] : picked.filter((x) => x !== r))} />{r}</label>)}
          <ErrorText error={err} />
          <div className="flex justify-end gap-2 pt-2"><Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" disabled={!picked.length} onClick={save}>Save</Button></div>
        </div>
      </Modal>
    </Card>
  );
}
