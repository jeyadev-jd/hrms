import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { inr } from '../../lib/format';
import { Button, Input, Select, Field, Card, Table, ErrorText } from '../../components/ui';
import { toast } from '../../components/toast';
import { call } from '../../lib/api-client';
import { tt } from '../../lib/i18n';

type Rates = Record<string, number | boolean>;
type Pt = { state: string; minSalary: number; maxSalary: number | null; amount: number; month: number | null; gender: string | null };
type Tax = { fyStartYear: number; regime: 'old' | 'new'; standardDeduction: number; rebateLimit: number; rebateMax: number; cessRate: number; slabs: { upTo: number | null; rate: number }[] };
type Data = { rates: Rates; defaults: Rates; ptSlabs: Pt[]; taxSlabs: Tax[] };

const RATE_FIELDS: [string, string, 'money' | 'pct' | 'bool'][] = [
  ['pfWageCeiling', 'PF wage ceiling', 'money'], ['pfEmployeeRate', 'PF employee', 'pct'], ['pfEmployerRate', 'PF employer', 'pct'], ['epsRate', 'EPS (of employer)', 'pct'],
  ['edliRate', 'EDLI', 'pct'], ['edliAdminRate', 'EDLI admin', 'pct'], ['pfAdminRate', 'PF admin', 'pct'], ['pfOnActualWage', 'PF on actual wage', 'bool'],
  ['esiWageThreshold', 'ESI wage limit', 'money'], ['esiEmployeeRate', 'ESI employee', 'pct'], ['esiEmployerRate', 'ESI employer', 'pct'], ['esiDailyExemption', 'ESI daily-wage exemption', 'money'],
];

