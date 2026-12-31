import type { Prisma } from '@prisma/client';
import type { Tx } from '../../lib/prisma';
import { toDate } from '../../lib/dates';
import { DEFAULT_PT_SLABS } from './statutory';
import { BUILT_IN_REGIMES } from './tds';

/** Indian defaults. The client's finance team must confirm every figure before the first payroll. */
export const IN_COMPONENTS = [
  { code: 'BASIC', name: 'Basic Salary', kind: 'earning', isPfWage: true, sortOrder: 1 },
  { code: 'DA', name: 'Dearness Allowance', kind: 'earning', isPfWage: true, sortOrder: 2 },
  { code: 'HRA', name: 'House Rent Allowance', kind: 'earning', sortOrder: 3 },
  { code: 'CONV', name: 'Conveyance Allowance', kind: 'earning', sortOrder: 4 },
  { code: 'LTA', name: 'Leave Travel Allowance', kind: 'earning', sortOrder: 5 },
  { code: 'SPECIAL', name: 'Special Allowance', kind: 'earning', calc: 'balance', sortOrder: 6 },
] as const;

export async function setupIndia(db: Tx) {
  if (!(await db.ptSlab.count()))
    await db.ptSlab.createMany({ data: DEFAULT_PT_SLABS.map((p) => ({ state: p.state, minSalary: p.min, maxSalary: p.max, amount: p.amount, month: p.month ?? null, gender: p.gender ?? null, validFrom: toDate('2024-04-01') })) });
  for (const r of BUILT_IN_REGIMES)
    await db.taxSlabConfig.upsert({ where: { fyStartYear_regime: { fyStartYear: r.fyStartYear, regime: r.regime } }, create: { ...r, slabs: r.slabs as unknown as Prisma.InputJsonValue }, update: {} });
}
