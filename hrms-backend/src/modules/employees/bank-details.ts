import { z } from 'zod';
import { badRequest } from '../../lib/errors';
import type { Tx } from '../../lib/prisma';
import { employeeEntityId, packOf } from '../org/entities';

// FR-EMP-003, FR-EMP-006: the employee's pack validates both entry paths.
export const bankInput = z.object({
  accountNo: z.string().min(1).max(40),
  ifsc: z.string().max(11).optional(),
}).strict();

export async function bankDetails(tx: Tx, employeeId: bigint, input: z.infer<typeof bankInput>) {
  const id = await employeeEntityId(tx, employeeId);
  const entity = await tx.legalEntity.findUniqueOrThrow({ where: { id } });
  const details = packOf(entity).bankDetails(input.accountNo, input.ifsc ?? '');
  if (!details) throw badRequest('Invalid bank details for the employee’s legal entity');
  return details;
}
