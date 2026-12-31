import { tt } from './i18n';
import { useAuth } from './auth';

export class ApiError extends Error {
  status: number;
  code: string;
  fields?: { path: string; message: string }[];
  constructor(status: number, code: string, message: string, fields?: { path: string; message: string }[]) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

const BASE = '/api/v1';
const csrf = () => document.cookie.split('; ').find((c) => c.startsWith('hrms_csrf='))?.split('=')[1] ?? '';

let refreshing: Promise<boolean> | null = null;

/** Rotate the session using the httpOnly refresh cookie. Deduplicated across concurrent 401s. */
export function refreshSession(): Promise<boolean> {
  // No CSRF cookie means no session to restore; skip the request instead of earning a 403.
  if (!csrf()) return Promise.resolve(false);
  refreshing ??= fetch(`${BASE}/auth/refresh`, { method: 'POST', headers: { 'X-CSRF-Token': csrf() }, credentials: 'same-origin' })
    .then(async (r) => {
      if (!r.ok) return false;
      const b = await r.json();
      useAuth.getState().setToken(b.accessToken, b.mustChangePassword);
      return true;
    })
    .catch(() => false)
    .finally(() => { refreshing = null; });
  return refreshing;
}

type Opts = { method?: string; body?: unknown; idempotent?: boolean; raw?: boolean };

// D-07: coalesce double clicks and keep only a digest and key after an uncertain response.
type Submission = { key: string; expires: number; pending?: Promise<unknown> };
const submissions = new Map<string, Submission>();
useAuth.subscribe((state, previous) => {
  if (state.me?.id !== previous.me?.id || !state.token) submissions.clear();
});

export async function api<T = unknown>(path: string, opts: Opts = {}, retry = true): Promise<T> {
  const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  if (!opts.idempotent) return send<T>(path, opts, body, retry);
  const owner = useAuth.getState().me?.id;
  const bytes = new TextEncoder().encode(JSON.stringify([owner, opts.method, path, body]));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  if (owner !== useAuth.getState().me?.id) throw new ApiError(401, 'SESSION_CHANGED', tt('Session changed'));
  const id = Array.from(new Uint8Array(digest)).join('-');
  const now = Date.now();
  for (const [k, entry] of submissions) if (!entry.pending && entry.expires <= now) submissions.delete(k);
  const entry: Submission = submissions.get(id) ?? { key: crypto.randomUUID(), expires: now + 86_400_000 };
  if (entry.pending) return entry.pending as Promise<T>;
  submissions.set(id, entry);
  const forget = () => { if (submissions.get(id) === entry) submissions.delete(id); };
  entry.pending = send<T>(path, opts, body, retry, entry.key);
  try {
    const result = await entry.pending;
    forget();
    return result as T;
  } catch (error) {
    if (error instanceof ApiError && error.status < 500 && error.code !== 'IDEMPOTENCY_IN_PROGRESS'
      && error.status !== 408 && error.status !== 429) forget();
    throw error;
  } finally {
    entry.pending = undefined;
  }
}

async function send<T>(path: string, opts: Opts, body: string | undefined, retry: boolean, key?: string): Promise<T> {
  const token = useAuth.getState().token;
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (key) headers['Idempotency-Key'] = key;
  const res = await fetch(`${BASE}${path}`, { method: opts.method ?? 'GET', headers, body, credentials: 'same-origin' });

  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    if (await refreshSession()) return send<T>(path, opts, body, false, key);
    useAuth.getState().clear();
  }
  if (!res.ok) {
    const b = await res.json().catch(() => ({}));
    throw new ApiError(res.status, b.code ?? 'ERROR', b.message ?? (res.status === 500 ? `Something went wrong (ref ${b.requestId ?? '-'})` : 'Request failed'), b.fields);
  }
  if (opts.raw) return res as unknown as T;
  if (res.status === 204) return undefined as T;
  return res.json();
}

/** Download a file endpoint (PDF/CSV) with auth and save it. */
export async function download(path: string, fallbackName: string) {
  const res = await api<Response>(path, { raw: true });
  // FR-DLD-006: a large export is made in the background; the API answers 202 and a notice follows.
  if (res.status === 202) return { queued: true as const, ...(await res.json() as { exportId: string; rows: number }) };
  const name = res.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return { queued: false as const };
}

export const qs = (o: Record<string, unknown>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

/** Raw-body file upload; metadata goes in the query string (backend reads express.raw). */
export async function uploadFile<T = unknown>(path: string, file: File, retry = true): Promise<T> {
  const token = useAuth.getState().token;
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST', body: file, credentials: 'same-origin',
    headers: { 'Content-Type': 'application/octet-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  if (res.status === 401 && retry && (await refreshSession())) return uploadFile<T>(path, file, false);
  if (!res.ok) {
    const b = await res.json().catch(() => ({}));
    throw new ApiError(res.status, b.code ?? 'ERROR', b.message ?? 'Upload failed', b.fields);
  }
  return res.json();
}

/** Open a signed link returned by the API (documents). */
export async function openSigned(path: string) {
  const r = await api<{ url: string }>(path, { method: 'POST' });
  const a = Object.assign(document.createElement('a'), { href: r.url, rel: 'noopener' });
  a.click();
}

/** D-07: page-based list response. */
export type Paged<T> = { items: T[]; page: number; pageSize: number; total: number };
