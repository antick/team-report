/**
 * Shared data model. These types describe the JSON files passed between stages:
 *
 *   collect   → Dataset            (.team-report/dataset.json)
 *   summarize → SummaryStore       (.team-report/summaries.json)
 *   analyze   → PeriodReport       (computed in Node or in the browser)
 *   build     → SiteData           (site/data.json)
 *
 * Everything here must stay JSON-serialisable and free of Node-only imports,
 * because the dashboard bundles the analyzer for the browser.
 */

export const DATASET_SCHEMA_VERSION = 1;

/** A GitHub login plus whether GitHub reports it as a bot account. */
export interface Actor {
  login: string;
  isBot: boolean;
}

export type ReviewState = 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED' | 'PENDING';

export interface Review {
  author: Actor | null;
  state: ReviewState;
  submittedAt: string | null;
}

export interface IssueRef {
  /** "owner/name" */
  repo: string;
  number: number;
  url: string;
  title: string;
}

export interface PullRequestRecord {
  repo: string;
  number: number;
  title: string;
  url: string;
  /** null when the author account was deleted ("ghost"). */
  author: Actor | null;
  baseRef: string;
  headRef: string;
  createdAt: string;
  mergedAt: string;
  commits: number;
  additions: number;
  deletions: number;
  changedFiles: number;
  closingIssues: IssueRef[];
  reviews: Review[];
  reviewThreads: number;
}

export interface IssueRecord {
  repo: string;
  number: number;
  title: string;
  url: string;
  author: Actor | null;
  createdAt: string;
  closedAt: string | null;
  closedBy: Actor | null;
  /** The pull request that closed the issue, when GitHub knows it. */
  closingPr: { repo: string; number: number; url: string } | null;
  labels: string[];
}

export interface Dataset {
  schemaVersion: typeof DATASET_SCHEMA_VERSION;
  generatedAt: string;
  /** Inclusive start / exclusive end of the collected window, ISO instants. */
  window: { since: string; until: string };
  repositories: string[];
  pullRequests: PullRequestRecord[];
  issues: IssueRecord[];
  /** "owner/name#123" title references that are pull requests outside this dataset, so not tickets. */
  referencedPrs?: string[];
  /** Current names of repositories the config lists under an old name, keyed by the lower-cased old name. */
  renamed?: Record<string, string>;
  /** The config settings that decide what is collected, to notice when they change. */
  collectedWith?: string;
}

/** Settings the analyzer needs. A subset of the config, safe to publish. */
export interface AnalysisOptions {
  timezone: string;
  /** Display names keyed by lower-cased login. */
  members: Record<string, string>;
  /** Extra logins to treat as bots, lower-cased. */
  bots: string[];
  /** Base branches that mark a PR as a promotion. "branch" or "owner/repo:branch". */
  releaseBranches: string[];
  prTypes: PrTypeRule[];
  weekStartsOn: 0 | 1 | 2 | 3 | 4 | 5 | 6;
}

export interface PrTypeRule {
  /** Label shown on the dashboard, e.g. "fix". */
  type: string;
  /** Title prefixes (case-insensitive) that map to this type. Includes `type` itself. */
  prefixes: string[];
}

/** A half-open instant range [start, end) plus the calendar dates it covers. */
export interface DateRange {
  /** Inclusive local start date, YYYY-MM-DD. */
  from: string;
  /** Inclusive local end date, YYYY-MM-DD. */
  to: string;
}

export interface PersonStats {
  login: string;
  name: string;
  isMember: boolean;
  mergedPrs: number;
  tickets: number;
  commits: number;
  additions: number;
  deletions: number;
  filesChanged: number;
  medianHoursToMerge: number | null;
  activeDays: number;
  reviewsGiven: number;
  reviewThreadsReceived: number;
  issuesCreated: number;
  issuesClosed: number;
  /** Merges per 7-day bucket, aligned with PeriodReport.weeks. */
  mergesByWeek: number[];
  typeMix: Record<string, number>;
}

export interface WeekBucket {
  /** Inclusive local start date. */
  from: string;
  /** Inclusive local end date (the last bucket may be shorter than 7 days). */
  to: string;
}

export interface WorkItem {
  repo: string;
  number: number;
  title: string | null;
  url: string;
  login: string | null;
  name: string;
  type: string;
  at: string;
}

export interface PeriodReport {
  range: DateRange;
  timezone: string;
  totals: {
    mergedPrs: number;
    tickets: number;
    commits: number;
    additions: number;
    deletions: number;
    filesChanged: number;
    contributors: number;
    issuesCreated: number;
    issuesClosed: number;
    reviewsGiven: number;
    promotions: number;
    botPrs: number;
    botIssuesCreated: number;
    botIssuesClosed: number;
  };
  weeks: WeekBucket[];
  /** Issues created and closed per week bucket (bots excluded). */
  issueFlow: { created: number[]; closed: number[] };
  people: PersonStats[];
  /** Merged non-bot, non-promotion PRs in the period. */
  mergedPrs: WorkItem[];
  /** Promotion PRs (into a release branch). */
  promotions: WorkItem[];
  closedIssues: WorkItem[];
  createdIssues: WorkItem[];
}

export interface Summary {
  /** "week" or "month". */
  kind: 'week' | 'month';
  range: DateRange;
  text: string;
  /** Hash of the input the summary was generated from. */
  inputHash: string;
  model: string;
  generatedAt: string;
}

export interface SummaryStore {
  schemaVersion: 1;
  summaries: Summary[];
}

/** The single JSON file the static dashboard loads. */
export interface SiteData {
  schemaVersion: typeof DATASET_SCHEMA_VERSION;
  title: string;
  generatedAt: string;
  window: { since: string; until: string };
  repositories: string[];
  hideTitles: boolean;
  options: AnalysisOptions;
  pullRequests: PullRequestRecord[];
  issues: IssueRecord[];
  /** See Dataset.referencedPrs. */
  referencedPrs?: string[];
  /** Web address of the GitHub server, for repository links. */
  webUrl: string;
  summaries: Summary[];
}
