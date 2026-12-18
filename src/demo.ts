/**
 * Synthetic data for the demo dashboard. Deterministic for a given `now`, and
 * anchored to it so "This week" and "Last month" always have activity.
 * Every name, repository and title here is made up.
 */
import { analyze, groupBy } from './analyze/report.ts';
import { windowStart } from './collect/index.ts';
import { type ResolvedConfig, resolveConfig } from './config.ts';
import { addDays, calendarMonths, calendarWeeks, dayOfWeek, localDate, startOfLocalDay } from './time.ts';
import type { Actor, Dataset, IssueRecord, PullRequestRecord, Review, Summary, SummaryStore } from './types.ts';
import { DATASET_SCHEMA_VERSION } from './types.ts';

export const DEMO_CONFIG = {
  title: 'Demo team report',
  repositories: ['demo-org/web', 'demo-org/api'],
  timezone: 'Europe/Berlin',
  releaseBranches: ['main'],
  members: {
    ada: 'Ada Okafor',
    grace: 'Grace Lin',
    linus: 'Linus Berg',
    mira: 'Mira Patel',
    sam: 'Sam Rivera',
    noor: 'Noor Haddad',
  },
  bots: ['release-robot'],
  windowMonths: 12,
};

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PEOPLE: Array<{ login: string; rate: number }> = [
  { login: 'ada', rate: 0.75 },
  { login: 'grace', rate: 0.6 },
  { login: 'linus', rate: 0.5 },
  { login: 'mira', rate: 0.45 },
  { login: 'sam', rate: 0.35 },
  { login: 'noor', rate: 0.3 },
  { login: 'jdoe-contractor', rate: 0.08 },
];

const AREAS = [
  'checkout',
  'search',
  'onboarding',
  'billing',
  'notifications',
  'settings',
  'reports',
  'auth',
  'export',
  'dashboard',
];
const THINGS = [
  'saved filters',
  'CSV export',
  'dark mode toggle',
  'bulk edit',
  'audit log',
  'team invites',
  'webhook retries',
  'usage chart',
  'SSO login',
  'keyboard shortcuts',
];
const PROBLEMS = [
  'timeout',
  'empty state',
  'race condition',
  'rounding error',
  'missing translation',
  'stale cache',
  'double submit',
  'broken pagination',
];
const TEMPLATES: Array<[string, number, (r: () => number) => string]> = [
  ['feat', 0.28, (r) => `add ${pick(r, THINGS)} to ${pick(r, AREAS)}`],
  ['fix', 0.3, (r) => `handle ${pick(r, PROBLEMS)} in ${pick(r, AREAS)}`],
  ['refactor', 0.1, (r) => `split ${pick(r, AREAS)} service into modules`],
  ['chore', 0.1, (r) => `tidy ${pick(r, AREAS)} config`],
  ['docs', 0.06, (r) => `document ${pick(r, AREAS)} API`],
  ['test', 0.06, (r) => `cover ${pick(r, AREAS)} edge cases`],
  ['perf', 0.04, (r) => `speed up ${pick(r, AREAS)} queries`],
  ['', 0.06, (r) => `Update ${pick(r, AREAS)} copy`],
];

function pick<T>(r: () => number, list: readonly T[]): T {
  return list[Math.floor(r() * list.length)] as T;
}

function weighted(r: () => number): (typeof TEMPLATES)[number] {
  let x = r() * TEMPLATES.reduce((s, t) => s + t[1], 0);
  for (const t of TEMPLATES) {
    x -= t[1];
    if (x <= 0) return t;
  }
  return TEMPLATES[0] as (typeof TEMPLATES)[number];
}

const user = (login: string): Actor => ({ login, isBot: false });

export function demoConfig(): ResolvedConfig {
  return resolveConfig(DEMO_CONFIG);
}

