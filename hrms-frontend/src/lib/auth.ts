import { create } from 'zustand';

export interface Me {
  id: string;
  email: string;
  mfaEnabled: boolean;
  mustChangePassword: boolean;
  employee: { id: string; code: string; name: string; department: string | null; designation: string | null } | null;
  roles: string[];
  permissions: Record<string, 'own' | 'team' | 'dept' | 'all'>;
}

interface AuthState {
  token: string | null; // access token lives only in memory (SRS 12.1)
  mustChangePassword: boolean;
  me: Me | null;
  ready: boolean;
  revision: number;
  beginSession: (token: string) => void;
  setToken: (t: string, mustChange?: boolean) => void;
  setMe: (m: Me) => void;
  setReady: () => void;
  clear: () => void;
}

export const useAuth = create<AuthState>((set) => ({
  token: null, mustChangePassword: false, me: null, ready: false, revision: 0,
  beginSession: (token) => set((s) => ({ token, me: null, revision: s.revision + 1 })),
  setToken: (token, mustChange) => set((s) => ({ token, mustChangePassword: mustChange ?? s.mustChangePassword })),
  setMe: (me) => set({ me, mustChangePassword: me.mustChangePassword }),
  setReady: () => set({ ready: true }),
  clear: () => set((s) => ({ token: null, me: null, mustChangePassword: false, revision: s.revision + 1 })),
}));

const RANK = { own: 1, team: 2, dept: 3, all: 4 } as const;
/** UI-only gate; the API enforces the real check. */
export function can(me: Me | null, perm: string, min: keyof typeof RANK = 'own') {
  const s = me?.permissions[perm];
  return !!s && RANK[s] >= RANK[min];
}
export const useCan = () => {
  const me = useAuth((s) => s.me);
  return (perm: string, min: keyof typeof RANK = 'own') => can(me, perm, min);
};
