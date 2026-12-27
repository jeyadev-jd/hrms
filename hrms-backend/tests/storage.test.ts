/**
 * Object store contract (FR-DOC-003, CR-18). Runs against the configured driver: local by default;
 * `npm run test:s3` runs it (and the document upload/download tests) against the S3-compatible store.
 */
import { describe, expect, it } from 'vitest';
import { getObject, objectSize, pingStorage, putObject, removeObject, storageDriverName, streamObject } from '../src/lib/storage';

const read = async (s: NodeJS.ReadableStream) => { const parts: Buffer[] = []; for await (const c of s) parts.push(Buffer.from(c as Buffer)); return Buffer.concat(parts); };

describe(`storage driver (${storageDriverName()})`, () => {
  it('is reachable', async () => { await expect(pingStorage()).resolves.toBeUndefined(); });

  it('puts, reads, streams, sizes and removes an object', async () => {
    const data = Buffer.from(`hello ${Date.now()}`);
    const key = await putObject('documents', data);
    expect(key).toMatch(/^documents\/\d{4}\/[0-9a-f-]{36}$/);
    expect((await getObject(key)).equals(data)).toBe(true);
    expect((await read(await streamObject(key))).equals(data)).toBe(true);
    expect(await objectSize(key)).toBe(data.length);
    await removeObject(key);
    await expect(streamObject(key)).rejects.toBeTruthy();
  });

  it('refuses keys outside the pattern (no path traversal)', async () => {
    await expect(getObject('../../etc/passwd')).rejects.toThrow('bad storage key');
    await expect(streamObject('documents/2026/../../x')).rejects.toThrow('bad storage key');
  });
});
