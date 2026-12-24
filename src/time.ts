/**
 * Time-zone aware calendar helpers built only on `Intl`, so they run unchanged
 * in Node and in the browser. Calendar dates are plain "YYYY-MM-DD" strings;
 * instants are epoch milliseconds or ISO strings.
 */
import type { DateRange, WeekBucket } from './types.ts';

const DAY_MS = 86_400_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Throws a RangeError for an unknown IANA zone name. */
export function assertTimeZone(timeZone: string): void {
  formatter(timeZone);
}

interface Parts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function zonedParts(ms: number, timeZone: string): Parts {
  const out: Record<string, number> = {};
  for (const p of formatter(timeZone).formatToParts(new Date(ms))) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return {
    year: out.year ?? 0,
    month: out.month ?? 1,
    day: out.day ?? 1,
    hour: out.hour ?? 0,
    minute: out.minute ?? 0,
    second: out.second ?? 0,
  };
}

/** Offset of `timeZone` from UTC at instant `ms`, in milliseconds. */
function offsetAt(ms: number, timeZone: string): number {
  const p = zonedParts(ms, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

export function toMs(instant: string | number | Date): number {
  return typeof instant === 'number' ? instant : new Date(instant).getTime();
}

/** Local calendar date of an instant in `timeZone`. */
export function localDate(instant: string | number | Date, timeZone: string): string {
  const p = zonedParts(toMs(instant), timeZone);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

function parseDate(date: string): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new RangeError(`Invalid date "${date}", expected YYYY-MM-DD`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    throw new RangeError(`Invalid date "${date}"`);
  }
  return [y, mo, d];
}

export function isValidDate(date: string): boolean {
  try {
    parseDate(date);
    return true;
  } catch {
    return false;
  }
}

/** The instant (epoch ms) at which local `date` begins in `timeZone`. */
export function startOfLocalDay(date: string, timeZone: string): number {
  const [y, m, d] = parseDate(date);
  const wallUtc = Date.UTC(y, m - 1, d);
  // Try every offset in force around that day; the earliest candidate that
  // falls on `date` is the start of the day. This also covers zones where
  // midnight is skipped by a DST change (the day then starts at 01:00).
  let best = Number.POSITIVE_INFINITY;
  for (const probe of [wallUtc - DAY_MS, wallUtc, wallUtc + DAY_MS]) {
    const candidate = wallUtc - offsetAt(probe, timeZone);
    if (candidate < best && localDate(candidate, timeZone) === date) best = candidate;
  }
  return Number.isFinite(best) ? best : wallUtc - offsetAt(wallUtc, timeZone);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = parseDate(date);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${pad(t.getUTCFullYear(), 4)}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** Whole days from `a` to `b` (b - a). */
export function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = parseDate(a);
  const [y2, m2, d2] = parseDate(b);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / DAY_MS);
}

/** 0 = Sunday … 6 = Saturday. */
export function dayOfWeek(date: string): number {
  const [y, m, d] = parseDate(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Half-open instant bounds [start, end) for an inclusive local date range. */
export function rangeBounds(range: DateRange, timeZone: string): { start: number; end: number } {
  return {
    start: startOfLocalDay(range.from, timeZone),
    end: startOfLocalDay(addDays(range.to, 1), timeZone),
  };
}

export function inRange(instant: string | null | undefined, bounds: { start: number; end: number }): boolean {
  if (!instant) return false;
  const t = toMs(instant);
  return t >= bounds.start && t < bounds.end;
}

/** 7-day buckets from the range start; the last bucket may be shorter. */
export function weekBuckets(range: DateRange): WeekBucket[] {
  const buckets: WeekBucket[] = [];
  for (let from = range.from; daysBetween(from, range.to) >= 0; from = addDays(from, 7)) {
    const end = addDays(from, 6);
    buckets.push({ from, to: daysBetween(end, range.to) >= 0 ? end : range.to });
  }
  return buckets;
}

export function bucketIndex(date: string, range: DateRange): number {
  return Math.floor(daysBetween(range.from, date) / 7);
}

export const PRESETS = ['this-week', 'last-week', 'this-month', 'last-month', 'this-quarter'] as const;
export type Preset = (typeof PRESETS)[number];

export const PRESET_LABELS: Record<Preset, string> = {
  'this-week': 'This week',
  'last-week': 'Last week',
  'this-month': 'This month',
  'last-month': 'Last month',
  'this-quarter': 'This quarter',
};

export function isPreset(value: string): value is Preset {
  return (PRESETS as readonly string[]).includes(value);
}

function startOfWeek(date: string, weekStartsOn: number): string {
  return addDays(date, -((dayOfWeek(date) - weekStartsOn + 7) % 7));
}

function lastDayOfMonth(year: number, month: number): string {
  const t = new Date(Date.UTC(year, month, 0));
  return `${pad(year, 4)}-${pad(month)}-${pad(t.getUTCDate())}`;
}

/**
 * Resolve a named period relative to `now` in `timeZone`. Periods that are
 * still running end today, so totals never include empty future days.
 */
export function resolvePreset(preset: Preset, now: number, timeZone: string, weekStartsOn = 1): DateRange {
  const today = localDate(now, timeZone);
  const [y, m] = parseDate(today);
  switch (preset) {
    case 'this-week':
      return { from: startOfWeek(today, weekStartsOn), to: today };
    case 'last-week': {
      const from = addDays(startOfWeek(today, weekStartsOn), -7);
      return { from, to: addDays(from, 6) };
    }
    case 'this-month':
      return { from: `${pad(y, 4)}-${pad(m)}-01`, to: today };
    case 'last-month': {
      const py = m === 1 ? y - 1 : y;
      const pm = m === 1 ? 12 : m - 1;
      return { from: `${pad(py, 4)}-${pad(pm)}-01`, to: lastDayOfMonth(py, pm) };
    }
    case 'this-quarter': {
      const qm = Math.floor((m - 1) / 3) * 3 + 1;
      return { from: `${pad(y, 4)}-${pad(qm)}-01`, to: today };
    }
  }
}

/** Calendar weeks fully or partly inside [from, to], aligned to `weekStartsOn`. */
export function calendarWeeks(from: string, to: string, weekStartsOn = 1): DateRange[] {
  const out: DateRange[] = [];
  for (let start = startOfWeek(from, weekStartsOn); daysBetween(start, to) >= 0; start = addDays(start, 7)) {
    out.push({ from: start, to: addDays(start, 6) });
  }
  return out;
}

/** Calendar months fully or partly inside [from, to]. */
export function calendarMonths(from: string, to: string): DateRange[] {
  const out: DateRange[] = [];
  let [y, m] = parseDate(from);
  const [ty, tm] = parseDate(to);
  while (y < ty || (y === ty && m <= tm)) {
    out.push({ from: `${pad(y, 4)}-${pad(m)}-01`, to: lastDayOfMonth(y, m) });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

const shortDate = new Map<string, Intl.DateTimeFormat>();

/** "3 Nov 2026"-style label for a calendar date (locale-aware, zone-free). */
export function formatDate(date: string, locale?: string, withYear = true): string {
  const key = `${locale ?? ''}|${withYear}`;
  let f = shortDate.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'short',
      ...(withYear ? { year: 'numeric' } : {}),
    });
    shortDate.set(key, f);
  }
  return f.format(new Date(`${date}T00:00:00Z`));
}

export function formatRange(range: DateRange, locale?: string): string {
  if (range.from === range.to) return formatDate(range.from, locale);
  const sameYear = range.from.slice(0, 4) === range.to.slice(0, 4);
  return `${formatDate(range.from, locale, !sameYear)} – ${formatDate(range.to, locale)}`;
}

/** `date` moved back by whole calendar months, clamping to the month's last day. */
export function subtractMonths(date: string, months: number): string {
  const [y, m, d] = parseDate(date);
  const total = y * 12 + (m - 1) - months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = Number(lastDayOfMonth(ny, nm).slice(8));
  return `${pad(ny, 4)}-${pad(nm)}-${pad(Math.min(d, last))}`;
}
