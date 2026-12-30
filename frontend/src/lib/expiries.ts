/**
 * Expiry choices. The dated ones are the usual options-market times, Friday 08:00 UTC, so many options share an expiry
 * and none stands out by its date. Expiry is one of the few public fields.
 */
export type Expiry = { key: string; label: string; ts: number; dated: boolean };

const DAY = 86_400;
const WEEK = 7 * DAY;
const FRIDAY_8 = DAY + 8 * 3_600; // Friday 2 January 1970, 08:00 UTC

/** The first Friday 08:00 UTC at or after `from`. */
const fridayFrom = (from: number) => FRIDAY_8 + Math.ceil((from - FRIDAY_8) / WEEK) * WEEK;

const month = (ts: number) => new Date(ts * 1000).getUTCMonth();

export function expiryChoices(now: number): Expiry[] {
  const first = fridayFrom(now + 2 * DAY); // at least two days away, or there is no time to sell it
  const second = first + WEEK;
  // The last Friday of a month, after the two weeklies.
  let monthly = second + WEEK;
  while (month(monthly) === month(monthly + WEEK)) monthly += WEEK;
  const day = (ts: number) =>
    new Date(ts * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return [
    { key: 'hour', label: '1h', ts: now + 3_600, dated: false },
    { key: 'day', label: '1d', ts: now + DAY, dated: false },
    ...[first, second, monthly].map((ts, i) => ({ key: `friday-${i}`, label: day(ts), ts, dated: true })),
  ];
}
