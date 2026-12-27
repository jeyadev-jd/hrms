import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { inr } from '../../lib/format';
import { Button, Input, Select, Field, Modal, ErrorText } from '../../components/ui';
import { toast } from '../../components/toast';
import { call } from '../../lib/api-client';
import { tt } from '../../lib/i18n';


/** FR-PAY-001: new salary revision. Either CTC with the default Indian split, or monthly amount per component. */
export function SalaryRevision({ employeeId, open, onClose }: { employeeId: string; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const comps = useQuery({ queryKey: ['components'], enabled: open, queryFn: () => call('/salary-components', 'get') });
  const [f, setF] = useState(() => ({ effectiveFrom: `${new Date().toISOString().slice(0, 7)}-01`, ctcAnnual: 600000, taxRegime: 'new', pfApplicable: true, esiApplicable: true, ptApplicable: true, declaredDeductions: 0 }));
  const [mode, setMode] = useState<'split' | 'lines' | 'rules'>('split');
  const [split, setSplit] = useState({ basicPercentOfGross: 50, hraPercentOfBasic: 40 });
  const [lines, setLines] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const earnings = comps.data?.items.filter((c) => c.kind === 'earning' && c.isActive) ?? [];
  const monthlyTotal = Object.values(lines).reduce((a, b) => a + (b || 0), 0);

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      await api(`/employees/${employeeId}/salary-structures`, { method: 'POST', idempotent: true, body: { ...f, ...(mode === 'rules' ? { useFormulas: true } : mode === 'split' ? { split } : { lines: Object.entries(lines).filter(([, v]) => v > 0).map(([code, monthly]) => ({ code, monthly })) }) } });
      toast.ok('Salary revised'); qc.invalidateQueries({ queryKey: ['salary', employeeId] }); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const chk = (k: 'pfApplicable' | 'esiApplicable' | 'ptApplicable', l: string) => <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-600" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} />{l}</label>;

  return (
    <Modal open={open} onClose={onClose} title={tt("Revise salary")} width="max-w-xl">
      <form onSubmit={save} className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label={tt("Effective from")}><Input type="date" required value={f.effectiveFrom} onChange={(e) => setF({ ...f, effectiveFrom: e.target.value })} /></Field>
          <Field label={tt("CTC / year")}><Input type="number" min="0" required value={f.ctcAnnual} onChange={(e) => setF({ ...f, ctcAnnual: +e.target.value })} className="num" /></Field>
          <Field label={tt("Tax regime")}><Select value={f.taxRegime} onChange={(e) => setF({ ...f, taxRegime: e.target.value })}><option value="new">{tt("New")}</option><option value="old">{tt("Old")}</option></Select></Field>
        </div>
        <div className="flex flex-wrap gap-4">{chk('pfApplicable', 'PF')}{chk('esiApplicable', 'ESI')}{chk('ptApplicable', 'PT')}</div>
        {f.taxRegime === 'old' && <Field label="Declared deductions / yr (80C, 80D…)"><Input type="number" min="0" value={f.declaredDeductions} onChange={(e) => setF({ ...f, declaredDeductions: +e.target.value })} className="num" /></Field>}
        <div className="flex gap-1.5">
          {(['split', 'rules', 'lines'] as const).map((m) => <Button key={m} type="button" size="sm" variant={mode === m ? 'secondary' : 'ghost'} onClick={() => setMode(m)}>{m === 'split' ? tt("Standard split") : m === 'rules' ? tt("Company rules") : tt("Per component")}</Button>)}
        </div>
        {mode === 'rules' ? <RulesPreview ctc={f.ctcAnnual} /> : mode === 'split' ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={tt("Basic % of gross")}><Input type="number" min="30" max="80" value={split.basicPercentOfGross} onChange={(e) => setSplit({ ...split, basicPercentOfGross: +e.target.value })} /></Field>
            <Field label={tt("HRA % of basic")} hint={tt("40 non-metro, 50 metro")}><Input type="number" min="0" max="50" value={split.hraPercentOfBasic} onChange={(e) => setSplit({ ...split, hraPercentOfBasic: +e.target.value })} /></Field>
          </div>
        ) : (
          <div className="rounded-md border border-line">
            {earnings.map((c) => (
              <div key={c.code} className="flex items-center justify-between border-b border-line/60 px-3 py-1.5 last:border-0">
                <span>{c.name} <span className="font-mono text-[0.6875rem] text-muted">{c.code}</span></span>
                <Input type="number" min="0" placeholder="0" value={lines[c.code] ?? ''} onChange={(e) => setLines({ ...lines, [c.code]: +e.target.value })} className="h-8 w-32 num" />
              </div>
            ))}
            <div className="flex justify-between bg-canvas px-3 py-2 font-semibold"><span>{tt("Monthly gross")}</span><span className="num">{inr(monthlyTotal)}</span></div>
          </div>
        )}
        <p className="text-xs text-muted">{tt("Current structure closes the day before. Employer PF/ESI come out of CTC.")}</p>
        <ErrorText error={err} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>{tt("Cancel")}</Button><Button variant="primary" loading={busy}>{tt("Save revision")}</Button></div>
      </form>
    </Modal>
  );
}

/** FR-CFG-003: what the company's component rules give for this CTC (Configuration › Salary components). */
function RulesPreview({ ctc }: { ctc: number }) {
  const q = useQuery({ queryKey: ['components-preview', ctc], enabled: ctc > 0, retry: false,
    queryFn: () => api<{ lines: { code: string; monthly: number }[]; monthlyTotal: number }>('/salary-components/preview', { method: 'POST', body: { ctcAnnual: ctc } }) });
  if (q.error) return <ErrorText error={q.error} />;
  return (
    <div className="rounded-md border border-line">
      {q.data?.lines.map((l) => <div key={l.code} className="flex justify-between border-b border-line/60 px-3 py-1.5 last:border-0"><span className="font-mono text-xs">{l.code}</span><span className="num">{inr(l.monthly)}</span></div>)}
      {q.data && <div className="flex justify-between bg-canvas px-3 py-2 font-semibold"><span>{tt("Monthly total")}</span><span className="num">{inr(q.data.monthlyTotal)}</span></div>}
    </div>
  );
}
