/**
 * D-08 key rotation and blind-index back-fill.
 *
 *   npx tsx scripts/rotate-field-keys.ts            dry run: counts what would change
 *   npx tsx scripts/rotate-field-keys.ts --apply    re-encrypts with FIELD_ENCRYPTION_KEY_ID and fills *_bidx
 *
 * Rotation steps: add the new key to FIELD_ENCRYPTION_KEYS (keep the old ones), set FIELD_ENCRYPTION_KEY_ID to it,
 * restart the API, run this with --apply, then the old key can be retired once the dry run shows 0 values on it.
 * Each row is updated in its own short transaction and only if its ciphertext has not changed in between,
 * so the script is safe to re-run and safe to run while the app is live. Values are never logged.
 */
import { prisma } from '../src/lib/prisma';
import { ACTIVE_KEY_ID, blindIndex, decrypt, encrypt, keyIdOf } from '../src/lib/crypto';

const apply = process.argv.includes('--apply');
const stats: Record<string, { rows: number; reencrypt: number; bidx: number; failed: number }> = {};
const bump = (t: string, k: 'rows' | 'reencrypt' | 'bidx' | 'failed') => {
  stats[t] ??= { rows: 0, reencrypt: 0, bidx: 0, failed: 0 };
  stats[t][k]++;
};
const fresh = (v: string | null) => (v && keyIdOf(v) !== ACTIVE_KEY_ID ? encrypt(decrypt(v)) : undefined);

async function employees() {
  const rows = await prisma.employee.findMany({
    where: { OR: [{ panNumber: { not: null } }, { aadhaarNumber: { not: null } }] },
    select: { id: true, panNumber: true, aadhaarNumber: true, panBidx: true, aadhaarBidx: true },
  });
  for (const r of rows) {
    bump('employees', 'rows');
    try {
      const pan = r.panNumber ? decrypt(r.panNumber) : null, aad = r.aadhaarNumber ? decrypt(r.aadhaarNumber) : null;
      const data: Record<string, string> = {};
      const p2 = fresh(r.panNumber), a2 = fresh(r.aadhaarNumber);
      if (p2) data.panNumber = p2;
      if (a2) data.aadhaarNumber = a2;
      if (p2 || a2) bump('employees', 'reencrypt');
      if (pan && r.panBidx !== blindIndex('tax_id', pan)) data.panBidx = blindIndex('tax_id', pan);
      if (aad && r.aadhaarBidx !== blindIndex('national_id', aad)) data.aadhaarBidx = blindIndex('national_id', aad);
      if (data.panBidx || data.aadhaarBidx) bump('employees', 'bidx');
      if (apply && Object.keys(data).length)
        await prisma.employee.updateMany({ where: { id: r.id, panNumber: r.panNumber, aadhaarNumber: r.aadhaarNumber }, data });
    } catch (e) {
      bump('employees', 'failed');
      console.error(`employee ${r.id}: ${(e as Error).message.split('\n')[0]}`); // P2002 = duplicate PAN/Aadhaar to resolve by hand
    }
  }
}

async function bankAccounts() {
  const rows = await prisma.bankAccount.findMany({ select: { id: true, accountNo: true, accountBidx: true } });
  for (const r of rows) {
    bump('bank_accounts', 'rows');
    try {
      const plain = decrypt(r.accountNo);
      const data: Record<string, string> = {};
      const c = fresh(r.accountNo);
      if (c) { data.accountNo = c; bump('bank_accounts', 'reencrypt'); }
      if (r.accountBidx !== blindIndex('bank_account', plain)) { data.accountBidx = blindIndex('bank_account', plain); bump('bank_accounts', 'bidx'); }
      if (apply && Object.keys(data).length) await prisma.bankAccount.updateMany({ where: { id: r.id, accountNo: r.accountNo }, data });
    } catch (e) {
      bump('bank_accounts', 'failed');
      console.error(`bank_account ${r.id}: ${(e as Error).message.split('\n')[0]}`);
    }
  }
}

async function simple(table: 'users' | 'profile_change_requests') {
  const rows = table === 'users'
    ? (await prisma.user.findMany({ where: { mfaSecret: { not: null } }, select: { id: true, mfaSecret: true } })).map((r) => ({ id: r.id, v: r.mfaSecret! }))
    : (await prisma.profileChangeRequest.findMany({ select: { id: true, newValue: true } })).map((r) => ({ id: r.id, v: r.newValue }));
  for (const r of rows) {
    bump(table, 'rows');
    try {
      const c = fresh(r.v);
      if (!c) continue;
      bump(table, 'reencrypt');
      if (!apply) continue;
      if (table === 'users') await prisma.user.updateMany({ where: { id: r.id, mfaSecret: r.v }, data: { mfaSecret: c } });
      else await prisma.profileChangeRequest.updateMany({ where: { id: r.id, newValue: r.v }, data: { newValue: c } });
    } catch (e) {
      bump(table, 'failed');
      console.error(`${table} ${r.id}: ${(e as Error).message.split('\n')[0]}`);
    }
  }
}

async function main() {
  await employees();
  await bankAccounts();
  await simple('users');
  await simple('profile_change_requests');
  console.log(`${apply ? 'APPLIED' : 'DRY RUN'} · active key ${ACTIVE_KEY_ID}`);
  console.table(stats);
}
main().finally(() => prisma.$disconnect());
