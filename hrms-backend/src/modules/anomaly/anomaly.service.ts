import type { AttendanceEvent, Prisma } from '@prisma/client';
import type { Tx } from '../../lib/prisma';
import { enqueue } from '../../lib/jobs';
import { distanceM, localDate } from '../../lib/dates';

/** FR-ANO-002 initial rule set. Params are defaults; anomaly_rules rows override per location (FR-ANO-003). */
export const RULES = {
  GEO_FENCE: {},
  SHARED_DEVICE: { windowMinutes: 10 },
  IMPOSSIBLE_TRAVEL: { maxKmh: 120 },
  DUPLICATE_PUNCH: { withinMinutes: 2 },
  UNUSUAL_TIME: { deviationMinutes: 180, minSamples: 10 },
  REPEATED_REGULARISATION: { maxIn30Days: 3 },
} as const;
export type RuleCode = keyof typeof RULES;

async function ruleConfig(tx: Tx, code: RuleCode, locationId: bigint | null) {
  const rows = await tx.anomalyRule.findMany({ where: { code, OR: [{ locationId }, { locationId: null }] } });
  const row = rows.find((r) => r.locationId === locationId) ?? rows.find((r) => r.locationId === null);
  if (row && !row.isEnabled) return null;
  return { id: row?.id ?? null, params: { ...RULES[code], ...((row?.params ?? {}) as object) } as Record<string, number> };
}

async function flag(tx: Tx, code: RuleCode, ruleId: bigint | null, employeeId: bigint, eventId: bigint | null, details: Record<string, unknown>, score = 1) {
  const a = await tx.attendanceAnomaly.create({ data: { ruleCode: code, ruleId, employeeId, eventId, details: details as Prisma.InputJsonValue, score } });
  await enqueue(tx, 'anomaly.alert', { anomalyId: a.publicId, ruleCode: code }); // FR-ANO-004: HR alert after commit
  return code;
}

/** Evaluate a new punch. Flags never change attendance or pay (FR-ANO-005). */
export async function evaluatePunch(
  tx: Tx, e: AttendanceEvent, prev: AttendanceEvent | null,
  ctx: { locationId: bigint | null; outsideM: number | null; timeZone: string },
): Promise<string[]> {
  const out: string[] = [];
  const cfg = (c: RuleCode) => ruleConfig(tx, c, ctx.locationId);

  let c = await cfg('GEO_FENCE');
  if (c && ctx.outsideM !== null) out.push(await flag(tx, 'GEO_FENCE', c.id, e.employeeId, e.id, { distanceM: ctx.outsideM }));

  c = await cfg('SHARED_DEVICE');
  if (c && e.deviceHash) {
    const since = new Date(e.punchedAt.getTime() - c.params.windowMinutes * 60_000);
    const others = await tx.attendanceEvent.findMany({ where: { deviceHash: e.deviceHash, employeeId: { not: e.employeeId }, punchedAt: { gte: since } }, select: { employeeId: true }, distinct: ['employeeId'] });
    if (others.length) out.push(await flag(tx, 'SHARED_DEVICE', c.id, e.employeeId, e.id, { otherEmployees: others.length }, 1 + others.length));
  }

  c = await cfg('IMPOSSIBLE_TRAVEL');
  if (c && prev?.geoLat != null && e.geoLat != null) {
    const km = distanceM(Number(prev.geoLat), Number(prev.geoLng), Number(e.geoLat), Number(e.geoLng)) / 1000;
    const hours = Math.max((e.punchedAt.getTime() - prev.punchedAt.getTime()) / 3_600_000, 1 / 60);
    if (km / hours > c.params.maxKmh && km > 1) out.push(await flag(tx, 'IMPOSSIBLE_TRAVEL', c.id, e.employeeId, e.id, { km: Math.round(km), kmh: Math.round(km / hours) }, 2));
  }

  c = await cfg('DUPLICATE_PUNCH');
  if (c && prev) {
    const gapMin = (e.punchedAt.getTime() - prev.punchedAt.getTime()) / 60_000;
    if (gapMin < c.params.withinMinutes) out.push(await flag(tx, 'DUPLICATE_PUNCH', c.id, e.employeeId, e.id, { gapSeconds: Math.round(gapMin * 60) }, 0.5));
    else if (prev.type === e.type && e.type === 'out') out.push(await flag(tx, 'DUPLICATE_PUNCH', c.id, e.employeeId, e.id, { reason: 'out without in' }, 0.5));
  }

  c = await cfg('UNUSUAL_TIME');
  if (c && e.type === 'in') {
    const hist = await tx.attendanceEvent.findMany({ where: { employeeId: e.employeeId, type: 'in', id: { not: e.id } }, orderBy: { punchedAt: 'desc' }, take: 30, select: { punchedAt: true } });
    if (hist.length >= c.params.minSamples) {
      const mins = (d: Date) => { const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: ctx.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d).split(':').map(Number); return h * 60 + m; };
      const sorted = hist.map((h) => mins(h.punchedAt)).sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)];
      const dev = Math.abs(mins(e.punchedAt) - median);
      if (Math.min(dev, 1440 - dev) > c.params.deviationMinutes) out.push(await flag(tx, 'UNUSUAL_TIME', c.id, e.employeeId, e.id, { medianMinute: median, date: localDate(e.punchedAt, ctx.timeZone) }));
    }
  }
  return out;
}

export async function evaluateRegularisation(tx: Tx, employeeId: bigint, locationId: bigint | null) {
  const c = await ruleConfig(tx, 'REPEATED_REGULARISATION', locationId);
  if (!c) return;
  const n = await tx.attendanceRegularisation.count({ where: { employeeId, createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } } });
  if (n > c.params.maxIn30Days) await flag(tx, 'REPEATED_REGULARISATION', c.id, employeeId, null, { countIn30Days: n });
}
