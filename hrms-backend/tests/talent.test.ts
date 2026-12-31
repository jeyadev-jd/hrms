/** FR-LTR-005 assets, FR-LTR-006 training, FR-LTR-003 performance, FR-LTR-001 recruitment. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { settingVersion, api, login, type Session } from './helpers';

const prisma = new PrismaClient();
let emp: Session, emp2: Session, hr: Session, mgr: Session;
const pid = async (code: string) => (await prisma.employee.findUniqueOrThrow({ where: { employeeCode: code } })).publicId;
const run = Date.now().toString(36);
const today = () => new Date().toISOString().slice(0, 10);

beforeAll(async () => {
  [emp, emp2, hr, mgr] = await Promise.all([login('employee@example.com'), login('employee2@example.com'), login('hr@example.com'), login('manager@example.com')]);
});
afterAll(async () => { await prisma.$disconnect(); });

describe('FR-LTR-005 assets', () => {
  it('allows one concurrent issue and one return, then permits reassignment', async () => {
    const c = await api(hr).post('/assets', { code: `RACE-${run}`, name: 'Shared laptop', category: 'laptop' });
    expect(c.status).toBe(201);
    const url = `/assets/${c.body.id}`;
    const ids = await Promise.all([pid('EMP00004'), pid('EMP00005')]);
    const issue = (employeeId: string) => api(hr).post(`${url}/assign`, { employeeId });
    const results = await Promise.all(ids.map(issue));
    expect(results.map(r => r.status).sort()).toEqual([200, 422]);
    expect(results.find(r => r.status === 422)?.body.code).toBe('NOT_IN_STOCK');
    const open = () => prisma.assetAssignment.findMany({
      where: { asset: { publicId: c.body.id }, returnedAt: null }, include: { employee: true },
    });
    const holders = await open();
    expect(holders).toHaveLength(1);
    expect(holders[0].employee.publicId).toBe(ids[results.findIndex(r => r.status === 200)]);
    const returns = await Promise.all(ids.map(() => api(hr).post(`${url}/return`, { condition: 'Good' })));
    expect(returns.map(r => r.status).sort()).toEqual([200, 422]);
    expect(returns.find(r => r.status === 422)?.body.code).toBe('NOT_ASSIGNED');
    expect(await open()).toHaveLength(0);
    expect((await issue(ids[results.findIndex(r => r.status === 422)])).status).toBe(200);
    expect(await open()).toHaveLength(1);
  });

  it('HR adds, issues and takes back an asset; one holder at a time; employee sees own only', async () => {
    const c = await api(hr).post('/assets', { code: `LT-${run}`, name: 'Laptop 14"', category: 'laptop', serialNo: 'SN-1' });
    expect(c.status).toBe(201);
    expect((await api(hr).post('/assets', { code: `LT-${run}`, name: 'x', category: 'x' })).status).toBe(409);
    expect((await api(emp).post('/assets', { code: 'X', name: 'x', category: 'x' })).status).toBe(403);
    const ravi = await pid('EMP00004');
    const a = await api(hr).post(`/assets/${c.body.id}/assign`, { employeeId: ravi });
    expect(a.status).toBe(200);
    expect(a.body.holder.employeeId).toBe(ravi);
    expect((await api(hr).post(`/assets/${c.body.id}/assign`, { employeeId: await pid('EMP00005') })).body.code).toBe('NOT_IN_STOCK');
    expect((await api(hr).patch(`/assets/${c.body.id}`, { status: 'retired', version: a.body.version })).body.code).toBe('ASSIGNED');
    const mine = await api(emp).get('/me/assets');
    expect(mine.body.items.some((x: { asset: { code: string } }) => x.asset.code === `LT-${run}`)).toBe(true);
    expect((await api(emp).get(`/employees/${await pid('EMP00005')}/assets`)).status).toBe(403);
    expect((await api(emp).get('/assets')).status).toBe(403);
    const r = await api(hr).post(`/assets/${c.body.id}/return`, { condition: 'Good' });
    expect(r.body).toMatchObject({ status: 'in_stock', holder: null });
    expect((await api(hr).patch(`/assets/${c.body.id}`, { name: 'Laptop', version: 1 })).status).toBe(409); // stale version
  });
});

describe('FR-LTR-006 training', () => {
  it('enrols people, completes with certificate expiry, employee sees own record', async () => {
    const p = await api(hr).post('/training-programs', { title: `Fire safety ${run}`, startsOn: today(), endsOn: today(), mandatory: true, certificateValidMonths: 12 });
    expect(p.status).toBe(201);
    expect((await api(hr).post('/training-programs', { title: 'x', startsOn: '2026-02-02', endsOn: '2026-02-01' })).status).toBe(422);
    const e = await api(hr).post(`/training-programs/${p.body.id}/enroll`, { employeeIds: [await pid('EMP00004'), await pid('EMP00005')] });
    expect(e.body).toEqual({ added: 2, already: 0 });
    expect((await api(hr).post(`/training-programs/${p.body.id}/enroll`, { employeeIds: [await pid('EMP00004')] })).body).toEqual({ added: 0, already: 1 });
    const list = await api(hr).get(`/training-programs/${p.body.id}/enrollments`);
    const ravi = list.body.items.find((x: { employee: { code: string } }) => x.employee.code === 'EMP00004');
    const done = await api(hr).post(`/training-enrollments/${ravi.id}/complete`, { completedOn: today() });
    const exp = new Date(today()); exp.setUTCMonth(exp.getUTCMonth() + 12);
    expect(done.body).toMatchObject({ status: 'completed', completedOn: today(), certificateExpires: exp.toISOString().slice(0, 10) });
    expect((await api(hr).post(`/training-enrollments/${ravi.id}/complete`, {})).status).toBe(409);
    const mine = await api(emp).get('/me/training');
    expect(mine.body.items.find((x: { program: { title: string } }) => x.program.title === `Fire safety ${run}`)).toMatchObject({ status: 'completed', certificate: 'valid' });
    expect((await api(emp).post(`/training-programs/${p.body.id}/enroll`, { employeeIds: [await pid('EMP00005')] })).status).toBe(403);
    // A manager sees only their team in the enrolment list.
    const team = await api(mgr).get(`/training-programs/${p.body.id}/enrollments`);
    expect(team.body.items.every((x: { employee: { code: string } }) => ['EMP00004', 'EMP00005'].includes(x.employee.code))).toBe(true);
  });
});

describe('FR-LTR-003 performance', () => {
  it('cycle opens, employee sets goals and self-reviews, manager reviews, HR finalises, cycle closes', async () => {
    // Close any earlier test cycle's leftover reviews do not matter: each cycle is separate.
    const c = await api(hr).post('/performance-cycles', { name: `H2 ${run}`, startsOn: '2026-07-01', endsOn: '2026-12-31' });
    expect(c.status).toBe(201);
    const o = await api(hr).post(`/performance-cycles/${c.body.id}/open`);
    expect(o.status).toBe(200);
    expect(o.body.created).toBeGreaterThan(3);
    const mine = (await api(emp).get(`/performance-reviews?cycleId=${c.body.id}`)).body.items;
    expect(mine).toHaveLength(1); // own scope
    let r = mine[0];
    expect((await api(emp).put(`/performance-reviews/${r.id}/goals`, { goals: [{ title: 'Ship X', weight: 60 }], version: r.version })).body.code).toBe('WEIGHTS');
    r = (await api(emp).put(`/performance-reviews/${r.id}/goals`, { goals: [{ title: 'Ship X', kpi: 'On time', weight: 60 }, { title: 'Mentor', weight: 40 }], version: r.version })).body;
    expect(r.goals).toHaveLength(2);
    // The manager cannot act before the self-review.
    expect((await api(mgr).post(`/performance-reviews/${r.id}/manager`, { comment: 'x', rating: 3, version: r.version })).body.code).toBe('STAGE');
    const scores = Object.fromEntries(r.goals.map((g: { id: string }) => [g.id, 4]));
    expect((await api(emp).post(`/performance-reviews/${r.id}/self`, { comment: 'Good half', rating: 4, scores: {}, version: r.version })).body.code).toBe('SCORES');
    r = (await api(emp).post(`/performance-reviews/${r.id}/self`, { comment: 'Good half', rating: 4, scores, version: r.version })).body;
    expect(r.status).toBe('manager');
    // A peer cannot see or review it.
    expect((await api(emp2).get(`/performance-reviews/${r.id}`)).status).toBe(403);
    r = (await api(mgr).post(`/performance-reviews/${r.id}/manager`, { comment: 'Agree', rating: 4, scores, version: r.version })).body;
    expect(r.status).toBe('hr');
    expect((await api(mgr).post(`/performance-reviews/${r.id}/finalise`, { finalRating: 4, outcome: 'increment', version: r.version })).status).toBe(403);
    r = (await api(hr).post(`/performance-reviews/${r.id}/finalise`, { finalRating: 4, outcome: 'increment', version: r.version })).body;
    expect(r).toMatchObject({ status: 'closed', finalRating: 4, outcome: 'increment' });
    // Cannot close while others are open.
    expect((await api(hr).post(`/performance-cycles/${c.body.id}/close`)).body.code).toBe('REVIEWS_PENDING');
  });
});

describe('FR-LTR-001 recruitment', () => {
  it('opening → application → interview → feedback → offer → hired closes the opening', async () => {
    const o = await api(hr).post('/job-openings', { title: `Accountant ${run}`, openings: 1 });
    expect(o.status).toBe(201);
    expect((await api(mgr).get('/job-openings')).status).toBe(403); // candidate data is HR only
    const a = await api(hr).post(`/job-openings/${o.body.id}/applications`, { name: 'Test Candidate', email: `cand-${run}@example.com`, source: 'referral' });
    expect(a.status).toBe(201);
    expect((await api(hr).post(`/job-openings/${o.body.id}/applications`, { name: 'Test Candidate', email: `cand-${run}@example.com` })).status).toBe(409);
    let app = (await api(hr).post(`/applications/${a.body.id}/stage`, { stage: 'screening', version: a.body.version })).body;
    expect(app.stage).toBe('screening');
    expect((await api(hr).post(`/applications/${app.id}/offer`, { annualCtc: 600000, joiningDate: '2099-01-01', version: app.version })).body.code).toBe('STAGE');
    const past = new Date(Date.now() - 3_600_000).toISOString();
    app = (await api(hr).post(`/applications/${app.id}/interviews`, { scheduledAt: past, interviewerId: await pid('EMP00003') })).body;
    expect(app.stage).toBe('interview');
    // The interviewer sees name and opening only, and gives feedback once.
    const mine = (await api(mgr).get('/me/interviews')).body.items.find((i: { opening: string }) => i.opening === `Accountant ${run}`);
    expect(mine).not.toHaveProperty('email');
    expect((await api(emp).post(`/interviews/${mine.id}/feedback`, { result: 'pass', feedback: 'x' })).status).toBe(403);
    expect((await api(mgr).post(`/interviews/${mine.id}/feedback`, { result: 'pass', feedback: 'Strong basics' })).status).toBe(200);
    expect((await api(mgr).post(`/interviews/${mine.id}/feedback`, { result: 'fail', feedback: 'x' })).status).toBe(409);
    app = (await api(hr).get(`/job-openings/${o.body.id}/applications`)).body.items[0];
    const off = await api(hr).post(`/applications/${app.id}/offer`, { annualCtc: 600000, currency: 'INR', joiningDate: '2099-01-01', version: app.version });
    expect(off.status).toBe(201);
    expect(off.body.stage).toBe('offer');
    const acc = await api(hr).post(`/offers/${off.body.offer.id}/status`, { status: 'accepted' });
    expect(acc.body.stage).toBe('hired');
    expect((await api(hr).get(`/job-openings?status=closed`)).body.items.some((x: { id: string }) => x.id === o.body.id)).toBe(true);
    expect((await api(hr).post(`/job-openings/${o.body.id}/applications`, { name: 'Late', email: `late-${run}@example.com` })).body.code).toBe('NOT_OPEN');
  });
  it('switching the recruitment module off hides its routes', async () => {
    const admin = await login('admin@example.com');
    const before = (await prisma.setting.findUnique({ where: { key: 'platform.modules' } }))?.value ?? null;
    await api(admin).put('/settings/platform.modules', { version: await settingVersion('platform.modules'), value: { recruitment: false } });
    expect((await api(hr).get('/job-openings')).body.code).toBe('MODULE_DISABLED');
    if (before === null) await prisma.setting.deleteMany({ where: { key: 'platform.modules' } });
    else await api(admin).put('/settings/platform.modules', { version: await settingVersion('platform.modules'), value: before as object });
    await api(admin).put('/settings/platform.modules', { version: await settingVersion('platform.modules'), value: { recruitment: true } });
    expect((await api(hr).get('/job-openings')).status).toBe(200);
  });
  it('today helper', () => { expect(today()).toMatch(/^\d{4}-/); });
});
