import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findSummary, selectionFromSearch } from '../src/site/period.ts';
import type { Summary } from '../src/types.ts';
import { options } from './helpers.ts';

// Wednesday 18 November 2026.
const NOW = Date.parse('2026-11-18T12:00:00Z');
const summary = (kind: Summary['kind'], from: string, to: string): Summary => ({
  kind,
  range: { from, to },
  text: `${kind} ${from}`,
  inputHash: '',
  model: '',
  generatedAt: '',
});
const data = {
  window: { since: '2025-11-18T00:00:00Z', until: '2026-11-18T12:00:00Z' },
  generatedAt: '2026-11-18T12:00:00Z',
  options: options(),
  summaries: [
    summary('month', '2026-10-01', '2026-10-31'),
    summary('month', '2026-11-01', '2026-11-18'),
    summary('week', '2026-11-09', '2026-11-15'),
    summary('week', '2026-11-16', '2026-11-18'),
  ],
};
const textFor = (from: string, to: string): string | undefined => findSummary(data, { from, to })?.text;

test('a summary shows only for the exact period it was written for', () => {
  assert.equal(textFor('2026-10-01', '2026-10-31'), 'month 2026-10-01');
  assert.equal(textFor('2026-11-09', '2026-11-15'), 'week 2026-11-09');
  assert.equal(textFor('2026-10-01', '2026-10-03'), undefined, 'part of a month');
  assert.equal(textFor('2026-11-09', '2026-11-10'), undefined, 'part of a week');
  assert.equal(textFor('2026-11-09', '2026-11-18'), undefined, 'more than a week');
});

test('a running period keeps its summary after the last refresh', () => {
  assert.equal(textFor('2026-11-16', '2026-11-18'), 'week 2026-11-16');
  assert.equal(textFor('2026-11-16', '2026-11-20'), 'week 2026-11-16', 'viewed two days later');
  assert.equal(textFor('2026-11-01', '2026-11-30'), 'month 2026-11-01');
});

test('an older summary still shows when a later update failed', () => {
  const stale = {
    ...data,
    summaries: [summary('week', '2026-11-16', '2026-11-17'), summary('week', '2026-11-09', '2026-11-13')],
  };
  const find = (from: string, to: string) => findSummary(stale, { from, to })?.range.to;
  assert.equal(find('2026-11-16', '2026-11-18'), '2026-11-17', 'this week');
  assert.equal(find('2026-11-09', '2026-11-15'), '2026-11-13', 'last week');
  assert.equal(find('2026-11-09', '2026-11-13'), undefined, 'still not for part of a week');
});

test('the URL selects a preset or custom range and falls back to last week', () => {
  const select = (search: string) => selectionFromSearch(search, NOW, options());
  const lastWeek = { preset: 'last-week', range: { from: '2026-11-09', to: '2026-11-15' } };
  assert.deepEqual(select('?from=2026-10-05&to=2026-10-09'), {
    preset: 'custom',
    range: { from: '2026-10-05', to: '2026-10-09' },
  });
  assert.deepEqual(select('?range=this-month'), {
    preset: 'this-month',
    range: { from: '2026-11-01', to: '2026-11-18' },
  });
  for (const bad of [
    '',
    '?range=nope',
    '?from=2026-10-09&to=2026-10-05',
    '?from=2026-13-01&to=2026-13-02',
    '?from=2026-10-05',
  ])
    assert.deepEqual(select(bad), lastWeek, bad);
});
