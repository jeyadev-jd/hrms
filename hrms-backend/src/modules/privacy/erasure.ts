import { Prisma, type Employee } from '@prisma/client';
import type { Tx } from '../../lib/prisma';
import { enqueue } from '../../lib/jobs';
import { randomToken } from '../../lib/crypto';
import { hashPassword } from '../auth/passwords';
import { CLEARED_IDENTITY } from '../../packs/identity';

const GONE = 'erased';

/**
 * HP-3 / FR-PRV-003: remove everything that identifies a person, after the retention period (checked by the caller).
 * What stays: the employee code, dates of employment, pay figures, attendance and leave days, and the append-only
 * audit and consent records. Files are deleted by a job after commit, with retries.
 */
export async function eraseEmployee(tx: Tx, e: Employee) {
  const mine = { employeeId: e.id };
  const files = [
    ...(await tx.document.findMany({ where: { ...mine, NOT: { storageKey: { startsWith: 'purged/' } } }, select: { storageKey: true } })).map((x) => x.storageKey),
    ...(await tx.payslip.findMany({ where: { ...mine, pdfKey: { not: null } }, select: { pdfKey: true } })).map((x) => x.pdfKey!),
  ];

  // First: the payslip lock lets go of the identity only once the employee is marked as anonymised.
  await tx.employee.update({
    where: { id: e.id },
    data: {
      ...CLEARED_IDENTITY, firstName: 'Erased', lastName: e.employeeCode, workEmail: null, phone: null, dateOfBirth: null,
      gender: null, nationality: null, geoConsent: false, birthdayOptIn: false, anonymisedAt: new Date(),
    },
  });
  await tx.$executeRaw`UPDATE payslips SET snapshot = hrms_erased_snapshot(snapshot), pdf_key = NULL WHERE employee_id = ${e.id}`;

  await tx.document.updateMany({ where: mine, data: { deletedAt: new Date(), fileName: GONE, meta: {} } });
  await tx.employeeAddress.deleteMany({ where: mine });
  await tx.emergencyContact.deleteMany({ where: mine });
  await tx.bankAccount.deleteMany({ where: mine });
  await tx.attendanceEvent.updateMany({ where: mine, data: { geoLat: null, geoLng: null, ip: null, deviceHash: null } });
  await tx.attendanceAnomaly.updateMany({ where: mine, data: { details: {}, notes: null, outcome: null } });

  // Free text can say anything about a person: health, family, reasons for leaving.
  await tx.profileChangeRequest.updateMany({ where: mine, data: { newValue: GONE } });
  await tx.attendanceRegularisation.updateMany({ where: mine, data: { reason: GONE } });
  await tx.leaveRequest.updateMany({ where: mine, data: { reason: GONE } });
  await tx.leaveRequestHistory.updateMany({ where: { leaveRequest: mine }, data: { remarks: null } });
  await tx.overtimeRequest.updateMany({ where: mine, data: { reason: GONE } });
  await tx.compOffRequest.updateMany({ where: mine, data: { reason: GONE } });
  await tx.probationAction.updateMany({ where: mine, data: { reason: GONE } });
  await tx.separationRequest.updateMany({ where: mine, data: { reason: GONE } });
  await tx.reimbursementClaim.updateMany({ where: mine, data: { description: null } });
  await tx.dataRequest.updateMany({ where: mine, data: { reason: null } });
  await tx.checklistTask.updateMany({ where: mine, data: { note: null } });
  await tx.performanceReview.updateMany({ where: mine, data: { selfComment: null, managerComment: null } });
  await tx.taxDeclaration.updateMany({ where: mine, data: { sections: {}, rentPaidAnnual: 0, prevEmployerIncome: 0, prevEmployerTds: 0, reviewNote: null } });
  await tx.approvalAction.updateMany({ where: { approvalRequest: { requesterId: e.id } }, data: { comment: null } });

  if (e.userId) {
    const user = { userId: e.userId };
    const exports = await tx.exportFile.findMany({ where: { ...user, storageKey: { not: null } }, select: { storageKey: true } });
    files.push(...exports.map((x) => x.storageKey!));
    await tx.exportFile.deleteMany({ where: user });
    await tx.session.deleteMany({ where: user });
    await tx.passwordResetToken.deleteMany({ where: user });
    await tx.mfaTicket.deleteMany({ where: user });
    await tx.notification.deleteMany({ where: user });
    await tx.idempotencyKey.deleteMany({ where: user });
    await tx.approvalDelegation.updateMany({ where: { fromUserId: e.userId }, data: { reason: GONE } });
    await tx.user.update({
      where: { id: e.userId },
      data: { email: `erased-${e.publicId}@invalid.local`, isActive: false, mfaSecret: null, mfaEnabled: false, notificationPrefs: {} as Prisma.InputJsonValue, passwordHash: await hashPassword(randomToken()) },
    });
  }
  for (let i = 0; i < files.length; i += 100) await enqueue(tx, 'files.remove', { keys: files.slice(i, i + 100) });
}
