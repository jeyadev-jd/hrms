import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env';
import { badRequest } from './errors';

/**
 * Local-disk object store (FR-DOC-003). Same interface an S3/MinIO adapter would offer:
 * put/get/remove by opaque key, plus short-lived signed download tokens.
 * Files live outside the web root and are never served statically.
 */
const root = path.resolve(env.STORAGE_DIR);

function full(key: string) {
  if (!/^[a-z0-9_-]+\/\d{4}\/[0-9a-f-]{36}$/.test(key)) throw new Error('bad storage key');
  return path.join(root, key);
}

export async function putObject(prefix: string, data: Buffer) {
  const key = `${prefix}/${new Date().getUTCFullYear()}/${randomUUID()}`;
  await mkdir(path.dirname(full(key)), { recursive: true, mode: 0o700 });
  await writeFile(full(key), data, { mode: 0o600, flag: 'wx' });
  return key;
}
export const getObject = (key: string) => readFile(full(key));
export const streamObject = (key: string) => createReadStream(full(key));
export const objectSize = async (key: string) => (await stat(full(key))).size;
export const removeObject = (key: string) => rm(full(key), { force: true });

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
