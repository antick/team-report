/** Which period the dashboard shows, and which summary belongs to it. No DOM access, so it can be tested. */
import { daysBetween, isPreset, isValidDate, localDate, type Preset, resolvePreset } from '../time.ts';
import type { DateRange, SiteData, Summary } from '../types.ts';

export type Selection = { preset: Preset | 'custom'; range: DateRange };

/** First and last local day the data covers. */
export function dataBounds(data: Pick<SiteData, 'window' | 'generatedAt' | 'options'>): DateRange {
  const tz = data.options.timezone;
  return { from: localDate(data.window.since, tz), to: localDate(data.generatedAt, tz) };
}

/** Read `?from=&to=` or `?range=`; anything missing or invalid falls back to last week. */
export function selectionFromSearch(
  search: string,
  now: number,
  options: Pick<SiteData['options'], 'timezone' | 'weekStartsOn'>,
): Selection {
  const params = new URLSearchParams(search);
  const from = params.get('from');
  const to = params.get('to');
  if (from && to && isValidDate(from) && isValidDate(to) && daysBetween(from, to) >= 0) {
    return { preset: 'custom', range: { from, to } };
  }
  const name = params.get('range') ?? 'last-week';
  const preset = isPreset(name) ? name : 'last-week';
  return { preset, range: resolvePreset(preset, now, options.timezone, options.weekStartsOn) };
}

/**
 * The summary written for exactly this range. Days outside the data are ignored
 * on both ends, because a running week or month is summarised up to the last refresh.
 */
export function findSummary(
  data: Pick<SiteData, 'window' | 'generatedAt' | 'options' | 'summaries'>,
  range: DateRange,
): Summary | null {
  const bounds = dataBounds(data);
  const from = range.from < bounds.from ? bounds.from : range.from;
  const to = range.to > bounds.to ? bounds.to : range.to;
  return data.summaries.find((s) => s.range.from === from && s.range.to === to) ?? null;
}