/** FR-PAY-002/003: PF, ESI, PT and income-tax slabs are data, effective-dated. Finance must confirm the values. */
export default function Statutory() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['statutory'], queryFn: () => api<Data>('/payroll/statutory') });
  const [rates, setRates] = useState<Rates>({});
  const [from, setFrom] = useState(() => `${new Date().toISOString().slice(0, 7)}-01`);
  const [state, setState] = useState('');
  const [pt, setPt] = useState<Pt[]>([]);
  const [tax, setTax] = useState<Tax | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const states = [...new Set(data?.ptSlabs.map((s) => s.state) ?? [])];
  const st = state || states[0] || '';

  useEffect(() => { if (data) { setRates(data.rates); if (!tax) setTax(structuredClone(data.taxSlabs[0])); } }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPt(data?.ptSlabs.filter((s) => s.state === st).map((s) => ({ ...s })) ?? []); }, [data, st]);

  const run = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); toast.ok('Saved'); qc.invalidateQueries({ queryKey: ['statutory'] }); } catch (e) { setErr(e); toast.err(e); } };
  const pctIn = (k: string) => <Input type="number" step="0.01" min="0" max="100" value={+(Number(rates[k] ?? 0) * 100).toFixed(4)} onChange={(e) => setRates({ ...rates, [k]: Number(e.target.value) / 100 })} className="num" />;

  return (
    <div className="space-y-4">
      <Card title="PF & ESI rates" action={<div className="flex flex-wrap items-center gap-2"><span className="text-xs text-muted">{tt("Effective from")}</span><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-44" /><Button variant="primary" onClick={() => run(() => call('/payroll/statutory/rates', 'put', { body: { validFrom: from, rates: Object.fromEntries(Object.entries(rates).filter(([k]) => RATE_FIELDS.some(([f]) => f === k))) } }))}>{tt("Save")}</Button></div>}>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {RATE_FIELDS.map(([k, l, t]) => (
            <Field key={k} label={t === 'pct' ? `${l} %` : l}>
              {t === 'bool' ? <Select value={String(!!rates[k])} onChange={(e) => setRates({ ...rates, [k]: e.target.value === 'true' })}><option value="false">No (cap at ceiling)</option><option value="true">{tt("Yes")}</option></Select>
                : t === 'pct' ? pctIn(k) : <Input type="number" min="0" value={Number(rates[k] ?? 0)} onChange={(e) => setRates({ ...rates, [k]: Number(e.target.value) })} className="num" />}
            </Field>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted">A new date starts a new version; past payslips keep the rates they used.</p>
      </Card>

      <div className="grid gap-4 min-[108rem]:grid-cols-2">
        <Card pad={false} title={tt("Professional tax")} action={<div className="flex flex-wrap justify-end gap-2"><Select aria-label={tt("State")} value={st} onChange={(e) => setState(e.target.value)} className="w-44">{states.map((s) => <option key={s}>{s}</option>)}</Select><Button variant="primary" disabled={!st} onClick={() => run(() => call('/payroll/statutory/pt/{state}', 'put', { path: { state: encodeURIComponent(st) }, body: pt.map(({ state: _s, gender, ...r }) => ({ ...r, ...(gender ? { gender } : {}) })) }))}>{tt("Save")}</Button></div>}>
          <Table head={['Monthly gross from', 'To', 'PT / month', 'Only month', '']}>
            {pt.map((r, i) => {
              const set = (p: Partial<Pt>) => setPt(pt.map((x, j) => (j === i ? { ...x, ...p } : x)));
              const n = (v: string) => (v === '' ? null : Number(v));
              return (
                <tr key={i}>
                  <td><Input type="number" min="0" value={r.minSalary} onChange={(e) => set({ minSalary: Number(e.target.value) })} className="h-8 w-full min-w-20 num" /></td>
                  <td><Input type="number" min="0" value={r.maxSalary ?? ''} placeholder={tt("no limit")} onChange={(e) => set({ maxSalary: n(e.target.value) })} className="h-8 w-full min-w-20 num" /></td>
                  <td><Input type="number" min="0" value={r.amount} onChange={(e) => set({ amount: Number(e.target.value) })} className="h-8 w-full min-w-20 num" /></td>
                  <td><Input type="number" min="1" max="12" value={r.month ?? ''} placeholder={tt("all")} onChange={(e) => set({ month: n(e.target.value) })} className="h-8 w-full min-w-20 num" /></td>
                  <td><Button size="sm" variant="ghost" aria-label={tt("Remove")} onClick={() => setPt(pt.filter((_, j) => j !== i))}><Trash2 className="size-3.5" /></Button></td>
                </tr>
              );
            })}
          </Table>
          <div className="p-3"><Button size="sm" onClick={() => setPt([...pt, { state: st, minSalary: 0, maxSalary: null, amount: 0, month: null, gender: null }])}><Plus className="size-3.5" />{tt("Slab")}</Button></div>
        </Card>

        <Card pad={false} title={tt("Income tax slabs")} action={tax && <div className="flex flex-wrap justify-end gap-2">
          <Select aria-label={tt("Financial year and regime")} value={`${tax.fyStartYear}:${tax.regime}`} onChange={(e) => { const [y, r] = e.target.value.split(':'); const f = data!.taxSlabs.find((t) => t.fyStartYear === +y && t.regime === r); if (f) setTax(structuredClone(f)); }} className="w-52">
            {data?.taxSlabs.map((t) => <option key={`${t.fyStartYear}:${t.regime}`} value={`${t.fyStartYear}:${t.regime}`}>FY {t.fyStartYear}-{String(t.fyStartYear + 1).slice(2)} · {t.regime}</option>)}
          </Select>
          <Button variant="primary" onClick={() => run(() => api(`/payroll/statutory/tax/${tax.fyStartYear}/${tax.regime}`, { method: 'PUT', body: { standardDeduction: tax.standardDeduction, rebateLimit: tax.rebateLimit, rebateMax: tax.rebateMax, cessRate: tax.cessRate, slabs: tax.slabs } }))}>{tt("Save")}</Button></div>}>
          {tax && <>
            <div className="grid grid-cols-2 gap-3 border-b border-line p-3 sm:grid-cols-4">
              <Field label={tt("Std deduction")}><Input type="number" value={tax.standardDeduction} onChange={(e) => setTax({ ...tax, standardDeduction: +e.target.value })} className="num" /></Field>
              <Field label={tt("87A income limit")}><Input type="number" value={tax.rebateLimit} onChange={(e) => setTax({ ...tax, rebateLimit: +e.target.value })} className="num" /></Field>
              <Field label={tt("87A max rebate")}><Input type="number" value={tax.rebateMax} onChange={(e) => setTax({ ...tax, rebateMax: +e.target.value })} className="num" /></Field>
              <Field label={tt("Cess %")}><Input type="number" step="0.1" value={+(tax.cessRate * 100).toFixed(2)} onChange={(e) => setTax({ ...tax, cessRate: +e.target.value / 100 })} className="num" /></Field>
            </div>
            <Table head={['Income up to', 'Rate %', '']}>
              {tax.slabs.map((s, i) => (
                <tr key={i}>
                  <td><Input type="number" value={s.upTo ?? ''} placeholder={tt("above")} onChange={(e) => setTax({ ...tax, slabs: tax.slabs.map((x, j) => (j === i ? { ...x, upTo: e.target.value === '' ? null : +e.target.value } : x)) })} className="w-44 num" />{s.upTo !== null && <span className="ms-2 text-xs text-muted">{inr(s.upTo)}</span>}</td>
                  <td><Input type="number" step="0.5" value={+(s.rate * 100).toFixed(2)} onChange={(e) => setTax({ ...tax, slabs: tax.slabs.map((x, j) => (j === i ? { ...x, rate: +e.target.value / 100 } : x)) })} className="h-8 w-20 num" /></td>
                  <td><Button size="sm" variant="ghost" aria-label={tt("Remove")} disabled={tax.slabs.length === 1} onClick={() => setTax({ ...tax, slabs: tax.slabs.filter((_, j) => j !== i) })}><Trash2 className="size-3.5" /></Button></td>
                </tr>
              ))}
            </Table>
            <div className="p-3"><Button size="sm" onClick={() => setTax({ ...tax, slabs: [...tax.slabs, { upTo: null, rate: 0 }] })}><Plus className="size-3.5" />{tt("Slab")}</Button></div>
          </>}
        </Card>
      </div>
      <ErrorText error={err} />
    </div>
  );
}
