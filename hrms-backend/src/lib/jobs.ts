import type { Prisma } from '@prisma/client';
import type { Tx } from './prisma';

/** Transactional outbox: the job row commits with the business change, the worker runs it afterwards (FR-NOT-002). */
export async function enqueue(db: Tx, name: string, payload: Record<string, unknown>, runAt?: Date) {
  await db.job.create({ data: { name, payload: payload as Prisma.InputJsonValue, runAt } });
}

/** FR-NOT-005: types whose email cannot be switched off (security and duties owed to others). */
export const CRITICAL_TYPES = new Set(['security', 'privacy', 'approval_pending', 'approval_reminder', 'separation']);
/** Types a user may opt out of by email, with labels for the screen. */
export const OPTIONAL_TYPES: Record<string, string> = {
  leave_decision: 'Leave decisions', payslip: 'Payslips ready', reimbursement: 'Claim updates', overtime: 'Overtime decisions',
  comp_off: 'Comp-off decisions', regularisation: 'Attendance corrections', profile_change: 'Profile change decisions',
  tax_declaration: 'Tax declaration updates', document: 'Document reminders', probation: 'Probation reminders',
  delegation: 'Delegation notices', anomaly: 'Attendance anomalies', import: 'Import results',
  training: 'Training', performance: 'Performance reviews', interview: 'Interviews', asset: 'Assets issued', export: 'Export ready', checklist: 'Checklist tasks',
};

/** AS-7: like notify, but skips a notice this user already got within the window. For periodic reminders. */
export async function notifyOnce(db: Tx, userId: bigint | null | undefined, n: Parameters<typeof notify>[2], windowMs: number) {
  if (!userId || await db.notification.findFirst({ where: { userId, type: n.type, title: n.title, createdAt: { gt: new Date(Date.now() - windowMs) } }, select: { id: true } })) return false;
  await notify(db, userId, n);
  return true;
}

export async function notify(
  db: Tx,
  userId: bigint | null | undefined,
  n: { type: string; title: string; link?: string; email?: boolean },
) {
  if (!userId) return;
  await db.notification.create({ data: { userId, type: n.type, title: n.title, link: n.link } });
  if (n.email !== false && !CRITICAL_TYPES.has(n.type)) {
    // FR-NOT-005: the in-app notice always appears; email for a non-critical type follows the user's choice.
    const u = await db.user.findUnique({ where: { id: userId }, select: { notificationPrefs: true } });
    if ((u?.notificationPrefs as Record<string, boolean> | null)?.[n.type] === false) return;
  }
  if (n.email !== false) await enqueue(db, 'email.send', { userId: userId.toString(), subject: n.title, link: n.link ?? null, type: n.type });
}
