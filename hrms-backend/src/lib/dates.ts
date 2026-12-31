/** Date helpers. Calendar dates are carried as 'YYYY-MM-DD' strings and stored as UTC-midnight Date. */
export const toDate = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
export const ymd = (d: Date) => d.toISOString().slice(0, 10);

export function* eachDay(from: string, to: string): Generator<string> {
  for (let d = toDate(from); d <= toDate(to); d = new Date(d.getTime() + 86_400_000)) yield ymd(d);
}

/** Local calendar date of an instant in a given IANA time zone. */
export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/**
 * FR-ATT-003: resolve a local shift time using the offsets on both sides of a transition.
 * Prefer the earlier occurrence of a repeated time. Move a skipped time forward by the gap.
 */
export function zonedInstant(date: string, hhmm: string, timeZone: string): Date {
  const wall = Date.parse(`${date}T${hhmm}:00.000Z`);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const offsetAt = (instant: number) => {
    const parts = formatter.formatToParts(instant);
    const get = (type: string) => Number(parts.find(p => p.type === type)!.value);
    const local = new Date(0);
    local.setUTCFullYear(get('year'), get('month') - 1, get('day'));
    local.setUTCHours(get('hour'), get('minute'), get('second'));
    return local.getTime() - instant;
  };
  const day = 86_400_000;
  const before = offsetAt(wall - day);
  const after = offsetAt(wall + day);
  const candidate = wall - before;
  if (before === after || offsetAt(candidate) === before) return new Date(candidate);
  const alternative = wall - after;
  // Neither offset gives the requested wall time during a forward jump.
  return new Date(offsetAt(alternative) === after ? alternative : candidate);
}

export const minutesBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 60_000);

/** Haversine distance in metres. */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
