import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useCan } from '../../lib/auth';
import { Button, Input, Select, Textarea, Field, Card, Table, Modal, ErrorText, Empty } from '../../components/ui';
import { toast } from '../../components/toast';
import { call } from '../../lib/api-client';
import { tt } from '../../lib/i18n';

type Tpl = { version?: number; code: string; channel: string; subject: string; body: string };

/** N-10 / FR-NOT-004: email wording per notification type. No template = the built-in text is sent. */
export default function Templates() {
  const can = useCan();
  const qc = useQueryClient();
  const editable = can('settings:update', 'all');
  const { data, isLoading } = useQuery({ queryKey: ['notification-templates'], queryFn: () => call('/notification-templates', 'get') });
  const [edit, setEdit] = useState<(Tpl & { isNew?: boolean }) | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['notification-templates'] });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (!edit) return; setBusy(true); setErr(null);
    try { await call('/notification-templates/{code}', 'put', { path: { code: encodeURIComponent(edit.code) }, body: { version: edit.version, subject: edit.subject, body: edit.body } }); toast.ok('Template saved'); refresh(); setEdit(null); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const remove = async (code: string) => {
    try { await call('/notification-templates/{code}', 'delete', { path: { code: encodeURIComponent(code) } }); toast.ok('Back to the built-in text'); refresh(); } catch (e) { toast.err(e); }
  };
  const used = new Set(data?.items.map((t) => t.code));
  const free = (data?.knownTypes ?? []).filter((t) => !used.has(t));
  return (
    <Card pad={false} title={tt("Email templates")}
      action={editable && <Button size="sm" variant="primary" onClick={() => setEdit({ code: free[0] ?? '', channel: 'email', subject: '{{title}}', body: '{{title}}\n\nOpen: {{link}}', isNew: true })}><Plus className="size-3.5" />{tt("Add")}</Button>}>
      {isLoading ? null : !data?.items.length ? <Empty text="No custom templates. Emails use the built-in text." /> : (
        <Table head={['Notification type', 'Subject', '']}>
          {data.items.map((t) => (
            <tr key={t.code}>
              <td className="font-mono font-semibold">{t.code}</td>
              <td className="max-w-md truncate">{t.subject}</td>
              <td className="whitespace-nowrap text-end">{editable && <><Button size="sm" variant="ghost" onClick={() => setEdit({ ...t })}>{tt("Edit")}</Button><Button size="sm" variant="ghost" onClick={() => remove(t.code)}>{tt("Reset")}</Button></>}</td>
            </tr>
          ))}
        </Table>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.isNew ? 'New template' : `Template: ${edit?.code}`} width="max-w-lg">
        {edit && <form onSubmit={save} className="space-y-3">
          {edit.isNew && <Field label={tt("Notification type")}>
            {free.length ? <Select value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })}>{free.map((t) => <option key={t} value={t}>{t}</option>)}</Select>
              : <Input required pattern="[a-z0-9_.]{2,60}" value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} className="font-mono" />}
          </Field>}
          <Field label={tt("Subject")} hint={tt("One line")}><Input required maxLength={200} value={edit.subject} onChange={(e) => setEdit({ ...edit, subject: e.target.value.replace(/[\r\n]/g, '') })} /></Field>
          <Field label={tt("Body")} hint="Placeholders: {{title}}, {{link}}"><Textarea required rows={8} maxLength={5000} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></Field>
          <ErrorText error={err} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setEdit(null)}>{tt("Cancel")}</Button><Button variant="primary" loading={busy}>{tt("Save")}</Button></div>
        </form>}
      </Modal>
    </Card>
  );
}
