/**
 * Virus scanning of uploads (security checklist; FR-DOC-003). Talks to clamd over TCP with the INSTREAM command,
 * no extra package. Policy:
 * - CLAMAV_HOST set: every upload is scanned; infected -> 422, scanner unreachable -> 503 (fail closed).
 * - CLAMAV_HOST unset: production refuses uploads (503) so files are never stored unscanned;
 *   development and tests store them and log that scanning is off.
 */
import net from 'node:net';
import { env, isProd } from '../config/env';
import { AppError, unprocessable } from './errors';
import { logger } from './logger';

export type ScanResult = { clean: true } | { clean: false; signature: string };
type Scanner = (data: Buffer) => Promise<ScanResult>;

export function clamdScan(data: Buffer, host = env.CLAMAV_HOST!, port = env.CLAMAV_PORT, timeoutMs = 30_000): Promise<ScanResult> {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host, port });
    const chunks: Buffer[] = [];
    sock.setTimeout(timeoutMs, () => sock.destroy(new Error('clamd timeout')));
    sock.on('error', reject);
    sock.on('data', (c) => chunks.push(Buffer.from(c)));
    sock.on('end', () => {
      const reply = Buffer.concat(chunks).toString('utf8').replace(/\0/g, '').trim(); // "stream: OK" | "stream: Eicar-Signature FOUND"
      if (/: OK$/.test(reply)) resolve({ clean: true });
      else if (/ FOUND$/.test(reply)) resolve({ clean: false, signature: reply.replace(/^.*?: /, '').replace(/ FOUND$/, '') });
      else reject(new Error(`clamd: ${reply || 'no reply'}`));
    });
    sock.on('connect', () => {
      sock.write('zINSTREAM\0');
      for (let i = 0; i < data.length; i += 64 * 1024) {
        const part = data.subarray(i, i + 64 * 1024);
        const len = Buffer.alloc(4); len.writeUInt32BE(part.length);
        sock.write(len); sock.write(part);
      }
      sock.write(Buffer.alloc(4)); // zero-length chunk ends the stream
    });
  });
}

let scanner: Scanner | null = null;
/** Tests only: install a fake scanner (null = back to the configured one). */
export const setScanner = (s: Scanner | null) => { scanner = s; };

/** Throws unless the upload is clean (or scanning is deliberately off outside production). */
export async function assertClean(data: Buffer, fileName: string) {
  const s = scanner ?? (env.CLAMAV_HOST ? (b: Buffer) => clamdScan(b) : null);
  if (!s) {
    if (isProd) throw new AppError(503, 'SCANNER_UNAVAILABLE', 'Uploads are disabled: virus scanning is not configured');
    logger.warn({ fileName }, 'upload stored without virus scan: CLAMAV_HOST not set (development only)');
    return;
  }
  let r: ScanResult;
  try { r = await s(data); }
  catch (e) {
    logger.error({ err: (e as Error).message }, 'virus scanner unreachable');
    throw new AppError(503, 'SCANNER_UNAVAILABLE', 'Virus scanning is unavailable. Try again in a few minutes.');
  }
  if (!r.clean) {
    logger.warn({ fileName, signature: r.signature }, 'upload rejected: malware detected');
    throw unprocessable('This file was flagged by the virus scanner and was not saved', 'MALWARE_DETECTED');
  }
}

/** For monitoring: PING/PONG. */
export function clamdPing(host = env.CLAMAV_HOST!, port = env.CLAMAV_PORT): Promise<void> {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host, port });
    let reply = '';
    sock.setTimeout(3000, () => sock.destroy(new Error('timeout')));
    sock.on('error', reject);
    sock.on('data', (c) => { reply += c.toString(); });
    sock.on('end', () => (reply.includes('PONG') ? resolve() : reject(new Error(reply || 'no reply'))));
    sock.on('connect', () => sock.write('zPING\0'));
  });
}
