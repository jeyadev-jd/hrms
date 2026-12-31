import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { env } from '../config/env';

/**
 * Field encryption (FR-EMP-007, D-08). AES-256-GCM.
 *  v1.<iv>.<tag>.<ct>        legacy, always key "k1" (FIELD_ENCRYPTION_KEY)
 *  v2.<kid>.<iv>.<tag>.<ct>  current; the key id travels with the ciphertext so keys can rotate
 * scripts/rotate-field-keys.ts re-encrypts every stored value with the active key.
 */
/** Keyring text from every configured source: env, a mounted secret file, a KMS/secrets-manager command. */
function keyringSources(): string[] {
  const out = [env.FIELD_ENCRYPTION_KEYS ?? ''];
  if (env.FIELD_KEYS_FILE) {
    const st = fs.statSync(env.FIELD_KEYS_FILE);
    if (process.platform !== 'win32' && (st.mode & 0o077) !== 0) throw new Error('FIELD_KEYS_FILE must not be readable by group or others (chmod 600)');
    out.push(fs.readFileSync(env.FIELD_KEYS_FILE, 'utf8'));
  }
  if (env.FIELD_KEYS_COMMAND) {
    // Operator-supplied (never user input). Output is the keyring; it is not logged.
    out.push(execFileSync('/bin/sh', ['-c', env.FIELD_KEYS_COMMAND], { encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'ignore'] }));
  }
  return out;
}

function loadKeys(): Map<string, Buffer> {
  // A k1 in the keyring wins over FIELD_ENCRYPTION_KEY, which is optional when the keyring has every key.
  const keys = new Map<string, Buffer>();
  if (env.FIELD_ENCRYPTION_KEY) keys.set('k1', Buffer.from(env.FIELD_ENCRYPTION_KEY, 'base64'));
  for (const part of keyringSources().join(',').split(/[,\n]/).map((x) => x.trim()).filter(Boolean)) {
    const i = part.indexOf(':');
    const kid = part.slice(0, i), key = Buffer.from(part.slice(i + 1), 'base64');
    if (i < 1 || !/^[a-z0-9-]{1,16}$/.test(kid) || key.length !== 32) throw new Error('FIELD_ENCRYPTION_KEYS: bad entry');
    keys.set(kid, key);
  }
  if (!keys.has(env.FIELD_ENCRYPTION_KEY_ID)) throw new Error('FIELD_ENCRYPTION_KEY_ID names an unknown key');
  return keys;
}
const KEYS = loadKeys();
export const ACTIVE_KEY_ID = env.FIELD_ENCRYPTION_KEY_ID;

export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEYS.get(ACTIVE_KEY_ID)!, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v2', ACTIVE_KEY_ID, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

export function decrypt(blob: string): string {
  const parts = blob.split('.');
  let kid: string, iv: string, tag: string, ct: string;
  if (parts[0] === 'v1' && parts.length === 4) [kid, iv, tag, ct] = ['k1', parts[1], parts[2], parts[3]];
  else if (parts[0] === 'v2' && parts.length === 5) [kid, iv, tag, ct] = parts.slice(1) as [string, string, string, string];
  else throw new Error('unknown cipher version');
  const key = KEYS.get(kid);
  if (!key) throw new Error(`no key for kid ${kid}`);
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}

/** Key id a stored value was written with (for the rotation script). */
export const keyIdOf = (blob: string) => (blob.startsWith('v2.') ? blob.split('.')[1] : 'k1');

if (!env.BLIND_INDEX_KEY && !KEYS.has('k1')) throw new Error('Set BLIND_INDEX_KEY: it can only be derived from key k1, which is not loaded');
const BIDX_KEY = env.BLIND_INDEX_KEY
  ? Buffer.from(env.BLIND_INDEX_KEY, 'base64')
  : Buffer.from(crypto.hkdfSync('sha256', KEYS.get('k1')!, Buffer.alloc(0), 'hrms-blind-index-v1', 32));

/**
 * D-08 blind index: HMAC-SHA256 of the normalised value, scoped by purpose so the same number in two
 * fields gives different indexes. Used for uniqueness and lookup without decrypting. Never rotate this key
 * without recomputing every index column.
 */
export function blindIndex(purpose: 'tax_id' | 'national_id' | 'bank_account', value: string): string {
  const norm = value.replace(/[\s-]/g, '').toUpperCase();
  return crypto.createHmac('sha256', BIDX_KEY).update(`${purpose}:${norm}`).digest('hex');
}

export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

export function mask(value: string | null | undefined, visible = 4): string | null {
  if (!value) return null;
  return '•'.repeat(Math.max(0, value.length - visible)) + value.slice(-visible);
}
