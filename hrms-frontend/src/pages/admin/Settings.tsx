import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../lib/api';
import { date } from '../../lib/format';
import { Button, Input, Select, Textarea, Field, Card, Badge, ErrorText } from '../../components/ui';
import { toast } from '../../components/toast';
import { call } from '../../lib/api-client';
import { tt } from '../../lib/i18n';

type FieldDecl = { name: string; label: string; type: 'number' | 'integer' | 'boolean' | 'enum' | 'string' | 'json'; default: unknown; min?: number; max?: number; options?: string[]; help?: string };
type Setting = { version: number | null; key: string; label: string; owner: 'system' | 'hr'; pack: string; help: string; fields: FieldDecl[]; value: Record<string, unknown>; isDefault: boolean; updatedAt: string | null };

const OPTION_LABEL: Record<string, string> = {
  calendar: 'Days in the month', fixed_30: 'Fixed 30 days', fixed_26: 'Fixed 26 days',
  different_user: 'A second person', self_with_reason: 'Same person, with a reason',
};

/**
 * FR-SET-001..003, CR-04/05: forms are generated from the setting declarations the API returns
 * (type, allowed values, default, owner). The API validates every save and audits it.
 */
export default function Settings() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['settings'], queryFn: () => api<{ items: Setting[] }>('/settings') });
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {data?.items.map((s) => <SettingCard key={s.key} s={s} onSaved={() => qc.invalidateQueries({ queryKey: ['settings'] })} />)}
    </div>
  );
}

const toText = (f: FieldDecl, v: unknown) => (f.type === 'json' ? (v == null ? '' : JSON.stringify(v, null, 2)) : v == null ? '' : String(v));

function SettingCard({ s, onSaved }: { s: Setting; onSaved: () => void }) {
  const initial = useMemo(() => Object.fromEntries(s.fields.map((f) => [f.name, toText(f, s.value[f.name])])), [s]);
  const [draft, setDraft] = useState<{ version: number | null; form: Record<string, string> }>();
  const form = draft?.form ?? initial;
  const [err, setErr] = useState<unknown>(null);

  const stale = err instanceof ApiError && err.code === 'STALE_VERSION';
  const dirty = s.fields.some((f) => form[f.name] !== initial[f.name]);

  const save = async () => {
    setErr(null);
    const value: Record<string, unknown> = {};
    for (const f of s.fields) {
      const t = form[f.name];
      if (f.type === 'boolean') value[f.name] = t === 'true';
      else if (f.type === 'number' || f.type === 'integer') value[f.name] = Number(t);
      else if (f.type === 'json') {
        if (t.trim() === '') { value[f.name] = f.default; continue; }
        try { value[f.name] = JSON.parse(t); } catch { setErr(new Error(`${f.label}: not valid JSON`)); return; }
      } else value[f.name] = t;
    }
    try { await call('/settings/{key}', 'put', { path: { key: s.key }, body: { value, version: draft?.version ?? undefined } }); toast.ok('Saved'); setDraft(undefined); onSaved(); } catch (e) { setErr(e); if (e instanceof ApiError && e.code === 'STALE_VERSION') onSaved(); }
  };

  return (
    <Card
      title={<span className="flex items-center gap-2">{s.label} {s.pack !== 'core' && <Badge>{({ IN: 'India', AE: 'UAE', 'AE-DIFC': 'DIFC', 'AE-ADGM': 'ADGM' } as Record<string, string>)[s.pack] ?? s.pack}</Badge>} {s.owner === 'system' && <Badge>{tt("Super Admin")}</Badge>}</span>}
      action={<Button size="sm" variant="primary" disabled={!dirty || stale} onClick={save}>{tt("Save")}</Button>}
    >
      <p className="mb-3 text-label text-muted">{s.help}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {s.fields.map((f) => {
          const set = (v: string) => setDraft(p => ({ version: p ? p.version : s.version, form: { ...(p?.form ?? initial), [f.name]: v } }));
          const hint = f.help ?? (f.min !== undefined ? `${f.min}–${f.max}` : undefined);
          if (f.type === 'boolean') return (
            <Field key={f.name} label={f.label} hint={f.help}>
              <Select value={form[f.name]} onChange={(e) => set(e.target.value)}><option value="true">{tt("Yes")}</option><option value="false">{tt("No")}</option></Select>
            </Field>
          );
          if (f.type === 'enum') return (
            <Field key={f.name} label={f.label} hint={f.help}>
              <Select value={form[f.name]} onChange={(e) => set(e.target.value)}>{f.options!.map((o) => <option key={o} value={o}>{OPTION_LABEL[o] ?? o}</option>)}</Select>
            </Field>
          );
          if (f.type === 'json') return (
            <Field key={f.name} label={f.label} hint={hint} className="sm:col-span-2">
              <Textarea value={form[f.name]} onChange={(e) => set(e.target.value)} rows={Math.min(8, form[f.name].split('\n').length + 1)} spellCheck={false} className="font-mono text-xs" placeholder="Empty = built-in default" />
            </Field>
          );
          return (
            <Field key={f.name} label={f.label} hint={hint}>
              <Input value={form[f.name]} onChange={(e) => set(e.target.value)} inputMode={f.type === 'string' ? undefined : 'decimal'} />
            </Field>
          );
        })}
      </div>
      <div className="mt-2 text-xs text-muted"><span className="font-mono">{s.key}</span> · {s.isDefault ? 'Default in use' : `Updated ${date(s.updatedAt!)}`}</div>
      <ErrorText error={err} />
      {stale && draft && draft.version !== s.version && (
        <div className="mt-2 text-sm">
          {s.fields.filter(f => form[f.name] !== initial[f.name]).map(f => (
            <p key={f.name}>{tt('Saved value')} · {tt(f.label)}: {initial[f.name]}</p>
          ))}
          <Button size="sm" onClick={() => { setDraft(undefined); setErr(null); }}>{tt('Discard draft and load saved values')}</Button>
        </div>
      )}
    </Card>
  );
}
