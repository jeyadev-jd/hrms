/**
 * Typed API calls generated from the contract (S-06 / D-07). Types come from api-schema.ts, which
 * docs/source/gen_client.py writes from docs/api/openapi.json. A backend shape change shows up here as a type error.
 *
 *   const runs = await call('/payroll-runs', 'get', { query: { page: 2 } });
 *   await call('/leave-requests/{id}/cancel', 'post', { path: { id } });
 */
import { api, qs } from './api';
import type { ApiBody, ApiMethod, ApiPath, ApiQuery, ApiResponse } from './api-schema';

type PathParams<P extends string> = P extends `${string}{${infer K}}${infer Rest}` ? { [k in K | keyof PathParams<Rest>]: string } : Record<never, string>;

type CallOpts<P extends ApiPath, M extends ApiMethod<P>> = {
  query?: ApiQuery<P, M>;
  idempotent?: boolean;
} & ([ApiBody<P, M>] extends [never] ? { body?: never } : { body: ApiBody<P, M> })
  & (keyof PathParams<P & string> extends never ? { path?: never } : { path: PathParams<P & string> });

/** Fill `{id}`-style segments; values are URL-encoded. */
export function fillPath(path: string, params: Record<string, string> = {}) {
  return path.replace(/\{(\w+)\}/g, (_, k: string) => {
    if (!(k in params)) throw new Error(`missing path parameter ${k} for ${path}`);
    return encodeURIComponent(params[k]);
  });
}

export function call<P extends ApiPath, M extends ApiMethod<P>>(path: P, method: M, ...[opts]: keyof PathParams<P & string> extends never ? [CallOpts<P, M>?] : [CallOpts<P, M>]) {
  const o = (opts ?? {}) as { query?: Record<string, unknown>; body?: unknown; path?: Record<string, string>; idempotent?: boolean };
  const url = fillPath(path as string, o.path) + (o.query ? qs(o.query) : '');
  return api<ApiResponse<P, M>>(url, { method: (method as string).toUpperCase(), body: o.body, idempotent: o.idempotent });
}

export type { ApiPath, ApiResponse, ApiBody, ApiQuery } from './api-schema';
