import { describe, expect, it, vi } from 'vitest';
import { api, login } from './helpers';
import { getPack } from '../src/packs/registry';
import { getSetting, SETTINGS } from '../src/lib/settings';

// NK-5 / FR-EXT-001: install a synthetic extension only in this test worker.
vi.mock('../src/packs/clients', () => ({
  CLIENT_EXTENSIONS: [{
    code: 'DEMO', name: 'Demo', base: 'AE', version: '1',
    settings: [{
      key: 'demo.allowance', label: 'Allowance', owner: 'hr', pack: 'AE+DEMO', help: 'Test allowance',
      fields: [
        { name: 'limit', type: 'integer', label: 'Limit', default: 10, min: 0, max: 50 },
        { name: 'enabled', type: 'boolean', label: 'Enabled', default: true },
      ],
    }, {
      key: 'demo.system', label: 'System option', owner: 'system', pack: 'AE+DEMO', help: 'Test system option',
      fields: [{ name: 'enabled', type: 'boolean', label: 'Enabled', default: false }],
    }],
  }, { code: 'EMPTY', name: 'No settings', base: 'AE', version: '1' }],
}));

describe('NK-5 client settings', () => {
  it('registers new declarations once without duplicating inherited settings', () => {
    const base = getPack('AE').settings;
    expect(getPack('AE+EMPTY').settings).toEqual(base);
    expect(getPack('AE+DEMO').settings).toHaveLength(base.length + 2);
    expect(base.some(d => d.key === 'demo.allowance')).toBe(false);
    expect(SETTINGS.filter(d => d.key === 'demo.allowance')).toHaveLength(1);
    expect(new Set(SETTINGS.map(d => d.key)).size).toBe(SETTINGS.length);
  });

  it('reads defaults, lists the setting and validates updates with the normal owner checks', async () => {
    const key = 'demo.allowance';
    expect(await getSetting(key)).toEqual({ limit: 10, enabled: true });
    await expect(getSetting('demo.unknown')).rejects.toThrow('Undeclared setting');
    const hr = api(await login('hr@example.com'));
    const list = await hr.get('/settings');
    expect(list.status).toBe(200);
    expect(list.body.items).toContainEqual(expect.objectContaining({ key, pack: 'AE+DEMO', owner: 'hr', isDefault: true }));
    expect((await hr.put('/settings/demo.system', { value: { enabled: true } })).status).toBe(403);
    expect((await hr.put('/settings/' + key, { value: { limit: 51 } })).status).toBe(400);
    expect((await hr.put('/settings/' + key, { value: { limit: 25 } })).status).toBe(204);
    expect(await getSetting(key)).toEqual({ limit: 25, enabled: true });
  });

  it('rejects a client key that would override a core declaration', async () => {
    vi.resetModules();
    vi.doMock('../src/packs/clients', () => ({
      CLIENT_EXTENSIONS: [{ settings: [{ key: 'payroll.policy', owner: 'hr' }] }],
    }));
    try {
      await expect(import('../src/lib/settings')).rejects.toThrow('Duplicate setting key: payroll.policy');
    } finally {
      vi.doUnmock('../src/packs/clients');
      vi.resetModules();
    }
  });
});
