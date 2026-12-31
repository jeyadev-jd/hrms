import express from 'express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { idempotent } from '../src/middleware/idempotency';
import { errorHandler } from '../src/middleware/core';
import { prisma } from '../src/lib/prisma';
import { describe, expect, it } from 'vitest';
import { api, login } from './helpers';

// D-07: same key + same body replays the stored response; same key + different body is rejected.
describe('Idempotency-Key request matching', () => {
  it('replays the same request and rejects a different one', async () => {
    const hr = await login('hr@example.com');
    const run = Date.now().toString(36);
    const body = { firstName: 'Idem', lastName: run, joiningDate: '2026-12-01' };
    const key = `idem-${run}`;
    const first = await api(hr).post('/employees', body).set('Idempotency-Key', key);
    expect(first.status).toBe(201);
    // same body, different key order: still the same request
    const again = await api(hr).post('/employees', { joiningDate: '2026-12-01', lastName: run, firstName: 'Idem' }).set('Idempotency-Key', key);
    expect(again.status).toBe(201);
    expect(again.headers['idempotent-replay']).toBe('true');
    expect(again.body.id).toBe(first.body.id);
    const other = await api(hr).post('/employees', { ...body, lastName: `${run}x` }).set('Idempotency-Key', key);
    expect(other.status).toBe(422);
  });
});

// FR-VAL-007 / NK-6. Hold the handler open so the second request must see a pending claim.
describe('Idempotency-Key reservation', () => {
  it('admits only one handler and makes its result available immediately', async () => {
    const key = randomUUID();
    const app = express();
    let calls = 0;
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const ready = new Promise<void>((resolve) => { started = resolve; });
    app.use(express.json(), (req, _res, next) => {
      Object.assign(req, { auth: { userId: 1n } });
      next();
    });
    app.post('/submit', idempotent, async (_req, res) => {
      calls++;
      started();
      if (calls === 1) await gate;
      res.status(201).json({ calls });
    });
    app.use(errorHandler);
    const submit = (amount = 10) => request(app).post('/submit').set('Idempotency-Key', key).send({ amount });
    const first = submit().then((response) => response);
    try {
      await Promise.race([ready, first]);
      const duplicate = await submit();
      expect(duplicate.status).toBe(409);
      expect(duplicate.body.code).toBe('IDEMPOTENCY_IN_PROGRESS');
      expect(duplicate.headers['retry-after']).toBe('1');
      expect((await submit(20)).status).toBe(422);
    } finally {
      release();
      await first;
    }
    expect((await first).status).toBe(201);
    const replay = await submit();
    expect(replay.headers['idempotent-replay']).toBe('true');
    expect(replay.body).toEqual({ calls: 1 });
    expect(calls).toBe(1);
  });

  it('releases invalid input and permits reuse after expiry', async () => {
    const hr = await login('hr@example.com');
    const key = randomUUID();
    const submit = (lastName: string) => api(hr).post('/employees', {
      firstName: 'Idem', lastName, joiningDate: '2026-12-01',
    }).set('Idempotency-Key', key);
    expect((await api(hr).post('/employees', {}).set('Idempotency-Key', key)).status).toBe(400);
    expect((await submit('Before')).status).toBe(201);
    await prisma.idempotencyKey.updateMany({ where: { key }, data: { createdAt: new Date(0) } });
    expect((await submit('After')).status).toBe(201);
  });
});
