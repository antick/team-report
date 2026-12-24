import { ticketKey, titleRefs } from '../analyze/rules.ts';
import type { ResolvedConfig } from '../config.ts';
import { localDate, startOfLocalDay, subtractMonths } from '../time.ts';
import type { Actor, Dataset, IssueRecord, PullRequestRecord, Review, ReviewState } from '../types.ts';
import { DATASET_SCHEMA_VERSION } from '../types.ts';
import { GitHubError, type GraphQLClient } from './graphql.ts';
import {
  type CurrentNamesResponse,
  currentNames,
  ISSUES,
  type IssuesResponse,
  MERGED_PRS,
  type MergedPrsResponse,
  OWNER_REPOS,
  type OwnerReposResponse,
  PR_REVIEWS,
  type PrReviewsResponse,
  type RawActor,
  type RawIssue,
  type RawPullRequest,
  type RawReview,
  type ReferenceKindsResponse,
  referenceKinds,
} from './queries.ts';

export type { GraphQLClient } from './graphql.ts';
export { createClient, GitHubError } from './graphql.ts';

export interface CollectOptions {
  client: GraphQLClient;
  now?: number;
  log?: (message: string) => void;
  /** Starting page size; halves automatically when GitHub times out on heavy pages. */
  pageSize?: number;
}

const REVIEW_STATES = new Set<ReviewState>(['APPROVED', 'CHANGES_REQUESTED', 'COMMENTED', 'DISMISSED', 'PENDING']);

export function toActor(raw: RawActor | null | undefined): Actor | null {
  if (!raw?.login) return null;
  return { login: raw.login, isBot: raw.__typename === 'Bot' };
}

function toReview(raw: RawReview): Review {
  const state = REVIEW_STATES.has(raw.state as ReviewState) ? (raw.state as ReviewState) : 'COMMENTED';
  return { author: toActor(raw.author), state, submittedAt: raw.submittedAt };
}

export function toPullRequest(repo: string, raw: RawPullRequest, extraReviews: RawReview[] = []): PullRequestRecord {
  const reviews = [...(raw.reviews?.nodes ?? []), ...extraReviews].filter((r): r is RawReview => r !== null);
  return {
    repo,
    number: raw.number,
    title: raw.title,
    url: raw.url,
    author: toActor(raw.author),
    baseRef: raw.baseRefName,
    headRef: raw.headRefName,
    createdAt: raw.createdAt,
    mergedAt: raw.mergedAt ?? raw.updatedAt,
    commits: raw.commits?.totalCount ?? 0,
    additions: raw.additions ?? 0,
    deletions: raw.deletions ?? 0,
    changedFiles: raw.changedFiles ?? 0,
    closingIssues: (raw.closingIssuesReferences?.nodes ?? [])
      .filter((n) => n !== null)
      .map((n) => ({ repo: n.repository.nameWithOwner, number: n.number, url: n.url, title: n.title })),
    reviews: reviews.map(toReview),
    reviewThreads: raw.reviewThreads?.totalCount ?? 0,
  };
}

export function toIssue(repo: string, raw: RawIssue): IssueRecord {
  const closed = raw.closedAt ? (raw.timelineItems?.nodes?.at(-1) ?? null) : null;
  const closer = closed?.closer;
  return {
    repo,
    number: raw.number,
    title: raw.title,
    url: raw.url,
    author: toActor(raw.author),
    createdAt: raw.createdAt,
    closedAt: raw.closedAt,
    closedBy: toActor(closed?.actor),
    closingPr:
      closer?.__typename === 'PullRequest' && closer.number !== undefined && closer.url
        ? { repo: closer.repository?.nameWithOwner ?? repo, number: closer.number, url: closer.url }
        : null,
    labels: (raw.labels?.nodes ?? []).filter((l) => l !== null).map((l) => l.name),
  };
}

/** Start of the rolling window: local midnight `windowMonths` before today. */
export function windowStart(now: number, timezone: string, windowMonths: number): number {
  return startOfLocalDay(subtractMonths(localDate(now, timezone), windowMonths), timezone);
}

/**
 * Run `fetchPage` with a page size that halves when GitHub cannot answer it:
 * after repeated server errors or timeouts, or at once when it exceeds a resource limit.
 */
async function withAdaptivePageSize<T>(
  size: { value: number },
  log: (m: string) => void,
  fetchPage: (first: number) => Promise<T>,
): Promise<T> {
  for (;;) {
    try {
      return await fetchPage(size.value);
    } catch (err) {
      if (err instanceof GitHubError && err.tooHeavy && size.value > 5) {
        size.value = Math.max(5, Math.floor(size.value / 2));
        log(`Reducing page size to ${size.value} because GitHub could not answer the larger page.`);
        continue;
      }
      throw err;
    }
  }
}

