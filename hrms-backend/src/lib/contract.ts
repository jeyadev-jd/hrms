/**
 * S-06 / D-07: API contract capture. Off unless CONTRACT_CAPTURE_DIR is set (never in production).
 *
 * While the test suite runs, every `parse(schema, req.body|req.query|req.params)` records the real zod schema
 * for that route, and every JSON response records its status and shape. scripts/build-openapi.ts turns the
 * captured files into docs/api/openapi.json, so the published contract is what the code enforces, not a guess.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import type { ZodTypeAny } from 'zod';

const DIR = process.env.NODE_ENV !== 'production' ? process.env.CONTRACT_CAPTURE_DIR : undefined;
export const contractCapture = !!DIR;

const als = new AsyncLocalStorage<Request>();
const FILE = DIR ? path.join(DIR, `contract-${process.pid}-${randomUUID()}.json`) : '';

type JsonSchema = Record<string, unknown>;
interface Op { body?: JsonSchema; query?: JsonSchema; params?: JsonSchema; responses: Record<string, JsonSchema>; contentTypes: string[] }
const ops: Record<string, Op> = {};

const routeKey = (req: Request) => (req.route ? `${req.method} ${req.baseUrl}${req.route.path}` : null);

function flush() {
  if (!DIR) return;
  mkdirSync(DIR, { recursive: true });
  writeFileSync(FILE, JSON.stringify(ops));
}

/** Express middleware: makes the current request visible to parse(). */
export function contractMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!DIR) return next();
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    const k = routeKey(req);
    if (k) {
      const op = (ops[k] ??= { responses: {}, contentTypes: [] });
      const st = String(res.statusCode);
      op.responses[st] = mergeShape(op.responses[st], shapeOf(body));
      flush();
    }
    return json(body);
  };
  res.on('finish', () => {
    const k = routeKey(req);
    if (!k) return;
    const op = (ops[k] ??= { responses: {}, contentTypes: [] });
    const st = String(res.statusCode);
    op.responses[st] ??= {};
    const ct = String(res.getHeader('content-type') ?? '').split(';')[0];
    if (ct && !op.contentTypes.includes(ct)) op.contentTypes.push(ct);
    flush();
  });
  als.run(req, next);
}

/** Called from lib/validate.parse for every validated input. */
export function recordSchema(schema: ZodTypeAny, data: unknown) {
  const req = als.getStore();
  if (!req) return;
  const k = routeKey(req);
  if (!k) return;
  // Express 5 builds req.query afresh on every read, so it never matches by identity: compare by value.
  const where = data === req.body ? 'body' : data === req.params ? 'params' : JSON.stringify(data) === JSON.stringify(req.query) ? 'query' : null;
  if (!where) return;
  const op = (ops[k] ??= { responses: {}, contentTypes: [] });
  op[where] = zodToJson(schema);
  flush();
}