export function demoDataset(now: number, config = demoConfig()): Dataset {
  const r = rng(20261210);
  const tz = config.analysis.timezone;
  const since = windowStart(now, tz, config.windowMonths);
  const first = localDate(since, tz);
  const last = localDate(now, tz);
  const prs: PullRequestRecord[] = [];
  const issues: IssueRecord[] = [];
  const counters: Record<string, number> = { 'demo-org/web': 1200, 'demo-org/api': 640 };
  const nextNumber = (repo: string): number => (counters[repo] = (counters[repo] ?? 0) + 1);
  const at = (day: string, hour: number): string => new Date(startOfLocalDay(day, tz) + hour * 3_600_000).toISOString();
  const before = (iso: string, hours: number): string => new Date(Date.parse(iso) - hours * 3_600_000).toISOString();

  for (let day = first; day <= last; day = addDays(day, 1)) {
    const dow = dayOfWeek(day);
    const weekend = dow === 0 || dow === 6;
    const isToday = day === last;
    const latestHour = isToday ? Math.max(9, Math.min(17, new Date(now).getUTCHours())) : 18;

    for (const person of PEOPLE) {
      const chance = weekend ? person.rate * 0.08 : person.rate;
      if (r() > chance) continue;
      const repo = r() < 0.6 ? 'demo-org/web' : 'demo-org/api';
      const [type, , make] = weighted(r);
      const number = nextNumber(repo);
      const mergedAt = at(day, 9 + r() * (latestHour - 9));
      if (Date.parse(mergedAt) > now) continue;
      const createdAt = before(mergedAt, 1 + r() ** 2 * 140);
      const closingIssues: PullRequestRecord['closingIssues'] = [];
      let title = type ? `${type}: ${make(r)}` : make(r);

      if (r() < 0.6) {
        const issueNumber = nextNumber(repo);
        const issueTitle =
          type === 'fix' ? `Bug: ${title.replace(/^fix: /, '')}` : `Request: ${title.replace(/^\w+: /, '')}`;
        const url = `https://github.com/${repo}/issues/${issueNumber}`;
        const reporter = pick(r, PEOPLE.slice(0, 6)).login;
        const issueCreated = before(createdAt, 2 + r() * 400);
        issues.push({
          repo,
          number: issueNumber,
          title: issueTitle,
          url,
          author: user(reporter),
          createdAt: issueCreated,
          closedAt: mergedAt,
          closedBy: user(person.login),
          closingPr: { repo, number, url: `https://github.com/${repo}/pull/${number}` },
          labels: type === 'fix' ? ['bug'] : type === 'feat' ? ['enhancement'] : [],
        });
        if (r() < 0.5) closingIssues.push({ repo, number: issueNumber, url, title: issueTitle });
        else title = `${title} (#${issueNumber})`;
      }

      const reviewers = PEOPLE.slice(0, 6).filter((p) => p.login !== person.login && r() < 0.35);
      const reviews: Review[] = reviewers.map((p) => ({
        author: user(p.login),
        state: r() < 0.75 ? 'APPROVED' : 'CHANGES_REQUESTED',
        submittedAt: before(mergedAt, r() * 4),
      }));
      if (r() < 0.2) reviews.push({ author: user(person.login), state: 'COMMENTED', submittedAt: before(mergedAt, 1) });
      if (r() < 0.3)
        reviews.push({
          author: { login: 'review-assistant', isBot: true },
          state: 'COMMENTED',
          submittedAt: createdAt,
        });

      prs.push({
        repo,
        number,
        title,
        url: `https://github.com/${repo}/pull/${number}`,
        author: user(person.login),
        baseRef: 'develop',
        headRef: `${person.login}/${number}`,
        createdAt,
        mergedAt,
        commits: 1 + Math.floor(r() ** 2 * 9),
        additions: Math.floor(5 + r() ** 3 * 600),
        deletions: Math.floor(r() ** 3 * 300),
        changedFiles: 1 + Math.floor(r() ** 2 * 14),
        closingIssues,
        reviews,
        reviewThreads: Math.floor(r() ** 2 * 6),
      });
    }

    // Weekly dependency bump by a bot and a Thursday release promotion.
    if (dow === 2) {
      const repo = 'demo-org/api';
      const number = nextNumber(repo);
      const mergedAt = at(day, 8);
      if (Date.parse(mergedAt) <= now) {
        prs.push({
          repo,
          number,
          title: 'chore(deps): bump dependencies',
          url: `https://github.com/${repo}/pull/${number}`,
          author: { login: 'dependabot', isBot: true },
          baseRef: 'develop',
          headRef: `dependabot/${number}`,
          createdAt: before(mergedAt, 20),
          mergedAt,
          commits: 1,
          additions: 40,
          deletions: 38,
          changedFiles: 2,
          closingIssues: [],
          reviews: [{ author: user('linus'), state: 'APPROVED', submittedAt: before(mergedAt, 1) }],
          reviewThreads: 0,
        });
      }
    }
    if (dow === 4) {
      for (const repo of ['demo-org/web', 'demo-org/api']) {
        const number = nextNumber(repo);
        const mergedAt = at(day, 15);
        if (Date.parse(mergedAt) > now) continue;
        prs.push({
          repo,
          number,
          title: `Release ${day}`,
          url: `https://github.com/${repo}/pull/${number}`,
          author: user(pick(r, PEOPLE.slice(0, 3)).login),
          baseRef: 'main',
          headRef: 'develop',
          createdAt: before(mergedAt, 3),
          mergedAt,
          commits: 20 + Math.floor(r() * 30),
          additions: 2000,
          deletions: 900,
          changedFiles: 60,
          closingIssues: [],
          reviews: [{ author: user('grace'), state: 'APPROVED', submittedAt: before(mergedAt, 1) }],
          reviewThreads: 0,
        });
      }
    }

    // Issues opened and not (yet) closed, and stale issues closed by a bot.
    if (!weekend && r() < 0.5) {
      const repo = pick(r, ['demo-org/web', 'demo-org/api']);
      const number = nextNumber(repo);
      const createdAt = at(day, 10 + r() * 6);
      if (Date.parse(createdAt) <= now) {
        const staleClosed = r() < 0.15 && day < addDays(last, -30);
        issues.push({
          repo,
          number,
          title: `${pick(r, ['Bug', 'Request', 'Question'])}: ${pick(r, THINGS)} in ${pick(r, AREAS)}`,
          url: `https://github.com/${repo}/issues/${number}`,
          author: r() < 0.08 ? { login: 'github-actions', isBot: true } : user(pick(r, PEOPLE).login),
          createdAt,
          closedAt: staleClosed ? at(addDays(day, 30), 3) : null,
          closedBy: staleClosed ? { login: 'stale', isBot: true } : null,
          closingPr: null,
          labels: [],
        });
      }
    }
  }

  return {
    schemaVersion: DATASET_SCHEMA_VERSION,
    generatedAt: new Date(now).toISOString(),
    window: { since: new Date(since).toISOString(), until: new Date(now).toISOString() },
    repositories: config.repositories,
    pullRequests: prs.sort((a, b) => a.mergedAt.localeCompare(b.mergedAt)),
    issues,
  };
}

