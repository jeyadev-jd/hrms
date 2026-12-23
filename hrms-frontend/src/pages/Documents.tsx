import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FilePlus2, FileText, Trash2, Upload } from 'lucide-react';
import { api, openSigned, uploadFile } from '../lib/api';
import { useCan } from '../lib/auth';
import { date, titleCase } from '../lib/format';
import { Button, Input, Select, Textarea, Field, Card, Badge, Skeleton, Table, Modal, ErrorText } from '../components/ui';
import { toast } from '../components/toast';

const KINDS = ['id_proof', 'address_proof', 'pan', 'aadhaar', 'offer_letter', 'appointment_letter', 'experience_letter', 'relieving_letter', 'confirmation_letter', 'education', 'other'];
type Doc = { id: string; type: string; fileName: string; size: number; expiryDate: string | null; isSensitive: boolean; createdAt: string };

export function DocumentsTab({ employeeId }: { employeeId: string }) {
  const can = useCan();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['docs', employeeId], queryFn: () => api<{ items: Doc[] }>(`/employees/${employeeId}/documents`) });
  const [up, setUp] = useState(false);
  const [letter, setLetter] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['docs', employeeId] });
  const del = async (d: Doc) => {
    if (!window.confirm(`Delete ${d.fileName}?`)) return;
    try { await api(`/documents/${d.id}`, { method: 'DELETE' }); toast.ok('Deleted'); refresh(); } catch (e) { toast.err(e); }
  };
  const soon = (d: Doc) => d.expiryDate && new Date(d.expiryDate).getTime() - Date.now() < 30 * 86_400_000;

  return (
    <Card pad={false} title="Documents" action={<div className="flex flex-wrap justify-end gap-2">
      {can('letters:create', 'all') && <Button size="sm" onClick={() => setLetter(true)}><FilePlus2 className="size-3.5" />Letter</Button>}
      {can('documents:create') && <Button size="sm" variant="primary" onClick={() => setUp(true)}><Upload className="size-3.5" />Upload</Button>}
    </div>}>
      {isLoading ? <div className="space-y-4 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-4" />)}</div> : (
        <Table head={['Type', 'File', 'Expiry', 'Added', '']} emptyText="No documents uploaded." empty={data?.items.length === 0}>
          {data?.items.map((d) => (
            <tr key={d.id}>
              <td className="font-semibold">{titleCase(d.type)} {d.isSensitive && <Badge>private</Badge>}</td>
              <td className="max-w-xs truncate"><FileText className="mr-1 inline size-3.5 text-muted" />{d.fileName} <span className="text-xs text-muted">{Math.ceil(d.size / 1024)} KB</span></td>
              <td>{d.expiryDate ? <span className={soon(d) ? 'font-semibold text-warn' : ''}>{date(d.expiryDate)}</span> : '—'}</td>
              <td className="text-muted">{date(d.createdAt)}</td>
              <td className="whitespace-nowrap text-right">
                <Button size="sm" variant="ghost" onClick={() => openSigned(`/documents/${d.id}/link`).catch(toast.err)} aria-label="Download"><Download className="size-3.5" /></Button>
                {can('documents:delete') && <Button size="sm" variant="ghost" onClick={() => del(d)} aria-label="Delete"><Trash2 className="size-3.5" /></Button>}
              </td>
            </tr>
          ))}
        </Table>
      )}
      <UploadModal open={up} onClose={() => setUp(false)} employeeId={employeeId} onDone={refresh} />
      <LetterModal open={letter} onClose={() => setLetter(false)} employeeId={employeeId} onDone={refresh} />
    </Card>
  );
}