// ---------- zod v3 -> JSON Schema (the subset this codebase uses) ----------
type Def = { typeName: string; [k: string]: unknown };
export function zodToJson(s: ZodTypeAny): JsonSchema {
  const d = s._def as Def;
  switch (d.typeName) {
    case 'ZodObject': {
      const shape = (s as unknown as { shape: Record<string, ZodTypeAny> }).shape;
      const properties: Record<string, JsonSchema> = {};
      const required: string[] = [];
      for (const [k, v] of Object.entries(shape)) {
        properties[k] = zodToJson(v);
        if (!v.isOptional()) required.push(k);
      }
      return { type: 'object', properties, ...(required.length ? { required } : {}), ...(d.unknownKeys === 'strict' ? { additionalProperties: false } : {}) };
    }
    case 'ZodString': {
      const out: JsonSchema = { type: 'string' };
      for (const c of (d.checks as { kind: string; value?: unknown; regex?: RegExp }[]) ?? []) {
        if (c.kind === 'min') out.minLength = c.value;
        else if (c.kind === 'max') out.maxLength = c.value;
        else if (c.kind === 'uuid') out.format = 'uuid';
        else if (c.kind === 'email') out.format = 'email';
        else if (c.kind === 'datetime') out.format = 'date-time';
        else if (c.kind === 'date') out.format = 'date';
        else if (c.kind === 'url') out.format = 'uri';
        else if (c.kind === 'regex' && c.regex) {
          out.pattern = c.regex.source;
          if (c.regex.source === '^\\d{4}-\\d{2}-\\d{2}$') out.format = 'date';
        }
      }
      return out;
    }
    case 'ZodNumber': {
      const out: JsonSchema = { type: ((d.checks as { kind: string }[]) ?? []).some((c) => c.kind === 'int') ? 'integer' : 'number' };
      for (const c of (d.checks as { kind: string; value?: number; inclusive?: boolean }[]) ?? []) {
        if (c.kind === 'min') out[c.inclusive === false ? 'exclusiveMinimum' : 'minimum'] = c.value;
        if (c.kind === 'max') out[c.inclusive === false ? 'exclusiveMaximum' : 'maximum'] = c.value;
        if (c.kind === 'multipleOf') out.multipleOf = c.value;
      }
      return out;
    }
    case 'ZodBigInt': return { type: 'integer' };
    case 'ZodBoolean': return { type: 'boolean' };
    case 'ZodDate': return { type: 'string', format: 'date-time' };
    case 'ZodLiteral': return { const: d.value };
    case 'ZodEnum': return { type: 'string', enum: d.values };
    case 'ZodNativeEnum': return { enum: Object.values(d.values as object) };
    case 'ZodArray': {
      const out: JsonSchema = { type: 'array', items: zodToJson(d.type as ZodTypeAny) };
      if (d.minLength) out.minItems = (d.minLength as { value: number }).value;
      if (d.maxLength) out.maxItems = (d.maxLength as { value: number }).value;
      return out;
    }
    case 'ZodRecord': return { type: 'object', additionalProperties: zodToJson(d.valueType as ZodTypeAny) };
    case 'ZodUnion': case 'ZodDiscriminatedUnion': {
      const opts = d.options as ZodTypeAny[] | Map<unknown, ZodTypeAny>;
      return { anyOf: [...(opts instanceof Map ? opts.values() : opts)].map(zodToJson) };
    }
    case 'ZodOptional': return zodToJson(d.innerType as ZodTypeAny);
    case 'ZodNullable': return { anyOf: [zodToJson(d.innerType as ZodTypeAny), { type: 'null' }] };
    case 'ZodDefault': return { ...zodToJson(d.innerType as ZodTypeAny), default: (d.defaultValue as () => unknown)() };
    case 'ZodEffects': return zodToJson(d.schema as ZodTypeAny);
    case 'ZodPipeline': return zodToJson(d.in as ZodTypeAny);
    case 'ZodLazy': return {};
    default: return {};
  }
}

// ---------- response shapes (types only, never values) ----------
function shapeOf(v: unknown, depth = 0): JsonSchema {
  if (v === null) return { type: 'null' };
  if (Array.isArray(v)) return { type: 'array', items: v.length && depth < 4 ? v.slice(0, 5).map((x) => shapeOf(x, depth + 1)).reduce(mergeShape) : {} };
  if (v instanceof Date) return { type: 'string', format: 'date-time' };
  switch (typeof v) {
    case 'string': return { type: 'string', ...(/^\d{4}-\d{2}-\d{2}$/.test(v) ? { format: 'date' } : /^[0-9a-f-]{36}$/.test(v) ? { format: 'uuid' } : {}) };
    case 'number': return { type: Number.isInteger(v) ? 'integer' : 'number' };
    case 'boolean': return { type: 'boolean' };
    case 'object': {
      if (depth >= 4) return { type: 'object' };
      const properties: Record<string, JsonSchema> = {};
      for (const [k, x] of Object.entries(v as object)) properties[k] = shapeOf(x, depth + 1);
      return { type: 'object', properties };
    }
    default: return {};
  }
}

function mergeShape(a: JsonSchema | undefined, b: JsonSchema): JsonSchema {
  if (!a || !Object.keys(a).length) return b;
  if (a.type === 'integer' && b.type === 'number') return b;
  if (a.type === 'number' && b.type === 'integer') return a;
  if (a.type === 'null') return b.type === 'null' ? a : { ...b, nullable: true };
  if (b.type === 'null') return { ...a, nullable: true };
  if (a.type === 'object' && b.type === 'object') {
    const pa = (a.properties ?? {}) as Record<string, JsonSchema>, pb = (b.properties ?? {}) as Record<string, JsonSchema>;
    const properties: Record<string, JsonSchema> = { ...pa };
    for (const [k, v] of Object.entries(pb)) properties[k] = mergeShape(pa[k], v);
    return { ...a, properties };
  }
  if (a.type === 'array' && b.type === 'array') return { type: 'array', items: mergeShape(a.items as JsonSchema, (b.items ?? {}) as JsonSchema) };
  return a;
}
