import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export type Opt = { id: string; name: string; code?: string; state?: string | null };
export const useOrg = (enabled = true) => {
  const dept = useQuery({ queryKey: ['departments'], enabled, queryFn: () => api<{ items: Opt[] }>('/departments'), staleTime: 300_000 });
  const desig = useQuery({ queryKey: ['designations'], enabled, queryFn: () => api<{ items: Opt[] }>('/designations'), staleTime: 300_000 });
  const loc = useQuery({ queryKey: ['locations'], enabled, queryFn: () => api<{ items: Opt[] }>('/locations'), staleTime: 300_000 });
  return { departments: dept.data?.items ?? [], designations: desig.data?.items ?? [], locations: loc.data?.items ?? [] };
};