function UploadModal({ open, onClose, employeeId, onDone }: { open: boolean; onClose: () => void; employeeId: string; onDone: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [type, setType] = useState('id_proof');
  const [expiry, setExpiry] = useState('');
  // FR-DOC-008: allowed types come from the employee's jurisdiction pack.
  const types = useQuery({ queryKey: ['doc-types', employeeId], enabled: open, queryFn: () => api<{ items: { code: string; label: string; expiryRequired: boolean; pack: string | null }[] }>(`/employees/${employeeId}/document-types`) });
  const kind = types.data?.items.find((k) => k.code === type);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const f = ref.current?.files?.[0];
    if (!f) return setErr(new Error('Choose a file'));
    if (f.size > 10 * 1024 * 1024) return setErr(new Error('Max 10 MB'));
    setBusy(true); setErr(null);
    try {
      const q = new URLSearchParams({ type, fileName: f.name, ...(expiry && { expiryDate: expiry }) });
      await uploadFile(`/employees/${employeeId}/documents?${q}`, f);
      toast.ok('Uploaded'); onDone(); onClose(); setExpiry('');
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Upload document">
      <form onSubmit={submit} className="space-y-3">
        <Field label="Type"><Select value={type} onChange={(e) => setType(e.target.value)}>
          {types.data && <optgroup label="Country">{types.data.items.filter((k) => k.pack).map((k) => <option key={k.code} value={k.code}>{k.label}</option>)}</optgroup>}
          <optgroup label="General">{(types.data?.items.filter((k) => !k.pack) ?? KINDS.map((k) => ({ code: k, label: titleCase(k) }))).map((k) => <option key={k.code} value={k.code}>{k.label}</option>)}</optgroup>
        </Select></Field>
        <Field label="File" hint="PDF, JPG, PNG or DOCX. Max 10 MB."><input ref={ref} type="file" accept=".pdf,.jpg,.jpeg,.png,.docx" className="block h-10 w-full truncate rounded-lg border border-control bg-white text-sm file:mr-3 file:h-full file:cursor-pointer file:border-r file:border-line file:bg-canvas file:px-3 file:font-semibold hover:file:bg-brand-50" /></Field>
        <Field label={kind?.expiryRequired ? 'Expiry date' : 'Expiry date (optional)'}><Input type="date" required={!!kind?.expiryRequired} value={expiry} onChange={(e) => setExpiry(e.target.value)} /></Field>
        <ErrorText error={err} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy}>Upload</Button></div>
      </form>
    </Modal>
  );
}

function LetterModal({ open, onClose, employeeId, onDone }: { open: boolean; onClose: () => void; employeeId: string; onDone: () => void }) {
  const { data } = useQuery({ queryKey: ['letter-templates'], enabled: open, queryFn: () => api<{ items: { code: string; name: string; isActive: boolean }[] }>('/letter-templates') });
  const [code, setCode] = useState('');
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tpl = code || data?.items.find((t) => t.isActive)?.code || '';
  const preview = async () => { try { setText((await api<{ text: string }>(`/employees/${employeeId}/letters`, { method: 'POST', body: { templateCode: tpl, preview: true } })).text); } catch (e) { toast.err(e); } };
  const make = async () => {
    setBusy(true);
    try { await api(`/employees/${employeeId}/letters`, { method: 'POST', body: { templateCode: tpl } }); toast.ok('Letter saved to documents'); onDone(); onClose(); setText(null); }
    catch (e) { toast.err(e); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Generate letter" width="max-w-xl">
      <div className="space-y-3">
        <Field label="Template"><Select value={tpl} onChange={(e) => { setCode(e.target.value); setText(null); }}>{data?.items.filter((t) => t.isActive).map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</Select></Field>
        {text !== null && <Textarea readOnly value={text} className="min-h-56 font-mono text-xs" />}
        <div className="flex justify-end gap-2"><Button onClick={preview}>Preview</Button><Button variant="primary" loading={busy} onClick={make}>Generate PDF</Button></div>
      </div>
    </Modal>
  );
}

/** Manager/HR probation decision (goes to HR approval). */
export function ProbationButton({ employeeId, endDate }: { employeeId: string; endDate: string | null }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ outcome: 'confirm', newEndDate: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  if (!endDate) return null;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api(`/employees/${employeeId}/probation`, { method: 'POST', body: { outcome: f.outcome, reason: f.reason, ...(f.newEndDate && { newEndDate: f.newEndDate }) } }); toast.ok('Sent to HR for approval'); setOpen(false); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>Probation</Button>
      <Modal open={open} onClose={() => setOpen(false)} title={`Probation ends ${date(endDate)}`}>
        <form onSubmit={submit} className="space-y-3">
          <Field label="Decision"><Select value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })}><option value="confirm">Confirm</option><option value="extend">Extend</option><option value="end">End employment</option></Select></Field>
          {f.outcome !== 'confirm' && <Field label={f.outcome === 'extend' ? 'New end date' : 'Last working day'}><Input type="date" required={f.outcome === 'extend'} value={f.newEndDate} onChange={(e) => setF({ ...f, newEndDate: e.target.value })} /></Field>}
          <Field label="Reason"><Textarea required minLength={3} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          <ErrorText error={err} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" loading={busy}>Submit</Button></div>
        </form>
      </Modal>
    </>
  );
}
