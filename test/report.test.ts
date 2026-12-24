import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyze, groupBy } from '../src/analyze/report.ts';
import type { PeriodReport, PersonStats } from '../src/types.ts';
import { bot, issue, options, pr, review, user } from './helpers.ts';

const MARCH = { from: '2026-03-01', to: '2026-03-31' };
const personOf = (r: PeriodReport, login: string): PersonStats => {
  const p = r.people.find((x) => x.login.toLowerCase() === login.toLowerCase());
  assert.ok(p, `no row for ${login}`);
  return p;
};

test('bot-authored PRs are excluded from people and counted as a bot total', () => {
  const r = analyze(
    { pullRequests: [pr(), pr({ author: bot('dependabot') }), pr({ author: user('renovate[bot]') })], issues: [] },
    MARCH,
    options(),
  );
  assert.equal(r.totals.mergedPrs, 1);
  assert.equal(r.totals.botPrs, 2);
  assert.equal(
    r.people.some((p) => p.login.includes('renovate') || p.login === 'dependabot'),
    false,
  );
});

test('a login that is also a built-in object property is an ordinary person', () => {
  const r = analyze({ pullRequests: [pr({ author: user('constructor') })], issues: [] }, MARCH, options());
  const p = personOf(r, 'constructor');
  assert.deepEqual([p.name, p.isMember, p.mergedPrs], ['constructor', false, 1]);
});

test('PRs into the release branch are promotions, never per person', () => {
  const r = analyze(
    { pullRequests: [pr(), pr({ baseRef: 'main', commits: 40, additions: 900 })], issues: [] },
    MARCH,
    options(),
  );
  assert.equal(r.totals.mergedPrs, 1);
  assert.equal(r.totals.promotions, 1);
  assert.equal(r.totals.commits, 1);
  assert.equal(personOf(r, 'ada').mergedPrs, 1);
  assert.equal(personOf(r, 'ada').commits, 1);
  assert.equal(r.promotions.length, 1);
});

test('reviews exclude self-reviews, bots and pending reviews, and count once per PR', () => {
  const p = pr({
    author: user('ada'),
    reviews: [
      review('ada'),
      review('grace', 'COMMENTED'),
      review('grace', 'APPROVED'),
      review('coderabbitai', 'COMMENTED', true),
      review('linus', 'PENDING'),
    ],
  });
  const r = analyze(
    { pullRequests: [p, pr({ author: user('linus'), reviews: [review('grace')] })], issues: [] },
    MARCH,
    options(),
  );
  assert.equal(personOf(r, 'grace').reviewsGiven, 2);
  assert.equal(personOf(r, 'ada').reviewsGiven, 0);
  assert.equal(
    r.people.some((x) => x.login === 'coderabbitai'),
    false,
  );
  assert.equal(personOf(r, 'linus').reviewsGiven, 0);
  assert.equal(r.totals.reviewsGiven, 2);
});

test('reviews on promotion and bot PRs still count for the reviewer', () => {
  const r = analyze(
    {
      pullRequests: [
        pr({ baseRef: 'main', reviews: [review('grace')] }),
        pr({ author: bot('dependabot'), reviews: [review('grace')] }),
      ],
      issues: [],
    },
    MARCH,
    options(),
  );
  assert.equal(personOf(r, 'grace').reviewsGiven, 2);
});

test('tickets count once per person and once in the team total', () => {
  const ref = (n: number) => ({ repo: 'acme/app', number: n, url: '', title: '' });
  const r = analyze(
    {
      pullRequests: [
        pr({ author: user('ada'), title: 'fix: #1 part one', closingIssues: [] }),
        pr({ author: user('ada'), title: 'fix: part two', closingIssues: [ref(1), ref(2)] }),
        pr({ author: user('grace'), title: 'chore: #2 follow-up' }),
        pr({ author: user('grace'), title: 'chore: release', baseRef: 'main', closingIssues: [ref(9)] }),
      ],
      issues: [],
    },
    MARCH,
    options(),
  );
  assert.equal(personOf(r, 'ada').tickets, 2);
  assert.equal(personOf(r, 'grace').tickets, 1);
  assert.equal(r.totals.tickets, 2);
});

