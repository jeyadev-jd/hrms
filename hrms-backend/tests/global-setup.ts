import { execFileSync, execSync } from 'node:child_process';

/** Fresh schema + synthetic seed in the dedicated test database. */
export default function setup() {
  const env = { ...process.env, DATABASE_URL: 'postgresql://hrms:hrms_dev_password@127.0.0.1:5544/hrms_test' };
  execFileSync('psql', ['-q', '-v', 'ON_ERROR_STOP=1', '-d', env.DATABASE_URL, '-c',
    'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'], { env, stdio: 'inherit' });
  execSync('npx prisma migrate deploy', { env, stdio: 'ignore' });
  execSync('npx tsx prisma/seed.ts', { env, stdio: 'ignore' });
}
