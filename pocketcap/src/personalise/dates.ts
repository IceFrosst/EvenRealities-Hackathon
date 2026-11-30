/**
 * Dates for "personalise by voice": reading a spoken date ("March", "the 25th", "15 March", "the twenty-fifth of June")
 * and turning (month, day) into the next concrete date. English only, UTC, pure.
 *
 * Rules (decision 6):
 *  - the next FUTURE occurrence: strictly after today;
 *  - month only: the last day of that month;
 *  - month and day: that date (a goal date that does not exist, 31 February, is refused; a payday is clamped to the
 *    month's last day);
 *  - day only: that day this month, else next month (a goal date that does not exist in that month is refused; a
 *    payday is clamped to the month's last day).
 */

export const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'] as const;
export const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

const MONTH_WORDS: ReadonlyMap<string, number> = new Map([
  ...MONTH_NAMES.map((m, i) => [m, i + 1] as const),
  ['jan', 1], ['feb', 2], ['mar', 3], ['apr', 4], ['jun', 6], ['jul', 7], ['aug', 8], ['sep', 9], ['sept', 9], ['oct', 10], ['nov', 11], ['dec', 12],
]);

const UNITS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9,
};
const TEENS: Readonly<Record<string, number>> = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  tenth: 10, eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19,
};
const TENS: Readonly<Record<string, number>> = { twenty: 20, thirty: 30, twentieth: 20, thirtieth: 30 };

export const isMonthWord = (w: string): boolean => MONTH_WORDS.has(w);

/** The day a single lower-case word names ("twenty" is 20, "fifth" is 5), or null. Used on its own by the cue matcher. */
export function dayWord(w: string): number | null {
  return UNITS[w] ?? TEENS[w] ?? TENS[w] ?? null;
}

export interface SpokenDate {
  readonly month: number | null;
  readonly day: number | null;
}

/**
 * Reads the month and/or the day out of a spoken date. Words that are not part of a date ("the", "of", "by", "end")
 * are ignored; anything that cannot be a plain day or month (a year, "0", "32", two months, two days) makes the whole
 * thing null. Never guesses.
 */
export function parseSpokenDate(span: string): SpokenDate | null {
  const words = span
    .toLowerCase()
    .replace(/[-–—]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w !== '');
  let month: number | null = null;
  let day: number | null = null;
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i]!;
    const m = MONTH_WORDS.get(w);
    if (m !== undefined) {
      if (month !== null) return null;
      month = m;
      continue;
    }
    let d: number | null = null;
    const digits = /^(\d{1,4})(?:st|nd|rd|th)?$/.exec(w);
    if (digits !== null) {
      d = Number(digits[1]);
      if (!(d >= 1 && d <= 31) || digits[1]!.length > 2) return null;
    } else if (/\d/.test(w)) {
      return null;
    } else if (TENS[w] !== undefined) {
      d = TENS[w]!;
      const next = words[i + 1];
      const unit = next === undefined ? undefined : UNITS[next];
      if (unit !== undefined && (w === 'twenty' || (w === 'thirty' && unit === 1))) {
        d += unit;
        i += 1;
      }
    } else if (TEENS[w] !== undefined) {
      d = TEENS[w]!;
    } else if (UNITS[w] !== undefined) {
      d = UNITS[w]!;
    }
    if (d !== null) {
      if (day !== null) return null;
      day = d;
    }
  }
  if (month === null && day === null) return null;
  return { month, day };
}

// ---------------------------------------------------------------------------------------------- calendar

export interface Ymd {
  readonly y: number;
  readonly m: number; // 1-12
  readonly d: number;
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

const ymdKey = (v: Ymd): number => v.y * 10000 + v.m * 100 + v.d;

export function todayOf(nowIso: string): Ymd {
  const t = new Date(nowIso);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

export const toDateInput = (v: Ymd): string => `${String(v.y).padStart(4, '0')}-${String(v.m).padStart(2, '0')}-${String(v.d).padStart(2, '0')}`;

const isAfter = (a: Ymd, b: Ymd): boolean => ymdKey(a) > ymdKey(b);

function addMonths(y: number, m: number, n: number): { y: number; m: number } {
  const idx = y * 12 + (m - 1) + n;
  return { y: Math.floor(idx / 12), m: (idx % 12) + 1 };
}

/** The next future date for a GOAL. Null when the date does not exist (31 February) or no month and day were given. */
export function nextGoalDate(today: Ymd, month: number | null, day: number | null): Ymd | null {
  if (month !== null && day === null) {
    for (let y = today.y; y <= today.y + 1; y += 1) {
      const last: Ymd = { y, m: month, d: daysInMonth(y, month) };
      if (isAfter(last, today)) return last;
    }
    return null;
  }
  if (month !== null && day !== null) {
    for (let y = today.y; y <= today.y + 8; y += 1) {
      if (day > daysInMonth(y, month)) continue; // 29 February in a common year: look at the next years
      const c: Ymd = { y, m: month, d: day };
      if (isAfter(c, today)) return c;
    }
    return null;
  }
  if (day !== null) {
    for (let k = 0; k <= 1; k += 1) {
      const { y, m } = addMonths(today.y, today.m, k);
      if (day > daysInMonth(y, m)) continue;
      const c: Ymd = { y, m, d: day };
      if (isAfter(c, today)) return c;
    }
  }
  return null;
}

/** The next future PAYDAY: like a goal date, but a day beyond the month's length means the month's last day. */
export function nextPaydayDate(today: Ymd, month: number | null, day: number): Ymd | null {
  if (month !== null) {
    for (let y = today.y; y <= today.y + 1; y += 1) {
      const c: Ymd = { y, m: month, d: Math.min(day, daysInMonth(y, month)) };
      if (isAfter(c, today)) return c;
    }
    return null;
  }
  for (let k = 0; k <= 1; k += 1) {
    const { y, m } = addMonths(today.y, today.m, k);
    const c: Ymd = { y, m, d: Math.min(day, daysInMonth(y, m)) };
    if (isAfter(c, today)) return c;
  }
  return null;
}

/** "25 Nov" from an ISO timestamp (UTC date). */
export function shortDate(iso: string): string {
  const t = new Date(iso);
  return `${t.getUTCDate()} ${MONTH_SHORT[t.getUTCMonth()]}`;
}
