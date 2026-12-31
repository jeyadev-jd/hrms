/**
 * AS Phase 3: sets up a new client on an empty, migrated database. See docs/OPERATIONS.md section 9.
 *
 *   node dist/bootstrap-client.js client.json              check the file and the database, change nothing
 *   node dist/bootstrap-client.js client.json --apply      set up, and email the admin a link to choose a password
 *   node dist/bootstrap-client.js client.json --apply --print-link   show the link here instead (no mail server yet)
 *
 * "-" reads the file from standard input.
 */
import { readFileSync } from 'node:fs';
import { ZodError } from 'zod';
import { prisma } from './lib/prisma';
import { env } from './config/env';
import { bootstrapClient, BootstrapError, clientConfig } from './provisioning/bootstrap';

class DryRun extends Error {}

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => a === '-' || !a.startsWith('--'));
  const unknown = args.filter((a) => a.startsWith('--') && !['--apply', '--print-link'].includes(a));
  if (!file || unknown.length) throw new BootstrapError(`usage: bootstrap-client <client.json | -> [--apply] [--print-link]${unknown.length ? ` (unknown: ${unknown.join(' ')})` : ''}`);
  const apply = args.includes('--apply'), printLink = args.includes('--print-link');
  if (apply && !printLink && !env.SMTP_HOST) throw new BootstrapError('SMTP_HOST is not set, so the link cannot be emailed; set it or use --print-link');

  const config = clientConfig.parse(JSON.parse(readFileSync(file === '-' ? 0 : file, 'utf8')));
  let result: Awaited<ReturnType<typeof bootstrapClient>> | undefined;
  try {
    // The dry run does the same work and rolls it back, so it finds the same problems.
    await prisma.$transaction(async (tx) => {
      result = await bootstrapClient(tx, config, { printLink });
      if (!apply) throw new DryRun();
    }, { timeout: 60_000 });
  } catch (e) { if (!(e instanceof DryRun)) throw e; }

  const list = Object.entries(result!.created).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(', ');
  console.log(`${apply ? 'Created' : 'Dry run, nothing changed. Would create'}: ${list || 'nothing, all present'}`);
  if (!apply) return;
  if (result!.link) console.log(`One-time link for the admin, valid 72 hours. Send it privately:\n${result!.link}`);
  else console.log(result!.invited ? 'The worker emails the admin a link, valid 72 hours.' : 'The admin already has a password; no link sent.');
}

main()
  .catch((e: unknown) => {
    const msg = e instanceof ZodError ? e.issues.map((i) => `${i.path.join('.') || 'file'}: ${i.message}`).join('\n')
      : e instanceof BootstrapError ? e.message
      : e instanceof SyntaxError ? 'client file: not valid JSON'
      : (e as Error).message;
    console.error(msg);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