test('stacked PRs: references to the parent PR are not tickets; each merged PR counts', () => {
  const parent = pr({
    number: 70,
    title: 'feat: base layer',
    headRef: 'feat/base',
    closingIssues: [{ repo: 'acme/app', number: 5, url: '', title: '' }],
  });
  const child = pr({ number: 71, title: 'feat: top layer (stacked on #70) #5', baseRef: 'feat/base' });
  const r = analyze({ pullRequests: [parent, child], issues: [] }, MARCH, options());
  assert.equal(personOf(r, 'ada').mergedPrs, 2);
  assert.equal(personOf(r, 'ada').tickets, 1);
  assert.equal(r.totals.tickets, 1);
});

test('commits, lines and files are sums over merged PRs', () => {
  const r = analyze(
    {
      pullRequests: [
        pr({ commits: 3, additions: 100, deletions: 5, changedFiles: 4 }),
        pr({ commits: 2, additions: 1, deletions: 50, changedFiles: 2 }),
      ],
      issues: [],
    },
    MARCH,
    options(),
  );
  const ada = personOf(r, 'ada');
  assert.deepEqual([ada.commits, ada.additions, ada.deletions, ada.filesChanged], [5, 101, 55, 6]);
  assert.deepEqual([r.totals.commits, r.totals.additions, r.totals.deletions, r.totals.filesChanged], [5, 101, 55, 6]);
});

test('median time to merge, active days and merges per week', () => {
  const r = analyze(
    {
      pullRequests: [
        pr({ createdAt: '2026-03-02T00:00:00Z', mergedAt: '2026-03-02T02:00:00Z' }),
        pr({ createdAt: '2026-03-02T00:00:00Z', mergedAt: '2026-03-02T10:00:00Z' }),
        pr({ createdAt: '2026-03-01T00:00:00Z', mergedAt: '2026-03-09T00:00:00Z' }),
      ],
      issues: [],
    },
    MARCH,
    options(),
  );
  const ada = personOf(r, 'ada');
  assert.equal(ada.medianHoursToMerge, 10);
  assert.equal(ada.activeDays, 2);
  assert.deepEqual(ada.mergesByWeek, [2, 1, 0, 0, 0]);
  assert.equal(r.weeks.length, 5);
  assert.deepEqual(r.weeks.at(-1), { from: '2026-03-29', to: '2026-03-31' });
});

test('period edges: the first instant is included and the end is exclusive', () => {
  const r = analyze(
    {
      pullRequests: [
        pr({ mergedAt: '2026-03-01T00:00:00Z' }),
        pr({ mergedAt: '2026-03-31T23:59:59Z' }),
        pr({ mergedAt: '2026-04-01T00:00:00Z' }),
        pr({ mergedAt: '2026-02-28T23:59:59Z' }),
      ],
      issues: [],
    },
    MARCH,
    options(),
  );
  assert.equal(r.totals.mergedPrs, 2);
});

test('time zone decides which day and period a merge belongs to', () => {
  const late = pr({ mergedAt: '2026-03-31T20:00:00Z' });
  const utc = analyze({ pullRequests: [late], issues: [] }, MARCH, options());
  const ist = analyze({ pullRequests: [late], issues: [] }, MARCH, options({ timezone: 'Asia/Kolkata' }));
  assert.equal(utc.totals.mergedPrs, 1);
  assert.equal(ist.totals.mergedPrs, 0, '01:30 on 1 April in India is outside March');
  const april = analyze(
    { pullRequests: [late], issues: [] },
    { from: '2026-04-01', to: '2026-04-30' },
    options({ timezone: 'Asia/Kolkata' }),
  );
  assert.equal(april.totals.mergedPrs, 1);
  assert.equal(personOf(april, 'ada').mergesByWeek[0], 1);
});

test('PR type mix uses the title prefix', () => {
  const r = analyze(
    { pullRequests: [pr({ title: 'fix: a' }), pr({ title: 'FIX: b' }), pr({ title: 'Add c' })], issues: [] },
    MARCH,
    options(),
  );
  assert.deepEqual(personOf(r, 'ada').typeMix, { fix: 2, untagged: 1 });
});

