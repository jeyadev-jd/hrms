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
