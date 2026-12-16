/** Working-day arithmetic for settlement deadlines (Mon-Fri; holidays are not subtracted - confirm locally). */
export function addWorkingDays(from: string, n: number): string {
  const d = new Date(`${from}T00:00:00.000Z`);
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}
