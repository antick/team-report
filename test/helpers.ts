import { DEFAULT_PR_TYPES } from '../src/analyze/rules.ts';
import type { Actor, AnalysisOptions, IssueRecord, PullRequestRecord, Review } from '../src/types.ts';

export const user = (login: string): Actor => ({ login, isBot: false });
export const bot = (login: string): Actor => ({ login, isBot: true });

let counter = 1000;

export function pr(overrides: Partial<PullRequestRecord> = {}): PullRequestRecord {
  const number = overrides.number ?? counter++;
  const repo = overrides.repo ?? 'acme/app';
  return {
    repo,
    number,
    title: `feat: change ${number}`,
    url: `https://github.com/${repo}/pull/${number}`,
    author: user('ada'),
    baseRef: 'develop',
    headRef: `branch-${number}`,
    createdAt: '2026-03-02T09:00:00Z',
    mergedAt: '2026-03-02T15:00:00Z',
    commits: 1,
    additions: 10,
    deletions: 2,
    changedFiles: 1,
    closingIssues: [],
    reviews: [],
    reviewThreads: 0,
    ...overrides,
  };
}

export function review(login: string, state: Review['state'] = 'APPROVED', isBot = false): Review {
  return { author: { login, isBot }, state, submittedAt: '2026-03-02T12:00:00Z' };
}

export function issue(overrides: Partial<IssueRecord> = {}): IssueRecord {
  const number = overrides.number ?? counter++;
  const repo = overrides.repo ?? 'acme/app';
  return {
    repo,
    number,
    title: `Issue ${number}`,
    url: `https://github.com/${repo}/issues/${number}`,
    author: user('ada'),
    createdAt: '2026-03-02T09:00:00Z',
    closedAt: null,
    closedBy: null,
    closingPr: null,
    labels: [],
    ...overrides,
  };
}

export function options(overrides: Partial<AnalysisOptions> = {}): AnalysisOptions {
  return {
    timezone: 'UTC',
    members: { ada: 'Ada Lovelace', grace: 'Grace Hopper' },
    bots: [],
    releaseBranches: ['main'],
    prTypes: DEFAULT_PR_TYPES,
    weekStartsOn: 1,
    ...overrides,
  };
}