export async function listOwnerRepos(
  client: GraphQLClient,
  config: Pick<ResolvedConfig, 'org' | 'exclude' | 'includeArchived' | 'includeForks'>,
): Promise<string[]> {
  if (!config.org) return [];
  const repos: string[] = [];
  let after: string | null = null;
  do {
    const data: OwnerReposResponse = await client.query<OwnerReposResponse>(OWNER_REPOS, {
      login: config.org,
      first: 100,
      after,
    });
    if (!data.repositoryOwner)
      throw new GitHubError(
        `GitHub user or organization "${config.org}" was not found or is not visible to this token.`,
      );
    const page = data.repositoryOwner.repositories;
    for (const r of page.nodes) {
      if (!r) continue;
      if (r.isArchived && !config.includeArchived) continue;
      if (r.isFork && !config.includeForks) continue;
      if (config.exclude.includes(r.nameWithOwner.toLowerCase())) continue;
      repos.push(r.nameWithOwner);
    }
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after);
  return repos;
}

async function fetchRemainingReviews(
  client: GraphQLClient,
  owner: string,
  name: string,
  number: number,
  after: string | null,
): Promise<RawReview[]> {
  const out: RawReview[] = [];
  let cursor = after;
  while (cursor) {
    const data = await client.query<PrReviewsResponse>(PR_REVIEWS, { owner, name, number, after: cursor });
    const reviews = data.repository?.pullRequest?.reviews;
    if (!reviews) break;
    out.push(...reviews.nodes.filter((r): r is RawReview => r !== null));
    cursor = reviews.pageInfo.hasNextPage ? reviews.pageInfo.endCursor : null;
  }
  return out;
}

export async function collectMergedPrs(
  client: GraphQLClient,
  repo: string,
  since: number,
  until: number,
  opts: { pageSize: number; log: (m: string) => void },
): Promise<PullRequestRecord[]> {
  const [owner, name] = repo.split('/') as [string, string];
  const size = { value: opts.pageSize };
  const out: PullRequestRecord[] = [];
  let after: string | null = null;
  for (;;) {
    const data: MergedPrsResponse = await withAdaptivePageSize(size, opts.log, (first) =>
      client.query<MergedPrsResponse>(MERGED_PRS, { owner, name, first, after }),
    );
    if (!data.repository) throw new GitHubError(`Repository "${repo}" was not found or is not visible to this token.`);
    const page = data.repository.pullRequests;
    let reachedOlder = false;
    for (const raw of page.nodes) {
      if (!raw) continue;
      // Ordered by updatedAt, and a PR's updatedAt is never before its merge,
      // so once updatedAt is before the window nothing later can be inside it.
      if (Date.parse(raw.updatedAt) < since) {
        reachedOlder = true;
        break;
      }
      if (!raw.mergedAt) continue;
      const merged = Date.parse(raw.mergedAt);
      if (merged < since || merged >= until) continue;
      const extra = raw.reviews?.pageInfo.hasNextPage
        ? await fetchRemainingReviews(client, owner, name, raw.number, raw.reviews.pageInfo.endCursor)
        : [];
      out.push(toPullRequest(repo, raw, extra));
    }
    if (reachedOlder || !page.pageInfo.hasNextPage) break;
    after = page.pageInfo.endCursor;
  }
  return out;
}

export async function collectIssues(
  client: GraphQLClient,
  repo: string,
  since: number,
  until: number,
  opts: { pageSize: number; log: (m: string) => void },
): Promise<IssueRecord[]> {
  const [owner, name] = repo.split('/') as [string, string];
  const size = { value: opts.pageSize };
  const out: IssueRecord[] = [];
  const sinceIso = new Date(since).toISOString();
  let after: string | null = null;
  const inWindow = (iso: string | null): boolean => iso !== null && Date.parse(iso) >= since && Date.parse(iso) < until;
  for (;;) {
    const data: IssuesResponse = await withAdaptivePageSize(size, opts.log, (first) =>
      client.query<IssuesResponse>(ISSUES, { owner, name, first, after, since: sinceIso }),
    );
    if (!data.repository) throw new GitHubError(`Repository "${repo}" was not found or is not visible to this token.`);
    const page = data.repository.issues;
    for (const raw of page.nodes) {
      if (raw && (inWindow(raw.createdAt) || inWindow(raw.closedAt))) out.push(toIssue(repo, raw));
    }
    if (!page.pageInfo.hasNextPage) break;
    after = page.pageInfo.endCursor;
  }
  return out;
}

/**
 * Look up current repository names, keyed by the lower-cased name asked for.
 * GitHub answers under an old name but links issues and PRs under the new one,
 * so mixing the two would count the same ticket twice. Unknown names are left out.
 */
