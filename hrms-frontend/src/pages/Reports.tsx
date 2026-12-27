import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { api, download, qs } from '../lib/api';
import { useCan } from '../lib/auth';
import { useOrg } from '../lib/org';
import { today, DL } from '../lib/format';
import { cx, Tabs, Toolbar, Button, Input, Select, Field, Card, Skeleton, PageHeader, Table } from '../components/ui';
import { toast } from '../components/toast';
import { tt } from '../lib/i18n';

type Col = { key: string; label: string; num?: boolean };
const REPORTS = [
  { key: 'headcount', label: tt("Headcount"), params: 'range' },
  { key: 'attendance', label: tt("Attendance"), params: 'range' },
  { key: 'leave', label: tt("Leave balances"), params: 'year' },
  { key: 'payroll', label: tt("Payroll summary"), params: 'period', perm: 'payroll_runs:read' },
] as const;

export default function Reports() {
  const can = useCan();
  const org = useOrg();
  const first = `${today().slice(0, 8)}01`;
  const [kind, setKind] = useState<(typeof REPORTS)[number]['key']>('headcount');
  const [p, setP] = useState(() => ({ from: first, to: today(), year: String(new Date().getFullYear()), period: today().slice(0, 7), departmentId: '' }));
  const r = REPORTS.find((x) => x.key === kind)!;
  const query = r.params === 'range' ? { from: p.from, to: p.to, departmentId: p.departmentId } : r.params === 'year' ? { year: p.year, departmentId: p.departmentId } : { period: p.period };
  const { data, isFetching, error } = useQuery({ queryKey: ['report', kind, query], queryFn: () => api<{ columns: Col[]; items: Record<string, unknown>[] }>(`/reports/${kind}${qs(query)}`), retry: false });
  const exp = async (format: 'xlsx' | 'pdf') => { try { const r = await download(`/reports/${kind}${qs({ ...query, format })}`, `${kind}.${format}`); if (r.queued) toast.ok(`${r.rows} rows: the file is being made. Find it under My exports.`); } catch (e) { toast.err(e); } };

  return (
    <>
      <PageHeader title={tt("Reports")} />
      <TrendChart />
      <div className="mt-5">
        <Tabs value={kind} onChange={setKind}
          items={REPORTS.filter((x) => !('perm' in x) || can(x.perm, 'all')).map((x) => [x.key, x.label])} />
      </div>
      <Card pad={false}>
        <Toolbar>
          {r.params === 'range' && <><Field label={tt("From")}><Input type="date" value={p.from} onChange={(e) => setP({ ...p, from: e.target.value })} /></Field><Field label={tt("To")}><Input type="date" value={p.to} onChange={(e) => setP({ ...p, to: e.target.value })} /></Field></>}
          {r.params === 'year' && <Field label={tt("Year")}><Input type="number" min="2000" max="2100" value={p.year} onChange={(e) => setP({ ...p, year: e.target.value })} className="w-28" /></Field>}
          {r.params === 'period' && <Field label={tt("Month")}><Input type="month" value={p.period} onChange={(e) => setP({ ...p, period: e.target.value })} /></Field>}
          {r.params !== 'period' && <Field label={tt("Department")}><Select value={p.departmentId} onChange={(e) => setP({ ...p, departmentId: e.target.value })} className="w-52"><option value="">{tt("All departments")}</option>{org.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>}
          <div className="ms-auto flex flex-wrap gap-2"><Button onClick={() => exp('xlsx')}><Download className="size-4" />{tt("Excel")}</Button><Button onClick={() => exp('pdf')}><Download className="size-4" />{tt("PDF")}</Button></div>
        </Toolbar>
        {isFetching ? <div className="space-y-4 p-5">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-4" />)}</div> : error ? <p className="p-4 text-danger">{(error as Error).message}</p> : (
          <Table head={data?.columns.map((c) => <span key={c.label} className={c.num ? 'block text-end' : ''}>{c.label}</span>) ?? []} emptyText="No records match these report filters." empty={data?.items.length === 0}>
            {data?.items.map((row, i) => (
              <tr key={i} className={row.department === 'Total' ? 'font-semibold' : ''}>
                {data.columns.map((c) => <td key={c.key} className={c.num ? 'num text-end' : ''}>{typeof row[c.key] === 'number' ? (row[c.key] as number).toLocaleString('en-IN') : String(row[c.key] ?? '')}</td>)}
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

/** FR-RPT-004: plain bar charts, no chart library. */
function TrendChart() {
  const { data } = useQuery({ queryKey: ['trends'], queryFn: () => api<{ items: { month: string; headcount: number; joiners: number; leavers: number; turnoverPct: number; absenteeismPct: number }[] }>('/reports/trends?months=12') });
  if (!data) return null;
  const charts = [
    { key: 'turnoverPct' as const, label: tt("Turnover %"), color: 'bg-ink' },
    { key: 'absenteeismPct' as const, label: tt("Absenteeism %"), color: 'bg-brand' },
  ];
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {charts.map((c) => {
        const max = Math.max(1, ...data.items.map((i) => i[c.key]));
        const last = data.items.at(-1)?.[c.key] ?? 0;
        return (
          <Card key={c.key} title={<span>{c.label} <span className="num ms-1 text-muted">{last}% this month</span></span>}>
            <div className="flex h-32 items-end gap-1.5">
              {data.items.map((i) => (
                <div key={i.month} className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${i.month}: ${i[c.key]}%`}>
                  <span className="num text-[0.625rem] text-muted opacity-0 group-hover:opacity-100">{i[c.key]}</span>
                  <div className={cx('w-full rounded-t-sm', c.color)} style={{ height: `${Math.max(2, (i[c.key] / max) * 100)}%` }} />
                </div>
              ))}
            </div>
            <div className="mt-1.5 flex gap-1.5 text-center text-[0.625rem] text-muted">{data.items.map((i) => <span key={i.month} className="flex-1">{new Date(`${i.month}-01T00:00:00`).toLocaleDateString(DL, { month: 'narrow' })}</span>)}</div>
          </Card>
        );
      })}
    </div>
  );
}
