/** FR-LOC-001: amount in words, international grouping (thousand / million / billion). */
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function below1000(n: number): string {
  const h = Math.floor(n / 100), r = n % 100;
  const t = r < 20 ? ONES[r] : `${TENS[Math.floor(r / 10)]}${r % 10 ? ' ' + ONES[r % 10] : ''}`;
  return [h ? `${ONES[h]} Hundred` : '', t].filter(Boolean).join(' ');
}
export function wordsInternational(n: number): string {
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  for (const [v, name] of [[1e9, 'Billion'], [1e6, 'Million'], [1e3, 'Thousand'], [1, '']] as const) {
    const q = Math.floor(n / v); n %= v;
    if (q) parts.push(`${below1000(q)}${name ? ' ' + name : ''}`);
  }
  return parts.join(' ');
}
export function amountWords(total: number, major: string, minor: string) {
  const whole = Math.floor(total), cents = Math.round((total - whole) * 100);
  return `${major} ${wordsInternational(whole)}${cents ? ` and ${wordsInternational(cents)} ${minor}` : ''} Only`;
}
