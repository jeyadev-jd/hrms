import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../lib/api';
import { Input, Select } from './ui';
import { tt } from '../lib/i18n';

type Emp = { id: string; employeeCode: string; firstName: string; lastName: string | null };

/** Search-as-you-type employee picker (scoped by the API). value = employee publicId. */
export function EmployeeSelect({ value, onChange, required, status }: { value: string; onChange: (id: string) => void; required?: boolean; status?: string }) {
  const [q, setQ] = useState('');
  const [deb, setDeb] = useState('');
  useEffect(() => { const t = setTimeout(() => setDeb(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  const { data, isFetching } = useQuery({
    queryKey: ['emp-pick', deb, status],
    queryFn: () => api<{ items: Emp[] }>(`/employees${qs({ q: deb || undefined, pageSize: 20, status })}`),
  });
  const items = useMemo(() => data?.items ?? [], [data]);
  useEffect(() => { if (!value && items.length === 1) onChange(items[0].id); }, [items, value, onChange]);
  return (
    <div className="grid gap-2 sm:grid-cols-[1fr_1.4fr]">
      <Input aria-label={tt("Search employees")} placeholder={tt("Name or code")} value={q} onChange={(e) => setQ(e.target.value)} />
      <Select aria-label={tt("Employee")} required={required} value={value} onChange={(e) => onChange(e.target.value)} aria-busy={isFetching}>
        <option value="">{items.length ? tt("Choose…") : deb ? tt("No match") : tt("Type to search")}</option>
        {items.map((e) => <option key={e.id} value={e.id}>{e.employeeCode} · {[e.firstName, e.lastName].filter(Boolean).join(' ')}</option>)}
      </Select>
    </div>
  );
}
