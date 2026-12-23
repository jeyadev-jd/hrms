import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Upload } from 'lucide-react';
import { api, download, uploadFile } from '../lib/api';
import { titleCase } from '../lib/format';
import { Button, Select, Field, Card, Badge, Status, PageHeader, Table, Modal } from '../components/ui';
import { toast } from '../components/toast';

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
  const { data } = useQuery({ queryKey: ['imports'], queryFn: () => api<{ items: Job[] }>('/imports'), refetchInterval: (q) => (q.state.data?.items.some((j) => ['queued', 'running'].includes(j.status)) ? 2000 : false) });
  const detail = useQuery({ queryKey: ['import', view], enabled: !!view, queryFn: () => api<Job>(`/imports/${view}`) });

  const send = async () => {
    const f = ref.current?.files?.[0];
    if (!f) return toast.err('Choose an .xlsx file');
    setBusy(true);
    try { await uploadFile(`/imports?${new URLSearchParams({ type, fileName: f.name })}`, f); toast.ok('Checking file…'); ref.current!.value = ''; qc.invalidateQueries({ queryKey: ['imports'] }); }
    catch (e) { toast.err(e); } finally { setBusy(false); }
  };
  const commit = async (id: string) => { try { await api(`/imports/${id}/commit`, { method: 'POST' }); toast.ok('Importing…'); qc.invalidateQueries({ queryKey: ['imports'] }); } catch (e) { toast.err(e); } };

  return (
    <>
      <PageHeader title="Data imports" sub="Check the spreadsheet for errors before importing records." />
      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Data"><Select value={type} onChange={(e) => setType(e.target.value)} className="w-48">{TYPES.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</Select></Field>
          <Button onClick={() => download(`/imports/templates/${type}`, `${type}-template.xlsx`).catch(toast.err)}><Download className="size-4" />Download template</Button>
          <Field label="File (.xlsx)" className="flex-[1_1_15rem]"><input ref={ref} type="file" accept=".xlsx" className="block h-10 w-full truncate rounded-lg border border-control bg-white text-sm file:mr-3 file:h-full file:cursor-pointer file:border-r file:border-line file:bg-canvas file:px-3 file:font-semibold hover:file:bg-brand-50" /></Field>
          <Button variant="primary" loading={busy} onClick={send}><Upload className="size-4" />Check file</Button>
        </div>
      </Card>
      <Card pad={false} title="Recent imports">
        <Table head={['File', 'Data', 'Rows', 'Status', '']} emptyText="No spreadsheets imported yet." empty={data?.items.length === 0}>
          {data?.items.map((j) => (
            <tr key={j.id}>
              <td className="font-semibold">{j.fileName}</td>
              <td>{titleCase(j.type)}</td>
              <td className="num">{j.okRows}/{j.totalRows}</td>
              <td><Status value={TONE[j.status] ?? j.status} /> <span className="text-xs text-muted">{j.status === 'validated' ? 'checked, not saved' : j.status}</span></td>
              <td className="whitespace-nowrap text-right">
                {!!j.errorCount && <Button size="sm" variant="ghost" onClick={() => setView(j.id)}><Badge tone="red">{j.errorCount}</Badge> errors</Button>}
                {j.status === 'validated' && j.dryRun && <Button size="sm" variant="primary" onClick={() => commit(j.id)}>Commit</Button>}
              </td>
            </tr>
          ))}
        </Table>
      </Card>
      <Modal open={!!view} onClose={() => setView(null)} title="Problems to fix" width="max-w-xl">
        <div className="max-h-[60vh] overflow-y-auto">
          <Table head={['Row', 'Column', 'Problem']}>
            {detail.data?.errors?.map((e, i) => <tr key={i}><td className="num">{e.row}</td><td className="font-mono text-xs">{e.field ?? '—'}</td><td>{e.message}</td></tr>)}
          </Table>
        </div>
      </Modal>
    </>
  );
}
