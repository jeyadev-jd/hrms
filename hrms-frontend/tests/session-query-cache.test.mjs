import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSessionQueryClient } from '../src/lib/query-cache.ts';

test('FR-PRV-004: employee caches have separate query identities and are disposable', () => {
  const key = ['leave-bal'];
  const first = createSessionQueryClient('first-user');
  const second = createSessionQueryClient('second-user');
  first.setQueryData(key, { available: 12 });
  assert.equal(second.getQueryData(key), undefined);
  second.setQueryData(key, { available: 6 });
  assert.notEqual(first.getQueryCache().getAll()[0].queryHash, second.getQueryCache().getAll()[0].queryHash);
  first.clear();
  assert.equal(first.getQueryData(key), undefined);
  assert.deepEqual(second.getQueryData(key), { available: 6 });
  assert.equal(createSessionQueryClient('first-user').getQueryData(key), undefined);
});

test('FR-PRV-004: an unrecoverable 401 clears prior protected query data', async () => {
  const client = createSessionQueryClient('first-user');
  client.setQueryData(['leave-bal'], { available: 12 });
  const denied = Object.assign(new Error('Session expired'), { status: 401 });
  await assert.rejects(client.fetchQuery({
    queryKey: ['profile'],
    queryFn: async () => { throw denied; },
  }), denied);
  assert.equal(client.getQueryData(['leave-bal']), undefined);
});
