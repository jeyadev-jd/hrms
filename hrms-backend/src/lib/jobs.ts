import type { Prisma } from '@prisma/client';
import type { Tx } from './prisma';

/** Transactional outbox: the job row commits with the business change, the worker runs it afterwards (FR-NOT-002). */
export async function enqueue(db: Tx, name: string, payload: Record<string, unknown>, runAt?: Date) {
  await db.job.create({ data: { name, payload: payload as Prisma.InputJsonValue, runAt } });
}

export async function notify(
  db: Tx,
  userId: bigint | null | undefined,
  n: { type: string; title: string; link?: string; email?: boolean },
) {
  if (!userId) return;
  await db.notification.create({ data: { userId, type: n.type, title: n.title, link: n.link } });
  if (n.email !== false) await enqueue(db, 'email.send', { userId: userId.toString(), subject: n.title, link: n.link ?? null, type: n.type });
}
