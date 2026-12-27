/**
 * Virus scanning of uploads (security checklist). Fake scanner: infected -> 422 and nothing stored,
 * scanner down -> 503 (fail closed). With CLAMAV_HOST set (`npm run test:av`), the real clamd must flag the
 * standard EICAR test file (harmless by design) and pass a clean PDF.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { login, upload, type Session } from './helpers';
import { clamdScan, setScanner } from '../src/lib/scan';

const prisma = new PrismaClient();
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
// EICAR anti-malware test file: a harmless, industry-standard string every scanner reports as a test signature.
const EICAR = Buffer.from(['X5O!P%@AP[4\\PZX54(P^)7CC)7}$', 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'].join(''));
let emp: Session; let me: string;

beforeAll(async () => {
  emp = await login('employee@example.com');
  me = (await prisma.employee.findFirstOrThrow({ where: { user: { email: 'employee@example.com' } } })).publicId;
});
afterEach(() => setScanner(null));

describe('upload scanning', () => {
  it('rejects an infected file and stores nothing', async () => {
    setScanner(async () => ({ clean: false, signature: 'Test.Signature' }));
    const before = await prisma.document.count();
    const r = await upload(emp, `/employees/${me}/documents?type=pan&fileName=pan.pdf`, PDF);
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('MALWARE_DETECTED');
    expect(await prisma.document.count()).toBe(before);
  });

  it('fails closed when the scanner is unreachable', async () => {
    setScanner(async () => { throw new Error('ECONNREFUSED'); });
    const r = await upload(emp, `/employees/${me}/documents?type=pan&fileName=pan.pdf`, PDF);
    expect(r.status).toBe(503);
  });

  it('stores a clean file', async () => {
    setScanner(async () => ({ clean: true }));
    expect((await upload(emp, `/employees/${me}/documents?type=pan&fileName=pan.pdf`, PDF)).status).toBe(201);
  });
});

describe.runIf(!!process.env.CLAMAV_HOST)('real clamd', () => {
  it('flags EICAR and passes a clean PDF', async () => {
    expect(await clamdScan(EICAR)).toMatchObject({ clean: false });
    expect(await clamdScan(PDF)).toEqual({ clean: true });
  });
});
