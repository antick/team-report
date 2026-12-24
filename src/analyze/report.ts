import { bucketIndex, inRange, localDate, rangeBounds, toMs, weekBuckets } from '../time.ts';
import type {
  AnalysisOptions,
  DateRange,
  IssueRecord,
  PeriodReport,
  PersonStats,
  PullRequestRecord,
  WorkItem,
} from '../types.ts';
import {
  displayName,
  isBot,
  isPromotion,
  issueType,
  loginOf,
  median,
  prTickets,
  prType,
  ticketKey,
  UNTAGGED,
} from './rules.ts';

export interface ActivityData {
  pullRequests: PullRequestRecord[];
  issues: IssueRecord[];
  referencedPrs?: string[];
}

const HOUR_MS = 3_600_000;

interface Accumulator {
  stats: PersonStats;
  tickets: Set<string>;
  mergeHours: number[];
  mergeDays: Set<string>;
  reviewedPrs: Set<string>;
}

/**
 * Compute every metric for one date range. Pure and deterministic: the same
 * data, range and options always give the same report.
 */
export function analyze(data: ActivityData, range: DateRange, options: AnalysisOptions): PeriodReport {
  const tz = options.timezone;
  const bounds = rangeBounds(range, tz);
  const weeks = weekBuckets(range);
  const people = new Map<string, Accumulator>();

  const person = (login: string): Accumulator => {
    const key = login.toLowerCase();
    let acc = people.get(key);
    if (!acc) {
      acc = {
        stats: {
          login,
          name: displayName(login, options),
          isMember: Object.hasOwn(options.members, key),
          mergedPrs: 0,
          tickets: 0,
          commits: 0,
          additions: 0,
          deletions: 0,
          filesChanged: 0,
          medianHoursToMerge: null,
          activeDays: 0,
          reviewsGiven: 0,
          reviewThreadsReceived: 0,
          issuesCreated: 0,
          issuesClosed: 0,
          mergesByWeek: weeks.map(() => 0),
          typeMix: {},
        },
        tickets: new Set(),
        mergeHours: [],
        mergeDays: new Set(),
        reviewedPrs: new Set(),
      };
      people.set(key, acc);
    }
    return acc;
  };

  // Every configured member gets a row, even with no activity in the range.
  for (const login of Object.keys(options.members)) person(login);

  const knownPrs = new Set([
    ...data.pullRequests.map((pr) => ticketKey(pr.repo, pr.number)),
    ...(data.referencedPrs ?? []),
  ]);
  const prTitles = new Map(data.pullRequests.map((pr) => [ticketKey(pr.repo, pr.number), pr.title]));
  const teamTickets = new Set<string>();
  const totals: PeriodReport['totals'] = {
    mergedPrs: 0,
    tickets: 0,
    commits: 0,
    additions: 0,
    deletions: 0,
    filesChanged: 0,
    contributors: 0,
    issuesCreated: 0,
    issuesClosed: 0,
    reviewsGiven: 0,
    promotions: 0,
    botPrs: 0,
    botIssuesCreated: 0,
    botIssuesClosed: 0,
  };
  const mergedPrs: WorkItem[] = [];
  const promotions: WorkItem[] = [];
  const closedIssues: WorkItem[] = [];
  const createdIssues: WorkItem[] = [];
  const issueFlow = { created: weeks.map(() => 0), closed: weeks.map(() => 0) };

  for (const pr of data.pullRequests) {
    if (!inRange(pr.mergedAt, bounds)) continue;
    const prKey = ticketKey(pr.repo, pr.number);
    const authorLogin = loginOf(pr.author);
    const type = prType(pr.title, options.prTypes);

    // Reviews count on every merged PR in range, including promotions and bot PRs:
    // reviewing them is real work. Self-reviews, bot reviewers and pending reviews do not count.
    for (const review of pr.reviews) {
      if (!review.author || review.state === 'PENDING' || isBot(review.author, options)) continue;
      if (review.author.login.toLowerCase() === authorLogin.toLowerCase()) continue;
      const reviewer = person(review.author.login);
      if (!reviewer.reviewedPrs.has(prKey)) {
        reviewer.reviewedPrs.add(prKey);
        totals.reviewsGiven += 1;
      }
    }

    const item: WorkItem = {
      repo: pr.repo,
      number: pr.number,
      title: pr.title,
      url: pr.url,
      login: pr.author?.login ?? null,
      name: displayName(authorLogin, options),
      type,
      at: pr.mergedAt,
    };

    if (isBot(pr.author, options)) {
      totals.botPrs += 1;
      continue;
    }
    if (isPromotion(pr, options)) {
      totals.promotions += 1;
      promotions.push(item);
      continue;
    }

    const acc = person(authorLogin);
    const s = acc.stats;
    const day = localDate(pr.mergedAt, tz);
    s.mergedPrs += 1;
    s.commits += pr.commits;
    s.additions += pr.additions;
    s.deletions += pr.deletions;
    s.filesChanged += pr.changedFiles;
    s.reviewThreadsReceived += pr.reviewThreads;
    s.typeMix[type] = (s.typeMix[type] ?? 0) + 1;
    const w = bucketIndex(day, range);
    if (s.mergesByWeek[w] !== undefined) s.mergesByWeek[w] += 1;
    acc.mergeDays.add(day);
    acc.mergeHours.push((toMs(pr.mergedAt) - toMs(pr.createdAt)) / HOUR_MS);
    for (const t of prTickets(pr, knownPrs)) {
      acc.tickets.add(t);
      teamTickets.add(t);
    }

    totals.mergedPrs += 1;
    totals.commits += pr.commits;
    totals.additions += pr.additions;
    totals.deletions += pr.deletions;
    totals.filesChanged += pr.changedFiles;
    mergedPrs.push(item);
  }

  for (const issue of data.issues) {
    if (inRange(issue.createdAt, bounds)) {
      if (isBot(issue.author, options)) {
        totals.botIssuesCreated += 1;
      } else {
        const login = loginOf(issue.author);
        person(login).stats.issuesCreated += 1;
        totals.issuesCreated += 1;
        const w = bucketIndex(localDate(issue.createdAt, tz), range);
        if (issueFlow.created[w] !== undefined) issueFlow.created[w] += 1;
        createdIssues.push({
          repo: issue.repo,
          number: issue.number,
          title: issue.title,
          url: issue.url,
          login: issue.author?.login ?? null,
          name: displayName(login, options),
          type: issueType(issue, null, options.prTypes),
          at: issue.createdAt,
        });
      }
    }
    if (issue.closedAt && inRange(issue.closedAt, bounds)) {
      if (isBot(issue.closedBy, options)) {
        totals.botIssuesClosed += 1;
        continue;
      }
      // A closer we cannot identify still counts toward the team total.
      if (issue.closedBy) person(issue.closedBy.login).stats.issuesClosed += 1;
      totals.issuesClosed += 1;
      const w = bucketIndex(localDate(issue.closedAt, tz), range);
      if (issueFlow.closed[w] !== undefined) issueFlow.closed[w] += 1;
      const closingTitle = issue.closingPr
        ? (prTitles.get(ticketKey(issue.closingPr.repo, issue.closingPr.number)) ?? null)
        : null;
      pushClosedIssue(closedIssues, issue, closingTitle, options);
    }
  }

  const rows: PersonStats[] = [];
  for (const acc of people.values()) {
    const s = acc.stats;
    s.tickets = acc.tickets.size;
    s.activeDays = acc.mergeDays.size;
    s.reviewsGiven = acc.reviewedPrs.size;
    const m = median(acc.mergeHours);
    s.medianHoursToMerge = m === null ? null : Math.round(m * 10) / 10;
    if (s.mergedPrs > 0) totals.contributors += 1;
    rows.push(s);
  }
  totals.tickets = teamTickets.size;

  rows.sort((a, b) => b.mergedPrs - a.mergedPrs || b.tickets - a.tickets || a.name.localeCompare(b.name));
  const byTime = (a: WorkItem, b: WorkItem): number => toMs(a.at) - toMs(b.at);

  return {
    range,
    timezone: tz,
    totals,
    weeks,
    issueFlow,
    people: rows,
    mergedPrs: mergedPrs.sort(byTime),
    promotions: promotions.sort(byTime),
    closedIssues: closedIssues.sort(byTime),
    createdIssues: createdIssues.sort(byTime),
  };
}

function pushClosedIssue(
  list: WorkItem[],
  issue: IssueRecord,
  closingTitle: string | null,
  options: AnalysisOptions,
): void {
  const login = issue.closedBy?.login ?? null;
  list.push({
    repo: issue.repo,
    number: issue.number,
    title: issue.title,
    url: issue.url,
    login,
    name: login ? displayName(login, options) : 'Unknown',
    type: issueType(issue, closingTitle, options.prTypes),
    at: issue.closedAt ?? issue.createdAt,
  });
}

/** Group work items by a key, keeping groups in descending size order. */
export function groupBy(items: WorkItem[], key: (item: WorkItem) => string): Array<{ key: string; items: WorkItem[] }> {
  const groups = new Map<string, WorkItem[]>();
  for (const item of items) {
    const k = key(item);
    const g = groups.get(k);
    if (g) g.push(item);
    else groups.set(k, [item]);
  }
  return [...groups.entries()]
    .map(([k, list]) => ({ key: k, items: list }))
    .sort((a, b) => {
      if (a.key === UNTAGGED) return 1;
      if (b.key === UNTAGGED) return -1;
      return b.items.length - a.items.length || a.key.localeCompare(b.key);
    });
}
