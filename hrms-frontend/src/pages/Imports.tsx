import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Upload } from 'lucide-react';
import { api, download, uploadFile} from '../lib/api';
import { titleCase } from '../lib/format';
import { Button, Select, Field, Card, Badge, Status, PageHeader, Table, Modal, Pager } from '../components/ui';
import { toast } from '../components/toast';
import { call } from '../lib/api-client';
import { tt } from '../lib/i18n';

type Job = { id: string; type: string; status: string; dryRun: boolean; fileName: string; totalRows: number; okRows: number; errorCount?: number; errors?: { row: number; field?: string; message: string }[]; createdAt: string };
const TYPES = ['employees', 'leave_balances', 'salary_structures'];
const TONE: Record<string, string> = { validated: 'approved', completed: 'paid', failed: 'rejected', queued: 'pending', running: 'processing' };

/** FR-DIM-001..004: upload → dry run → fix errors → commit. */
export default function Imports() {
  const qc = useQueryClient();
  const ref = useRef<HTMLInputElement>(null);
  const [type, setType] = useState('employees');
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const { data } = useQuery({ queryKey: ['imports', page], queryFn: () => call('/imports', 'get', { query: { page } }), refetchInterval: (q) => (q.state.data?.items.some((j) => ['queued', 'running'].includes(j.status)) ? 2000 : false) });
  const detail = useQuery({ queryKey: ['import', view], enabled: !!view, queryFn: () => api<Job>(`/imports/${view}`) });

  const send = async () => {
    const f = ref.current?.files?.[0];
    if (!f) return toast.err('Choose an .xlsx file');
    setBusy(true);
    try { await uploadFile(`/imports?${new URLSearchParams({ type, fileName: f.name })}`, f); toast.ok('Checking file…'); ref.current!.value = ''; qc.invalidateQueries({ queryKey: ['imports'] }); }
    catch (e) { toast.err(e); } finally { setBusy(false); }
  };
  const commit = async (id: string, skipInvalid = false) => { try { await call('/imports/{id}/commit', 'post', { path: { id }, body: { skipInvalid } }); toast.ok('Importing…'); qc.invalidateQueries({ queryKey: ['imports'] }); } catch (e) { toast.err(e); } };

  const recheck = async (id: string) => { try { await call('/imports/{id}/recheck', 'post', { path: { id } }); toast.ok('Checking file…'); qc.invalidateQueries({ queryKey: ['imports'] }); } catch (e) { toast.err(e); } };

  return (
    <>
      <PageHeader title={tt("Data imports")} sub="Check the spreadsheet for errors before importing records." />
      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label={tt("Data")}><Select value={type} onChange={(e) => setType(e.target.value)} className="w-48">{TYPES.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</Select></Field>
          <Button onClick={() => download(`/imports/templates/${type}`, `${type}-template.xlsx`).catch(toast.err)}><Download className="size-4" />{tt("Download template")}</Button>
          <Field label="File (.xlsx)" className="flex-[1_1_15rem]"><input ref={ref} type="file" accept=".xlsx" className="block h-10 w-full truncate rounded-lg border border-control bg-white text-sm file:me-3 file:h-full file:cursor-pointer file:border-e file:border-line file:bg-canvas file:px-3 file:font-semibold hover:file:bg-brand-50" /></Field>
          <Button variant="primary" loading={busy} onClick={send}><Upload className="size-4" />{tt("Check file")}</Button>
        </div>
      </Card>
      <Card pad={false} title={tt("Recent imports")}>
        <Table head={['File', 'Data', 'Rows', 'Status', '']} emptyText="No spreadsheets imported yet." empty={data?.items.length === 0}>
          {data?.items.map((j) => (
            <tr key={j.id}>
              <td className="font-semibold">{j.fileName}</td>
              <td>{titleCase(j.type)}</td>
              <td className="num">{j.totals.valid}/{j.totals.total}{j.totals.skipped ? <span className="text-xs text-muted"> · {j.totals.skipped} {tt('skipped')}</span> : null}</td>
              <td><Status value={TONE[j.status] ?? j.status} /> <span className="text-xs text-muted">{j.status === 'validated' ? 'checked, not saved' : j.status}</span></td>
              <td className="whitespace-nowrap text-end">
                {!!j.errorCount && <Button size="sm" variant="ghost" onClick={() => setView(j.id)}><Badge tone="red">{j.errorCount}</Badge> {tt("errors")}</Button>}
                {['validated', 'failed'].includes(j.status) && <Button size="sm" variant="ghost" onClick={() => recheck(j.id)}>{tt("Re-check")}</Button>}
                {j.status === 'failed' && j.dryRun && j.totals.valid > 0 && <Button size="sm" onClick={() => commit(j.id, true)}>{tt("Import valid rows")}</Button>}
                {j.status === 'validated' && j.dryRun && <Button size="sm" variant="primary" onClick={() => commit(j.id)}>{tt("Commit")}</Button>}
              </td>
            </tr>
          ))}
        </Table>
        {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      <Modal open={!!view} onClose={() => setView(null)} title={tt("Problems to fix")} width="max-w-xl">
        <div className="max-h-[60vh] overflow-y-auto">
          <Table head={['Row', 'Column', 'Problem']}>
            {detail.data?.errors?.map((e, i) => <tr key={i}><td className="num">{e.row}</td><td className="font-mono text-xs">{e.field ?? '—'}</td><td>{e.message}</td></tr>)}
          </Table>
        </div>
      </Modal>
    </>
  );
}
