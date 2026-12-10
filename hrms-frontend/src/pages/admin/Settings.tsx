import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { date } from '../../lib/format';
import { Button, Card, ErrorText, Textarea } from '../../components/ui';
import { toast } from '../../components/toast';

type Setting = { key: string; value: unknown; validFrom: string; updatedAt: string };
const LABEL: Record<string, string> = {
  'company.profile': 'Company', 'company.gst': 'Company GST', 'security.password': 'Password policy', 'employee.codePattern': 'Employee code',
  'attendance.policy': 'Attendance day rules', 'attendance.overtime': 'Overtime pay', 'attendance.compOff': 'Comp-off',
  'leave.policy': 'Leave', 'payroll.policy': 'Payroll', 'payroll.lwf': 'Labour Welfare Fund', 'privacy.retention': 'Data retention',
};
const EXAMPLE: Record<string, unknown> = {
  'company.profile': { name: 'GM IT Solutions', financialYearStartMonth: 4, timeZone: 'Asia/Kolkata' },
  'company.gst': { gstin: '33AAAAA0000A1Z5', legalName: '' }, 'security.password': { minLength: 12 }, 'employee.codePattern': { prefix: 'EMP', width: 4 },
  'attendance.policy': { presentRatio: 0.75, halfDayRatio: 0.4 }, 'attendance.overtime': { rateMultiplier: 2, hoursPerDay: 8, daysPerMonth: 26 },
  'attendance.compOff': { claimWithinDays: 30, expiryDays: 90 }, 'leave.policy': { allowBackdatedDays: 30 }, 'payroll.policy': { missingAttendanceIsLop: false },
  'payroll.lwf': { rules: [] }, 'privacy.retention': { employeeRecordYears: 8, geoDays: 365, deletedDocumentDays: 30, auditYears: 8 },
};

/** FR-SET-001..003: system and HR settings. Each save is audited and validated by the API. */
export default function Settings() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['settings'], queryFn: () => api<{ items: Setting[]; keys: string[] }>('/settings') });
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {data?.keys.map((k) => <SettingCard key={k} k={k} row={data.items.find((s) => s.key === k)} onSaved={() => qc.invalidateQueries({ queryKey: ['settings'] })} />)}
    </div>
  );
}

function SettingCard({ k, row, onSaved }: { k: string; row?: Setting; onSaved: () => void }) {
  const initial = JSON.stringify(row?.value ?? EXAMPLE[k] ?? {}, null, 2);
  const [text, setText] = useState(initial);
  const [err, setErr] = useState<unknown>(null);
  useEffect(() => setText(initial), [initial]);
  const save = async () => {
    setErr(null);
    let value: unknown;
    try { value = JSON.parse(text); } catch { setErr(new Error('Not valid JSON')); return; }
    try { await api(`/settings/${k}`, { method: 'PUT', body: { value } }); toast.ok('Saved'); onSaved(); } catch (e) { setErr(e); }
  };
  return (
    <Card title={<span>{LABEL[k] ?? k} <span className="font-mono text-[11px] font-normal text-muted">{k}</span></span>}
      action={<Button size="sm" variant="primary" disabled={text === initial} onClick={save}>Save</Button>}>
      <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(10, text.split('\n').length + 1)} spellCheck={false} className="font-mono text-[12px]" />
      <div className="mt-1.5 text-[11.5px] text-muted">{row ? `Updated ${date(row.updatedAt)}` : 'Default in use'}</div>
      <ErrorText error={err} />
    </Card>
  );
}
