/** FR-JUR-003 pack switch, FR-ATT-010 per-entity lock, FR-DOC-008 pack document types, India files from the pack. */
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { packCodeFor, regularRunFor } from '../src/modules/org/entities';
import { getPack } from '../src/packs/registry';
import { api, login, upload, type Session } from './helpers';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
let hr: Session;
beforeAll(async () => { hr = await login('hr@example.com'); });

describe('jurisdiction changes and entity scope', () => {
  it('FR-JUR-003: a pack switch starts on the 1st, after the current pack, and keeps history', async () => {
    const e = await api(hr).post('/legal-entities', { code: 'SW-1', name: 'Switch Co', pack: 'IN', packFrom: '2026-01-01' });
    expect((await api(hr).patch(`/legal-entities/${e.body.id}`, { version: e.body.version, pack: 'AE' })).status).toBe(422);
    expect((await api(hr).patch(`/legal-entities/${e.body.id}`, { version: e.body.version, pack: 'AE', packFrom: '2027-04-15' })).status).toBe(422);
    expect((await api(hr).patch(`/legal-entities/${e.body.id}`, { version: e.body.version, pack: 'AE', packFrom: '2025-04-01' })).status).toBe(422);
    const ok = await api(hr).patch(`/legal-entities/${e.body.id}`, { version: e.body.version, pack: 'AE', packFrom: '2027-04-01' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ pack: 'AE', country: 'AE', packHistory: [{ pack: 'IN', from: '2026-01-01', to: '2027-03-31' }] });
    const row = await prisma.legalEntity.findUniqueOrThrow({ where: { publicId: e.body.id } });
    expect(packCodeFor(row, new Date('2027-03-01'))).toBe('IN');
    expect(packCodeFor(row, new Date('2027-04-01'))).toBe('AE');
  });

  it('FR-ATT-010: a processed run of one entity does not lock another entity', async () => {
    const pay1 = await login('payroll@example.com');
    const dxb = await prisma.legalEntity.findUniqueOrThrow({ where: { code: 'GM-DXB' } });
    const run = await api(pay1).post('/payroll-runs', { period: '2027-05', legalEntityId: dxb.publicId });
    expect((await api(pay1).post(`/payroll-runs/${run.body.id}/process`)).status).toBe(200);
    const uae = await prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'AE00001' } });
    const ind = await prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'EMP00004' } });
    expect((await regularRunFor(prisma, uae.id, new Date('2027-05-01')))?.publicId).toBe(run.body.id);
    expect(await regularRunFor(prisma, ind.id, new Date('2027-05-01'))).toBeNull();
    // DB trigger: Indian attendance in May 2027 is still writable, the UAE employee's is not.
    const ins = (id: bigint) => prisma.$executeRaw`INSERT INTO attendance_days (employee_id, date, status, updated_at) VALUES (${id}, DATE '2027-05-10', 'present', now())`;
    expect(await ins(ind.id)).toBe(1);
    expect(await ins(uae.id)).toBe(0);
  });

  it('FR-DOC-008: upload types come from the employee pack; UAE IDs need an expiry date', async () => {
    const uae = await prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'AE00001' } });
    const ind = await prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'EMP00004' } });
    const types = (await api(hr).get(`/employees/${uae.publicId}/document-types`)).body.items.map((t: { code: string }) => t.code);
    expect(types).toContain('emirates_id');
    expect(types).not.toContain('pan');
    expect((await upload(hr, `/employees/${uae.publicId}/documents?type=pan&fileName=p.pdf`, PDF)).status).toBe(400);
    expect((await upload(hr, `/employees/${uae.publicId}/documents?type=emirates_id&fileName=e.pdf`, PDF)).status).toBe(400);
    expect((await upload(hr, `/employees/${uae.publicId}/documents?type=emirates_id&fileName=e.pdf&expiryDate=2029-01-01`, PDF)).status).toBe(201);
    expect((await upload(hr, `/employees/${ind.publicId}/documents?type=emirates_id&fileName=e.pdf&expiryDate=2029-01-01`, PDF)).status).toBe(400);
    expect((await upload(hr, `/employees/${ind.publicId}/documents?type=pan&fileName=p.pdf`, PDF)).status).toBe(201);
  });

  it('review R5: India statutory files are pack files', () => {
    expect(getPack('IN').files.map((f) => f.code)).toEqual(['neft', 'pf_ecr', 'esi', 'pt', 'tds']);
  });
});