export async function findCurrentNames(client: GraphQLClient, repos: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const wanted = [...new Set(repos.map((r) => r.toLowerCase()))];
  for (let i = 0; i < wanted.length; i += 50) {
    const batch = wanted.slice(i, i + 50);
    const data = await client.query<CurrentNamesResponse>(currentNames(batch), {}, { partial: true });
    for (const [n, repo] of batch.entries()) {
      const current = data[`r${n}`]?.nameWithOwner;
      if (current) names.set(repo, current);
    }
  }
  return names;
}

const MAX_GRAPHQL_INT = 2 ** 31 - 1;

/**
 * Title references that point at pull requests outside the dataset, such as an
 * open stacked parent or an old PR being reverted. They must not count as tickets.
 */
export async function findReferencedPrs(
  client: GraphQLClient,
  pullRequests: PullRequestRecord[],
  issues: IssueRecord[],
): Promise<string[]> {
  const known = new Set([...pullRequests, ...issues].map((i) => ticketKey(i.repo, i.number)));
  for (const pr of pullRequests) for (const i of pr.closingIssues) known.add(ticketKey(i.repo, i.number));
  const unknown = [...new Set(pullRequests.flatMap(titleRefs))].filter(
    (key) => !known.has(key) && Number(key.slice(key.lastIndexOf('#') + 1)) <= MAX_GRAPHQL_INT,
  );
  const found: string[] = [];
  for (let i = 0; i < unknown.length; i += 50) {
    const batch = unknown.slice(i, i + 50);
    // Partial: references to missing or invisible items are reported as errors, and stay tickets.
    const data = await client.query<ReferenceKindsResponse>(referenceKinds(batch), {}, { partial: true });
    found.push(...batch.filter((_, n) => data[`r${n}`]?.ref?.__typename === 'PullRequest'));
  }
  return found;
}

/** The settings that decide what is collected. Data collected with another key is out of date. */
export function collectionKey(config: ResolvedConfig): string {
  const list = (repos: string[]): string[] => repos.map((r) => r.toLowerCase()).sort();
  return JSON.stringify([
    config.github.apiUrl,
    config.org?.toLowerCase() ?? null,
    list(config.repositories),
    list(config.exclude),
    config.includeArchived,
    config.includeForks,
    config.windowMonths,
  ]);
}

/** Fetch everything the dashboard needs for the rolling window. */
export async function collect(config: ResolvedConfig, opts: CollectOptions): Promise<Dataset> {
  const log = opts.log ?? (() => {});
  const now = opts.now ?? Date.now();
  const pageSize = opts.pageSize ?? 50;
  const since = windowStart(now, config.analysis.timezone, config.windowMonths);
  const until = now;

  const releaseRepos = config.analysis.releaseBranches.filter((b) => b.includes(':')).map((b) => b.split(':')[0] ?? '');
  const names = await findCurrentNames(opts.client, [
    ...config.repositories,
    ...config.exclude,
    ...releaseRepos.filter((r) => /^[\w.-]+\/[\w.-]+$/.test(r)),
  ]);
  const renamed: Record<string, string> = {};
  for (const [old, current] of names) {
    if (old === current.toLowerCase()) continue;
    renamed[old] = current;
    log(`"${old}" is now "${current}" on GitHub. Its new name is used; consider updating the config.`);
  }
  const excluded = new Set(config.exclude.flatMap((r) => [r, names.get(r)?.toLowerCase() ?? r]));
  const configured = config.repositories.map((r) => {
    const current = names.get(r.toLowerCase());
    if (!current) throw new GitHubError(`Repository "${r}" was not found or is not visible to this token.`);
    return current;
  });

  const fromOrg = await listOwnerRepos(opts.client, config);
  const seen = new Set<string>();
  const repositories = [...configured, ...fromOrg].filter((r) => {
    const k = r.toLowerCase();
    if (seen.has(k) || excluded.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (repositories.length === 0)
    throw new GitHubError('No repositories to collect. Check "repositories", "org" and "exclude".');

  log(
    `Collecting ${repositories.length} repositor${repositories.length === 1 ? 'y' : 'ies'} since ${new Date(since).toISOString().slice(0, 10)}.`,
  );
  const pullRequests: PullRequestRecord[] = [];
  const issues: IssueRecord[] = [];
  for (const [i, repo] of repositories.entries()) {
    const prs = await collectMergedPrs(opts.client, repo, since, until, { pageSize, log });
    const iss = await collectIssues(opts.client, repo, since, until, { pageSize, log });
    log(`[${i + 1}/${repositories.length}] ${repo}: ${prs.length} merged PRs, ${iss.length} issues`);
    pullRequests.push(...prs);
    issues.push(...iss);
  }

  return {
    schemaVersion: DATASET_SCHEMA_VERSION,
    generatedAt: new Date(now).toISOString(),
    window: { since: new Date(since).toISOString(), until: new Date(until).toISOString() },
    repositories,
    pullRequests,
    issues,
    referencedPrs: await findReferencedPrs(opts.client, pullRequests, issues),
    renamed,
    collectedWith: collectionKey(config),
  };
}