test('display names come from config; unknown authors appear under their login', () => {
  const r = analyze(
    { pullRequests: [pr({ author: user('Ada') }), pr({ author: user('newcomer') })], issues: [] },
    MARCH,
    options(),
  );
  assert.equal(personOf(r, 'ada').name, 'Ada Lovelace');
  assert.equal(personOf(r, 'ada').isMember, true);
  assert.equal(personOf(r, 'newcomer').name, 'newcomer');
  assert.equal(personOf(r, 'newcomer').isMember, false);
  assert.equal(personOf(r, 'grace').mergedPrs, 0, 'members with no activity still get a row');
  assert.equal(r.totals.contributors, 2);
});

test('issues created and closed per person, with bot totals and unknown closers', () => {
  const r = analyze(
    {
      pullRequests: [],
      issues: [
        issue({ author: user('grace'), createdAt: '2026-03-03T10:00:00Z' }),
        issue({ author: bot('github-actions'), createdAt: '2026-03-03T10:00:00Z' }),
        issue({
          author: user('ada'),
          createdAt: '2026-02-01T10:00:00Z',
          closedAt: '2026-03-10T10:00:00Z',
          closedBy: user('grace'),
        }),
        issue({
          author: user('ada'),
          createdAt: '2026-02-01T10:00:00Z',
          closedAt: '2026-03-10T10:00:00Z',
          closedBy: bot('stale'),
        }),
        issue({
          author: user('ada'),
          createdAt: '2026-02-01T10:00:00Z',
          closedAt: '2026-03-11T10:00:00Z',
          closedBy: null,
        }),
        issue({
          author: user('ada'),
          createdAt: '2026-02-01T10:00:00Z',
          closedAt: '2026-04-11T10:00:00Z',
          closedBy: user('ada'),
        }),
      ],
    },
    MARCH,
    options(),
  );
  assert.equal(personOf(r, 'grace').issuesCreated, 1);
  assert.equal(personOf(r, 'grace').issuesClosed, 1);
  assert.equal(personOf(r, 'ada').issuesClosed, 0);
  assert.equal(r.totals.issuesCreated, 1);
  assert.equal(r.totals.botIssuesCreated, 1);
  assert.equal(r.totals.issuesClosed, 2);
  assert.equal(r.totals.botIssuesClosed, 1);
  assert.deepEqual(r.issueFlow.created, [1, 0, 0, 0, 0]);
  assert.deepEqual(r.issueFlow.closed, [0, 2, 0, 0, 0]);
  assert.equal(r.closedIssues.find((i) => i.login === null)?.name, 'Unknown');
});

test('closed issues take the type of their closing PR', () => {
  const fix = pr({ number: 300, title: 'fix: handle nulls' });
  const r = analyze(
    {
      pullRequests: [fix],
      issues: [
        issue({
          closedAt: '2026-03-05T00:00:00Z',
          closedBy: user('ada'),
          closingPr: { repo: 'acme/app', number: 300, url: fix.url },
        }),
      ],
    },
    MARCH,
    options(),
  );
  assert.equal(r.closedIssues[0]?.type, 'fix');
});

test('missing data: deleted authors, zero reviews and an empty range', () => {
  const r = analyze(
    {
      pullRequests: [pr({ author: null, reviews: [{ author: null, state: 'APPROVED', submittedAt: null }] })],
      issues: [issue({ author: null })],
    },
    MARCH,
    options(),
  );
  assert.equal(personOf(r, 'ghost').mergedPrs, 1);
  assert.equal(personOf(r, 'ghost').issuesCreated, 1);
  const empty = analyze({ pullRequests: [], issues: [] }, MARCH, options({ members: {} }));
  assert.equal(empty.people.length, 0);
  assert.equal(empty.totals.mergedPrs, 0);
});

test('people are sorted by merged PRs and groupBy keeps untagged last', () => {
  const r = analyze(
    {
      pullRequests: [
        pr({ author: user('grace'), title: 'x' }),
        pr({ author: user('grace'), title: 'fix: y' }),
        pr({ title: 'docs: z' }),
      ],
      issues: [],
    },
    MARCH,
    options(),
  );
  assert.deepEqual(
    r.people.map((p) => p.login),
    ['grace', 'ada'],
  );
  assert.deepEqual(
    groupBy(r.mergedPrs, (i) => i.type).map((g) => g.key),
    ['docs', 'fix', 'untagged'],
  );
});
