import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { env } from '../config/env';
import { badRequest } from './errors';

/**
 * Object store (FR-DOC-003, CR-18). Two drivers behind one interface: put/get/stream/size/remove by opaque key,
 * plus short-lived signed download tokens (below). Files are never served statically; downloads stream through the
 * API after the signed token is checked.
 * - local: files under STORAGE_DIR (single API instance only).
 * - s3:    any S3-compatible store (AWS S3, SeaweedFS, MinIO). Shared by every API instance and the worker (NFR-SCL-001).
 *          Objects are written with server-side encryption (S3_SSE, AES256 by default). Keys are random UUIDs, and
 *          IfNoneMatch asks the store never to overwrite (AWS S3 honours it; some S3-compatible stores ignore it).
 */
const KEY_RE = /^[a-z0-9_-]+\/\d{4}\/[0-9a-f-]{36}$/;
const checkKey = (key: string) => { if (!KEY_RE.test(key)) throw new Error('bad storage key'); return key; };
const newKey = (prefix: string) => checkKey(`${prefix}/${new Date().getUTCFullYear()}/${randomUUID()}`);

interface Driver {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  stream(key: string): Promise<Readable>;
  size(key: string): Promise<number>;
  remove(key: string): Promise<void>;
  ping(): Promise<void>;
}

const root = path.resolve(env.STORAGE_DIR);
const full = (key: string) => path.join(root, checkKey(key));
const localDriver: Driver = {
  async put(key, data) {
    await mkdir(path.dirname(full(key)), { recursive: true, mode: 0o700 });
    await writeFile(full(key), data, { mode: 0o600, flag: 'wx' });
  },
  async get(key) { return readFile(full(key)); },
  async stream(key) { await access(full(key)); return createReadStream(full(key)); },
  async size(key) { return (await stat(full(key))).size; },
  async remove(key) { await rm(full(key), { force: true }); },
  async ping() { await mkdir(root, { recursive: true, mode: 0o700 }); await access(root); },
};

function s3Driver(): Driver {
  if (!env.S3_BUCKET) throw new Error('STORAGE_DRIVER=s3 needs S3_BUCKET');
  const client = new S3Client({
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    credentials: env.S3_ACCESS_KEY_ID ? { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? '' } : undefined,
  });
  const Bucket = env.S3_BUCKET;
  return {
    async put(key, data) {
      // IfNoneMatch: never overwrite an existing object (same guarantee as the local driver's 'wx').
      await client.send(new PutObjectCommand({ Bucket, Key: checkKey(key), Body: data, ...(env.S3_SSE === 'AES256' && { ServerSideEncryption: 'AES256' }), IfNoneMatch: '*' }));
    },
    async get(key) {
      const r = await client.send(new GetObjectCommand({ Bucket, Key: checkKey(key) }));
      return Buffer.from(await r.Body!.transformToByteArray());
    },
    async stream(key) { return (await client.send(new GetObjectCommand({ Bucket, Key: checkKey(key) }))).Body as Readable; },
    async size(key) { return (await client.send(new HeadObjectCommand({ Bucket, Key: checkKey(key) }))).ContentLength ?? 0; },
    async remove(key) { await client.send(new DeleteObjectCommand({ Bucket, Key: checkKey(key) })); },
    async ping() { await client.send(new HeadObjectCommand({ Bucket, Key: 'health/0000/00000000-0000-0000-0000-000000000000' })).catch((e: { name?: string; $metadata?: { httpStatusCode?: number } }) => { if (e?.$metadata?.httpStatusCode !== 404 && e?.name !== 'NotFound') throw e; }); },
  };
}

let driver: Driver | null = null;
const d = () => (driver ??= env.STORAGE_DRIVER === 's3' ? s3Driver() : localDriver);
/** Tests only: swap the driver. */
export const setStorageDriver = (x: Driver | null) => { driver = x; };
export const storageDriverName = () => env.STORAGE_DRIVER;

export async function putObject(prefix: string, data: Buffer) {
  const key = newKey(prefix);
  await d().put(key, data);
  return key;
}
export const getObject = (key: string) => d().get(key);
/** Resolves only when the object exists, so callers can 404 before sending headers. */
export const streamObject = (key: string) => d().stream(key);
export const objectSize = (key: string) => d().size(key);
export const removeObject = (key: string) => d().remove(key);
export const pingStorage = () => d().ping();

// ---- signed download tokens: key|name|mime|expiry, HMAC with the access-token secret ----
const sign = (s: string) => createHmac('sha256', env.ACCESS_TOKEN_SECRET).update(`file:${s}`).digest('base64url');

export function signDownload(key: string, fileName: string, mime: string, ttlSec = 300) {
  const body = Buffer.from(JSON.stringify({ k: key, n: fileName, m: mime, e: Math.floor(Date.now() / 1000) + ttlSec })).toString('base64url');
  return `${body}.${sign(body)}`;
}
export function verifyDownload(token: string) {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(sign(body));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const v = JSON.parse(Buffer.from(body, 'base64url').toString()) as { k: string; n: string; m: string; e: number };
  return v.e >= Date.now() / 1000 ? v : null;
}

// ---- content sniffing (FR-DOC-002): trust magic bytes, not the extension or the client's MIME ----
const SIGS: { mime: string; ext: string[]; test: (b: Buffer) => boolean }[] = [
  { mime: 'application/pdf', ext: ['pdf'], test: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  { mime: 'image/png', ext: ['png'], test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/jpeg', ext: ['jpg', 'jpeg'], test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: ['docx'],
    test: (b) => b.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && b.includes(Buffer.from('word/')),
  },
  {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: ['xlsx'],
    test: (b) => b.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && b.includes(Buffer.from('xl/')),
  },
];
export const MAX_UPLOAD = 10 * 1024 * 1024;

export function sniff(data: Buffer, fileName: string, allowed: string[]) {
  if (!data.length) throw badRequest('Empty file');
  if (data.length > MAX_UPLOAD) throw badRequest('File larger than 10 MB');
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  const hit = SIGS.find((s) => allowed.includes(s.mime) && s.test(data));
  if (!hit) throw badRequest(`File type not allowed (${allowed.map((m) => SIGS.find((s) => s.mime === m)?.ext[0]).join(', ')})`);
  if (!hit.ext.includes(ext)) throw badRequest('File extension does not match its content');
  return hit.mime;
}
export const DOC_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
export const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Strip path parts and control characters from a client-supplied file name. */
export const safeName = (n: string) => n.replace(/^.*[\\/]/, '').replace(/[^\w.\- ()]/g, '_').slice(0, 150) || 'file';