/** Sample summaries assembled from the data (no LLM involved), so the demo shows the feature. */
export function demoSummaries(dataset: Dataset, config = demoConfig()): SummaryStore {
  const tz = config.analysis.timezone;
  const first = localDate(dataset.window.since, tz);
  const last = localDate(dataset.generatedAt, tz);
  const periods = [
    ...calendarWeeks(first, last, config.analysis.weekStartsOn)
      .slice(-6)
      .map((range) => ({ kind: 'week' as const, range })),
    ...calendarMonths(first, last)
      .slice(-3)
      .map((range) => ({ kind: 'month' as const, range })),
  ];
  const summaries: Summary[] = [];
  for (const { kind, range } of periods) {
    const clipped = { from: range.from, to: range.to > last ? last : range.to };
    const report = analyze(dataset, clipped, config.analysis);
    if (!report.mergedPrs.length) continue;
    const byType = groupBy(report.mergedPrs, (i) => i.type);
    const lead = byType
      .slice(0, 3)
      .map((g) => `${g.items.length} ${g.key}`)
      .join(', ');
    const lines = [
      `The team merged ${report.totals.mergedPrs} pull requests across ${report.totals.tickets} tickets (${lead}) and closed ${report.totals.issuesClosed} issues.`,
      ...byType.slice(0, 3).map((g) => {
        const item = g.items[0];
        return item
          ? `- ${g.key}: ${item.title?.replace(/^\w+(\([^)]*\))?:\s*/, '')} (${item.name})${g.items.length > 1 ? ` and ${g.items.length - 1} more` : ''}.`
          : '';
      }),
    ];
    summaries.push({
      kind,
      range: clipped,
      text: lines.join('\n'),
      inputHash: 'demo',
      model: 'sample text (no LLM)',
      generatedAt: dataset.generatedAt,
    });
  }
  return { schemaVersion: 1, summaries };
}
