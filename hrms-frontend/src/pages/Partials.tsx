import { Fragment, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Cake, Award, Download, CheckCircle2, Circle } from 'lucide-react';
import { api, download, openSigned, qs } from '../lib/api';
import { date, titleCase } from '../lib/format';
import { Button, Card, Table, Empty, Badge, PageHeader, Status, Pager, Skeleton, SkeletonRows, Select, Field } from '../components/ui';
import { toast } from '../components/toast';
import { tt } from '../lib/i18n';

type Paged<T> = { items: T[]; page: number; pageSize: number; total: number };
const dt = (s: string | null) => (s ? new Date(s).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

/** FR-ESS-003: every request I raised, with where it stands. */
export function MyRequests() {
  const [page, setPage] = useState(1);
  type R = { id: string; type: string; title: string; status: string; level?: number; levels?: number | null; createdAt: string };
  const q = useQuery({ queryKey: ['my-requests', page], queryFn: () => api<Paged<R> & { other: R[] }>(`/me/requests${qs({ page })}`) });
  return (
    <>
      <PageHeader title={tt("My requests")} />
      <Card pad={false}>
        {q.isLoading ? <Table head={['Request', 'Type', 'Raised', 'Status']}><SkeletonRows rows={5} cols={4} /></Table> : !q.data?.items.length && !q.data?.other.length ? <Empty text="No requests yet." /> : (<>
          <Table head={['Request', 'Type', 'Raised', 'Status']}>
            {q.data!.items.map((r) => (
              <tr key={r.id}>
                <td className="font-semibold">{r.title}</td>
                <td>{tt(titleCase(r.type))}</td>
                <td className="whitespace-nowrap">{date(r.createdAt)}</td>
                <td><Status value={r.status} />{r.status === 'pending' && r.levels ? <span className="ms-2 text-xs text-muted">{tt("step")} {r.level}/{r.levels}</span> : null}</td>
              </tr>
            ))}
            {page === 1 && q.data!.other.map((r) => (
              <tr key={r.id}><td className="font-semibold">{r.title}</td><td>{tt(titleCase(r.type))}</td><td className="whitespace-nowrap">{date(r.createdAt)}</td><td><Status value={r.status} /></td></tr>
            ))}
          </Table>
          <Pager page={q.data!.page} pageSize={q.data!.pageSize} total={q.data!.total} onPage={setPage} />
        </>)}
      </Card>
    </>
  );
}

/** FR-DLD-006: large exports made in the background, kept 7 days. */
export function MyExports() {
  type X = { id: string; report: string; format: string; rows: number; status: string; createdAt: string; expiresAt: string; error: string | null };
  const q = useQuery({ queryKey: ['my-exports'], queryFn: () => api<{ items: X[] }>('/me/exports'), refetchInterval: (d) => (d.state.data?.items.some((x) => x.status === 'queued') ? 3000 : false) });
  const get = async (x: X) => { try { await openSigned(`/me/exports/${x.id}/link`); } catch (e) { toast.err(e); } };
  return (
    <>
      <PageHeader title={tt("My exports")} sub={tt("Large reports are made in the background and kept for 7 days.")} />
      <Card pad={false}>
        {q.isLoading ? <Table head={['Report', 'Rows', 'Asked', 'Status', '']}><SkeletonRows rows={3} cols={5} /></Table> : !q.data?.items.length ? <Empty text="No exports yet." /> : (
          <Table head={['Report', 'Rows', 'Asked', 'Status', '']}>
            {q.data.items.map((x) => (
              <tr key={x.id}>
                <td className="font-semibold">{titleCase(x.report)} <span className="text-xs font-normal uppercase text-muted">{x.format}</span></td>
                <td>{x.rows.toLocaleString()}</td>
                <td className="whitespace-nowrap">{dt(x.createdAt)}</td>
                <td><Status value={x.status} />{x.error && <div className="text-xs text-danger">{tt(x.error)}</div>}</td>
                <td className="text-end">{x.status === 'ready' && <Button size="sm" onClick={() => get(x)}><Download className="size-3.5" />{tt("Download")}</Button>}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

/** FR-SET-004: system health and backups for the Super Admin. */
export function SystemHealth() {
  type H = {
    status: string; checks: { name: string; ok: boolean; detail: string }[];
    backup: { ok: boolean; ageHours: number | null; lastBackup: { at: string; file: string; bytes: number; encrypted: boolean; offsite: boolean; keepDays: number } | null; lastRestoreDrill: { at: string; passed: boolean; seconds: number } | null };
    jobs: Record<string, number>; recentFailedJobs: { name: string; attempts: number; lastError: string | null; createdAt: string }[];
    config: Record<string, string | boolean>;
  };
  const q = useQuery({ queryKey: ['system-health'], queryFn: () => api<H>('/system/health'), refetchInterval: 30_000 });
  const d = q.data;
  const mb = (n: number) => `${(n / 1_048_576).toFixed(1)} MB`;
  return (
    <>
      <PageHeader title={tt("System health")} actions={d && <Badge tone={d.status === 'ok' ? 'green' : d.status === 'down' ? 'red' : 'amber'}>{tt(titleCase(d.status))}</Badge>} />
      {q.isLoading || !d ? <Skeleton className="h-64" /> : (
        <div className="grid gap-4 xl:grid-cols-2">
          <Card pad={false} title={tt("Checks")}>
            <Table head={['Check', 'Result']}>
              {d.checks.map((c) => <tr key={c.name}><td className="font-semibold">{tt(titleCase(c.name))}</td><td><Badge tone={c.ok ? 'green' : 'red'}>{c.ok ? tt('OK') : tt('Problem')}</Badge> <span className="ms-2 text-muted">{c.detail}</span></td></tr>)}
            </Table>
          </Card>
          <Card title={tt("Backups")}>
            {!d.backup.lastBackup ? <p className="text-danger">{tt("No backup has run on this server yet. Schedule npm run backup daily.")}</p> : (
              <dl className="grid grid-cols-[10rem_1fr] gap-y-1.5">
                <dt className="text-muted">{tt("Last backup")}</dt><dd><Badge tone={d.backup.ok ? 'green' : 'red'}>{d.backup.ageHours} h {tt("ago")}</Badge> <span className="ms-1 text-muted">{dt(d.backup.lastBackup.at)}</span></dd>
                <dt className="text-muted">{tt("File")}</dt><dd className="font-mono text-xs">{d.backup.lastBackup.file} · {mb(d.backup.lastBackup.bytes)}</dd>
                <dt className="text-muted">{tt("Encrypted")}</dt><dd>{d.backup.lastBackup.encrypted ? tt('Yes') : <span className="text-danger">{tt("No")}</span>}</dd>
                <dt className="text-muted">{tt("Off-site copy")}</dt><dd>{d.backup.lastBackup.offsite ? tt('Yes') : <span className="text-danger">{tt("No")}</span>}</dd>
                <dt className="text-muted">{tt("Kept for")}</dt><dd>{d.backup.lastBackup.keepDays} {tt("days")}</dd>
                <dt className="text-muted">{tt("Restore drill")}</dt><dd>{d.backup.lastRestoreDrill ? <><Badge tone={d.backup.lastRestoreDrill.passed ? 'green' : 'red'}>{d.backup.lastRestoreDrill.passed ? tt('Passed') : tt('Failed')}</Badge> <span className="ms-1 text-muted">{dt(d.backup.lastRestoreDrill.at)} · {Math.round(d.backup.lastRestoreDrill.seconds)} s</span></> : <span className="text-danger">{tt("Never run")}</span>}</dd>
              </dl>
            )}
          </Card>
          <Card title={tt("Background jobs")}>
            <div className="mb-3 flex flex-wrap gap-2">{Object.entries(d.jobs).map(([k, n]) => <Badge key={k} tone={k === 'failed' && n ? 'red' : undefined}>{tt(titleCase(k))} {n}</Badge>)}</div>
            {d.recentFailedJobs.length ? <ul className="space-y-1 text-xs">{d.recentFailedJobs.map((f, i) => <li key={i}><b>{f.name}</b> · {f.attempts} {tt("tries")} · {dt(f.createdAt)}<div className="truncate text-muted">{f.lastError}</div></li>)}</ul> : <p className="text-muted">{tt("No failed jobs.")}</p>}
          </Card>
          <Card title={tt("Setup")}>
            <dl className="grid grid-cols-[10rem_1fr] gap-y-1.5">{Object.entries(d.config).map(([k, v]) => <Fragment key={k}><dt className="text-muted">{tt(titleCase(k.replace(/([A-Z])/g, '_$1').toLowerCase()))}</dt><dd>{typeof v === 'boolean' ? (v ? tt('On') : tt('Off')) : v}</dd></Fragment>)}</dl>
          </Card>
        </div>
      )}
    </>
  );
}

/** FR-ESS-006: birthdays (opted in) and work anniversaries this week. */
export function Celebrations({ items }: { items?: { employeeId: string; name: string; department: string | null; kind: 'birthday' | 'anniversary'; on: string; years?: number }[] }) {
  const [today] = useState(() => new Date().toLocaleDateString('en-CA'));
  if (!items?.length) return null;
  return (
    <Card title={tt("This week")}>
      <ul className="space-y-2">
        {items.map((c) => (
          <li key={c.employeeId + c.kind} className="flex items-center gap-3">
            {c.kind === 'birthday' ? <Cake className="size-4 text-brand-700" /> : <Award className="size-4 text-brand-700" />}
            <span className="font-semibold">{c.name}</span>
            <span className="text-xs text-muted">{c.kind === 'birthday' ? tt('Birthday') : `${c.years} ${c.years === 1 ? tt('year') : tt('years')}`}{c.department ? ` · ${c.department}` : ''}</span>
            <span className="ms-auto text-xs">{c.on === today ? <Badge tone="green">{tt("Today")}</Badge> : date(c.on)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** FR-ESS-001: in-year tax statement, any time, as PDF or Excel. */
export function TaxStatement() {
  const [now] = useState(() => new Date());
  const start = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  const [year, setYear] = useState(start);
  const get = async (format: 'pdf' | 'xlsx') => { try { await download(`/tax-statement/${year}?format=${format}`, `tax-statement-${year}.${format}`); } catch (e) { toast.err(e); } };
  return (
    <div className="flex items-end gap-2">
      <Field label={tt("Tax statement")}><Select value={year} onChange={(e) => setYear(Number(e.target.value))}>{[start, start - 1, start - 2].map((y) => <option key={y} value={y}>{y}-{String((y + 1) % 100).padStart(2, '0')}</option>)}</Select></Field>
      <Button onClick={() => get('pdf')}><Download className="size-3.5" />PDF</Button>
      <Button variant="ghost" onClick={() => get('xlsx')}>Excel</Button>
    </div>
  );
}

type Task = { id: string; kind: string; title: string; owner: string; ownerLabel: string; dueOn: string | null; doneAt: string | null; note: string | null };

/** FR-LTR-002: onboarding / exit checklist on the employee record. */
export function Checklists({ employeeId }: { employeeId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['checklists', employeeId], queryFn: () => api<{ items: Task[]; clearance: { total: number; done: number; cleared: boolean } }>(`/employees/${employeeId}/checklists`) });
  const tick = async (t: Task) => { try { await api(`/checklist-tasks/${t.id}`, { method: 'POST', body: { done: !t.doneAt } }); qc.invalidateQueries({ queryKey: ['checklists', employeeId] }); } catch (e) { toast.err(e); } };
  if (!q.data?.items.length) return null;
  const groups = ['onboarding', 'exit'].map((k) => [k, q.data!.items.filter((t) => t.kind === k)] as const).filter(([, l]) => l.length);
  return (
    <>
      {groups.map(([kind, list]) => (
        <Card key={kind} title={kind === 'exit' ? tt("Exit checklist") : tt("Onboarding checklist")}
          action={<Badge tone={list.every((t) => t.doneAt) ? 'green' : undefined}>{list.filter((t) => t.doneAt).length}/{list.length}{kind === 'exit' && q.data!.clearance.cleared ? ` · ${tt('cleared')}` : ''}</Badge>}>
          <ul className="space-y-1.5">
            {list.map((t) => (
              <li key={t.id} className="flex items-center gap-2">
                <button type="button" onClick={() => tick(t)} aria-label={t.doneAt ? tt('Reopen') : tt('Mark done')} className="text-brand-700">{t.doneAt ? <CheckCircle2 className="size-4" /> : <Circle className="size-4 text-muted" />}</button>
                <span className={t.doneAt ? 'text-muted line-through' : ''}>{t.title}</span>
                <span className="ms-auto text-xs text-muted">{tt(t.ownerLabel)}{t.dueOn && !t.doneAt ? ` · ${date(t.dueOn)}` : ''}</span>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </>
  );
}

/** FR-LTR-002: open checklist tasks across employees (HR worklist). */
export function ChecklistWorklist() {
  const qc = useQueryClient();
  const [kind, setKind] = useState('');
  type W = Task & { employee: { id: string; code: string; name: string } };
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['checklist-tasks', kind, page], queryFn: () => api<Paged<W>>(`/checklist-tasks${qs({ kind, page })}`) });
  const done = async (t: W) => { try { await api(`/checklist-tasks/${t.id}`, { method: 'POST', body: { done: true } }); toast.ok('Saved'); if (q.data?.items.length === 1 && page > 1) setPage(page - 1); qc.invalidateQueries({ queryKey: ['checklist-tasks'] }); } catch (e) { toast.err(e); } };
  return (<>
    <div className="mb-3"><Field label={tt("Checklist")} className="w-48"><Select value={kind} onChange={(e) => { setKind(e.target.value); setPage(1); }}><option value="">{tt("All")}</option><option value="onboarding">{tt("Onboarding")}</option><option value="exit">{tt("Exit")}</option></Select></Field></div>
    <Card pad={false}>
      {q.isLoading ? <Table head={['Person', 'Task', 'Owner', 'Due', '']}><SkeletonRows rows={4} cols={5} /></Table> : !q.data?.items.length ? <Empty text="No open tasks." /> : (
        <Table head={['Person', 'Task', 'Owner', 'Due', '']}>
          {q.data.items.map((t) => (
            <tr key={t.id}>
              <td className="font-semibold">{t.employee.name}<div className="text-xs font-normal text-muted">{t.employee.code} · {tt(titleCase(t.kind))}</div></td>
              <td>{t.title}</td><td>{tt(t.ownerLabel)}</td>
              <td className={`whitespace-nowrap ${t.dueOn && t.dueOn < new Date().toLocaleDateString('en-CA') ? 'text-danger' : ''}`}>{date(t.dueOn)}</td>
              <td className="text-end"><Button size="sm" onClick={() => done(t)}>{tt("Done")}</Button></td>
            </tr>
          ))}
        </Table>
      )}
      {q.data && <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />}
    </Card>
  </>);
}

