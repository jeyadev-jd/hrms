import { tt } from './i18n';
import { useAuth } from './auth';

export class ApiError extends Error {
  status: number;
  code: string;
  fields?: { path: string; message: string }[];
  /** The server repeated a stored answer for this Idempotency-Key; the request did not run again. */
  replayed: boolean;
  constructor(status: number, code: string, message: string, fields?: { path: string; message: string }[], replayed = false) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.replayed = replayed;
  }
}

const BASE = '/api/v1';
const csrf = () => document.cookie.split('; ').find((c) => c.startsWith('hrms_csrf='))?.split('=')[1] ?? '';

let refreshing: { revision: number; promise: Promise<boolean> } | null = null;
let signingOut: Promise<void> | undefined;
const state = useAuth.getState;

function withCookieLock<T>(action: () => Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request('hrms-session-cookie', action) : action();
}

/** Rotate the session using the httpOnly refresh cookie. Deduplicated across concurrent 401s. */
export function refreshSession(): Promise<boolean> {
  const { revision } = state();
  if (signingOut) return Promise.resolve(false);
  if (refreshing?.revision === revision) return refreshing.promise;
  const promise = withCookieLock(async () => {
    const csrfToken = csrf();
    if (!csrfToken || state().revision !== revision) return false;
    const r = await fetch(`${BASE}/auth/refresh`, { method: 'POST', headers: { 'X-CSRF-Token': csrfToken }, credentials: 'same-origin' });
    if (!r.ok) return false;
    const b = await r.json();
    if (state().revision !== revision) return false;
    state().setToken(b.accessToken, b.mustChangePassword);
    return true;
  }).catch(() => false).finally(() => {
    if (refreshing?.promise === promise) refreshing = null;
  });
  refreshing = { revision, promise };
  return promise;
}

export function signOut() {
  if (signingOut) return signingOut;
  const pending = refreshing?.promise;
  state().clear();
  signingOut = Promise.resolve(pending).then(() => withCookieLock(async () => {
    const csrfToken = csrf();
    if (csrfToken) await fetch(`${BASE}/auth/logout`, { method: 'POST', headers: { 'X-CSRF-Token': csrfToken }, credentials: 'same-origin' });
  })).catch(() => undefined).finally(() => { signingOut = undefined; });
  return signingOut;
}

async function authenticatedRequest(send: (token: string | null) => Promise<Response>) {
  const { token, revision } = state();
  const checkSession = () => {
    if (state().revision !== revision) throw new ApiError(401, 'SESSION_CHANGED', 'The session has changed.');
  };
  let response = await send(token);
  checkSession();
  // A late 401 for an older token can reuse the already-refreshed token.
  if (response.status === 401 && ((state().token && state().token !== token) || await refreshSession())) {
    checkSession();
    response = await send(state().token);
    checkSession();
  }
  if (response.status === 401 && state().revision === revision) state().clear();
  return response;
}

type Opts = { method?: string; body?: unknown; idempotent?: boolean; raw?: boolean };

// D-07: coalesce double clicks and keep only a digest and key after an uncertain response.
type Submission = { key: string; expires: number; pending?: Promise<unknown> };
const submissions = new Map<string, Submission>();
useAuth.subscribe((state, previous) => {
  if (state.me?.id !== previous.me?.id || !state.token) submissions.clear();
});

export async function api<T = unknown>(path: string, opts: Opts = {}): Promise<T> {
  const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  if (!opts.idempotent) return send<T>(path, opts, body);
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
  entry.pending = send<T>(path, opts, body, entry.key);
  try {
    const result = await entry.pending;
    forget();
    return result as T;
  } catch (error) {
    // A replayed error is final for this key. Drop the key, or every retry would get the same old answer for 24 h.
    if (error instanceof ApiError && (error.status < 500 || error.replayed) && error.code !== 'IDEMPOTENCY_IN_PROGRESS'
      && error.status !== 408 && error.status !== 429) forget();
    throw error;
  } finally {
    entry.pending = undefined;
  }
}

async function send<T>(path: string, opts: Opts, body: string | undefined, key?: string): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  // FR-VAL-007: a retry of this submission uses the same key.
  if (key) headers['Idempotency-Key'] = key;
  const request = (token: string | null) => fetch(`${BASE}${path}`, {
    method: opts.method ?? 'GET', body, credentials: 'same-origin',
    headers: { ...headers, ...(token && { Authorization: `Bearer ${token}` }) },
  });
  const changesCookie = ['/auth/login', '/auth/mfa/verify', '/auth/change-password'].includes(path);
  if (changesCookie) await signingOut;
  const res = changesCookie ? await withCookieLock(() => request(state().token))
    : path.startsWith('/auth/') ? await request(state().token) : await authenticatedRequest(request);
  if (!res.ok) {
    const b = await res.json().catch(() => ({}));
    throw new ApiError(res.status, b.code ?? 'ERROR', b.code === 'STALE_VERSION' ? tt('Someone else saved changes. Open this record in another tab to compare before reloading.') : b.message ?? (res.status === 500 ? `Something went wrong (ref ${b.requestId ?? '-'})` : 'Request failed'), b.fields, res.headers.get('Idempotent-Replay') === 'true');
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
export async function uploadFile<T = unknown>(path: string, file: File): Promise<T> {
  const res = await authenticatedRequest((token) => fetch(`${BASE}${path}`, {
    method: 'POST', body: file, credentials: 'same-origin',
    headers: { 'Content-Type': 'application/octet-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  }));
  if (!res.ok) {
    const b = await res.json().catch(() => ({}));
    throw new ApiError(res.status, b.code ?? 'ERROR', b.message ?? 'Upload failed', b.fields);
  }
  return res.json();
}

/** Open a signed link returned by the API (documents). */
export async function openSigned(path: string) {
  const r = await api<{ url: string }>(path, { method: 'POST' });
  openFileLink(r.url);
}

export function openFileLink(url: string) {
  const a = Object.assign(document.createElement('a'), { href: url, rel: 'noopener' });
  a.click();
}

/** D-07: page-based list response. */
export type Paged<T> = { items: T[]; page: number; pageSize: number; total: number };
