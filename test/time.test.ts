import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addDays,
  calendarMonths,
  calendarWeeks,
  localDate,
  rangeBounds,
  resolvePreset,
  startOfLocalDay,
  weekBuckets,
} from '../src/time.ts';

test('localDate uses the configured time zone', () => {
  assert.equal(localDate('2026-03-01T23:30:00Z', 'UTC'), '2026-03-01');
  assert.equal(localDate('2026-03-01T23:30:00Z', 'Asia/Kolkata'), '2026-03-02');
  assert.equal(localDate('2026-03-02T03:00:00Z', 'America/Los_Angeles'), '2026-03-01');
});

test('startOfLocalDay handles fixed and DST offsets', () => {
  assert.equal(new Date(startOfLocalDay('2026-03-02', 'Asia/Kolkata')).toISOString(), '2026-03-01T18:30:00.000Z');
  // New York switches to DST on 2026-03-08; midnight is still EST that day.
  assert.equal(new Date(startOfLocalDay('2026-03-08', 'America/New_York')).toISOString(), '2026-03-08T05:00:00.000Z');
  assert.equal(new Date(startOfLocalDay('2026-03-09', 'America/New_York')).toISOString(), '2026-03-09T04:00:00.000Z');
  assert.equal(new Date(startOfLocalDay('2026-10-25', 'Europe/Berlin')).toISOString(), '2026-10-24T22:00:00.000Z');
});

test('startOfLocalDay copes with a zone whose midnight is skipped', () => {
  // America/Santiago springs forward at 00:00 → 01:00 on 2026-09-06.
  const start = startOfLocalDay('2026-09-06', 'America/Santiago');
  assert.equal(localDate(start, 'America/Santiago'), '2026-09-06');
  assert.equal(localDate(start - 1, 'America/Santiago'), '2026-09-05');
});

test('rangeBounds is half-open and covers whole local days', () => {
  const b = rangeBounds({ from: '2026-03-01', to: '2026-03-31' }, 'UTC');
  assert.equal(new Date(b.start).toISOString(), '2026-03-01T00:00:00.000Z');
  assert.equal(new Date(b.end).toISOString(), '2026-04-01T00:00:00.000Z');
});

test('weekBuckets are 7 days from the start and the last may be shorter', () => {
  assert.deepEqual(weekBuckets({ from: '2026-03-01', to: '2026-03-17' }), [
    { from: '2026-03-01', to: '2026-03-07' },
    { from: '2026-03-08', to: '2026-03-14' },
    { from: '2026-03-15', to: '2026-03-17' },
  ]);
  assert.deepEqual(weekBuckets({ from: '2026-03-05', to: '2026-03-05' }), [{ from: '2026-03-05', to: '2026-03-05' }]);
});

test('resolvePreset follows the local calendar', () => {
  // Wednesday 2026-03-11 10:00 UTC.
  const now = Date.parse('2026-03-11T10:00:00Z');
  assert.deepEqual(resolvePreset('this-week', now, 'UTC'), { from: '2026-03-09', to: '2026-03-11' });
  assert.deepEqual(resolvePreset('this-week', now, 'UTC', 0), { from: '2026-03-08', to: '2026-03-11' });
  assert.deepEqual(resolvePreset('last-week', now, 'UTC'), { from: '2026-03-02', to: '2026-03-08' });
  assert.deepEqual(resolvePreset('this-month', now, 'UTC'), { from: '2026-03-01', to: '2026-03-11' });
  assert.deepEqual(resolvePreset('last-month', now, 'UTC'), { from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual(resolvePreset('this-quarter', now, 'UTC'), { from: '2026-01-01', to: '2026-03-11' });
});

test('resolvePreset crosses the year and respects the zone at midnight', () => {
  const now = Date.parse('2026-01-01T02:00:00Z');
  assert.deepEqual(resolvePreset('last-month', now, 'UTC'), { from: '2025-12-01', to: '2025-12-31' });
  // Still 31 December in Los Angeles.
  assert.deepEqual(resolvePreset('this-month', now, 'America/Los_Angeles'), { from: '2025-12-01', to: '2025-12-31' });
  assert.deepEqual(resolvePreset('this-quarter', now, 'America/Los_Angeles'), { from: '2025-10-01', to: '2025-12-31' });
});

test('calendar weeks and months cover partial periods', () => {
  assert.deepEqual(
    calendarMonths('2026-01-15', '2026-03-02').map((m) => m.from),
    ['2026-01-01', '2026-02-01', '2026-03-01'],
  );
  assert.equal(calendarMonths('2024-02-01', '2024-02-10')[0]?.to, '2024-02-29');
  const weeks = calendarWeeks('2026-03-04', '2026-03-16');
  assert.deepEqual(
    weeks.map((w) => w.from),
    ['2026-03-02', '2026-03-09', '2026-03-16'],
  );
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});
