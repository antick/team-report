import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyze } from '../src/analyze/report.ts';
import { withCurrentNames } from '../src/analyze/rules.ts';
import type { FetchLike, GraphQLClient } from '../src/collect/graphql.ts';
import {
  collect,
  collectIssues,
  collectMergedPrs,
  createClient,
  findReferencedPrs,
  GitHubError,
  toIssue,
  windowStart,
} from '../src/collect/index.ts';
import type { RawIssue, RawPullRequest } from '../src/collect/queries.ts';
import { resolveConfig } from '../src/config.ts';
import { issue, options, pr } from './helpers.ts';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function scriptedFetch(responses: Array<Response | Error>): {
  fetch: FetchLike;
  calls: Array<{ query: string; variables: Record<string, unknown> }>;
} {
  const calls: Array<{ query: string; variables: Record<string, unknown> }> = [];
  return {
    calls,
    fetch: async (_url, init) => {
      calls.push(JSON.parse(init.body) as { query: string; variables: Record<string, unknown> });
      const next = responses.shift();
      if (!next) throw new Error('unexpected request');
      if (next instanceof Error) throw next;
      return next;
    },
  };
}

const noSleep = { sleeps: [] as number[] };
const sleep = async (ms: number): Promise<void> => {
  noSleep.sleeps.push(ms);
};

test('client retries server errors and network failures, then succeeds', async () => {
  const { fetch, calls } = scriptedFetch([
    new Error('ECONNRESET'),
    jsonResponse({}, 502),
    jsonResponse({ data: { ok: 1 } }),
  ]);
  const client = createClient({ token: 't', fetch, sleep });
  assert.deepEqual(await client.query('{ ok }'), { ok: 1 });
  assert.equal(calls.length, 3);
});

test('client waits for retry-after on secondary rate limits', async () => {
  noSleep.sleeps.length = 0;
  const { fetch } = scriptedFetch([
    new Response('You have exceeded a secondary rate limit', { status: 403, headers: { 'retry-after': '7' } }),
    jsonResponse({ data: { ok: 2 } }),
  ]);
  const client = createClient({ token: 't', fetch, sleep });
  assert.deepEqual(await client.query('{ ok }'), { ok: 2 });
  assert.equal(noSleep.sleeps[0], 7000);
});

test('client waits until reset on a GraphQL RATE_LIMITED error', async () => {
  noSleep.sleeps.length = 0;
  const now = 1_000_000_000_000;
  const { fetch } = scriptedFetch([
    jsonResponse({ errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] }, 200, {
      'x-ratelimit-remaining': '0',
      'x-ratelimit-reset': String(now / 1000 + 30),
    }),
    jsonResponse({ data: { ok: 3 } }),
  ]);
  const client = createClient({ token: 't', fetch, sleep, now: () => now });
  assert.deepEqual(await client.query('{ ok }'), { ok: 3 });
  assert.ok(
    noSleep.sleeps.some((ms) => ms >= 30_000 && ms <= 32_000),
    `slept ${noSleep.sleeps.join(',')}`,
  );
});

test('client pauses before the next call when the budget runs low', async () => {
  noSleep.sleeps.length = 0;
  const now = 2_000_000_000_000;
  const { fetch } = scriptedFetch([
    jsonResponse({ data: { a: 1 } }, 200, {
      'x-ratelimit-remaining': '3',
      'x-ratelimit-reset': String(now / 1000 + 10),
    }),
    jsonResponse({ data: { b: 2 } }),
  ]);
  const client = createClient({ token: 't', fetch, sleep, now: () => now });
  await client.query('{ a }');
  await client.query('{ b }');
  assert.ok((noSleep.sleeps[0] ?? 0) >= 10_000);
});

test('client fails fast on a bad token and on GraphQL errors', async () => {
  const c1 = createClient({ token: 't', fetch: scriptedFetch([new Response('', { status: 401 })]).fetch, sleep });
  await assert.rejects(c1.query('{ x }'), (e: unknown) => e instanceof GitHubError && e.status === 401);
  const c2 = createClient({
    token: 't',
    fetch: scriptedFetch([jsonResponse({ errors: [{ message: 'Field x missing' }] })]).fetch,
    sleep,
  });
  await assert.rejects(c2.query('{ x }'), /Field x missing/);
});

test('client gives up after maxRetries', async () => {
  const { fetch } = scriptedFetch([jsonResponse({}, 502), jsonResponse({}, 502), jsonResponse({}, 502)]);
  const client = createClient({ token: 't', fetch, sleep, maxRetries: 2 });
  await assert.rejects(client.query('{ x }'), (e: unknown) => e instanceof GitHubError && e.tooHeavy);
});

function rawPr(number: number, mergedAt: string, extra: Partial<RawPullRequest> = {}): RawPullRequest {
  return {
    number,
    title: `fix: ${number}`,
    url: `https://github.com/acme/app/pull/${number}`,
    createdAt: '2026-01-01T00:00:00Z',
    mergedAt,
    updatedAt: mergedAt,
    baseRefName: 'develop',
    headRefName: `b${number}`,
    additions: 1,
    deletions: 1,
    changedFiles: 1,
    author: { login: 'ada', __typename: 'User' },
    commits: { totalCount: 2 },
    reviewThreads: { totalCount: 1 },
    closingIssuesReferences: {
      nodes: [{ number: 5, title: 'Bug', url: 'u', repository: { nameWithOwner: 'acme/app' } }],
    },
    reviews: {
      pageInfo: { hasNextPage: false, endCursor: null },
      nodes: [{ state: 'APPROVED', submittedAt: null, author: { login: 'grace', __typename: 'User' } }],
    },
    ...extra,
  };
}

/** A fake client that answers by query name. */
function fakeClient(
  handler: (query: string, variables: Record<string, unknown>) => unknown,
): GraphQLClient & { calls: number } {
  const c = {
    calls: 0,
    async query<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
      c.calls += 1;
      return handler(query, variables) as T;
    },
  };
  return c;
}

test('merged PRs: paginates, filters to the window and stops at older updates', async () => {
  const since = Date.parse('2026-02-01T00:00:00Z');
  const until = Date.parse('2026-03-01T00:00:00Z');
  const pages = [
    {
      nodes: [rawPr(1, '2026-03-02T00:00:00Z'), rawPr(2, '2026-02-20T00:00:00Z')],
      pageInfo: { hasNextPage: true, endCursor: 'c1' },
    },
    {
      nodes: [rawPr(3, '2026-02-01T00:00:00Z'), rawPr(4, '2026-01-31T23:59:59Z'), rawPr(5, '2026-02-15T00:00:00Z')],
      pageInfo: { hasNextPage: true, endCursor: 'c2' },
    },
    { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
  ];
  const client = fakeClient(() => ({ repository: { pullRequests: pages.shift() } }));
  const prs = await collectMergedPrs(client, 'acme/app', since, until, { pageSize: 50, log: () => {} });
  assert.deepEqual(
    prs.map((p) => p.number),
    [2, 3],
  );
  assert.equal(client.calls, 2, 'stops paging once updatedAt is before the window');
  assert.equal(prs[0]?.commits, 2);
  assert.deepEqual(
    prs[0]?.closingIssues.map((i) => i.number),
    [5],
  );
  assert.equal(prs[0]?.reviews[0]?.author?.login, 'grace');
});

test('merged PRs: fetches extra review pages for PRs with many reviews', async () => {
  const pr = rawPr(9, '2026-02-10T00:00:00Z', {
    reviews: {
      pageInfo: { hasNextPage: true, endCursor: 'r1' },
      nodes: [{ state: 'COMMENTED', submittedAt: null, author: { login: 'a', __typename: 'User' } }],
    },
  });
  const client = fakeClient((query, vars) => {
    if (query.includes('PullRequestReviews')) {
      return vars.after === 'r1'
        ? {
            repository: {
              pullRequest: {
                reviews: {
                  pageInfo: { hasNextPage: true, endCursor: 'r2' },
                  nodes: [{ state: 'APPROVED', submittedAt: null, author: { login: 'b', __typename: 'User' } }],
                },
              },
            },
          }
        : {
            repository: {
              pullRequest: {
                reviews: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [{ state: 'APPROVED', submittedAt: null, author: { login: 'renovate', __typename: 'Bot' } }],
                },
              },
            },
          };
    }
    return { repository: { pullRequests: { nodes: [pr], pageInfo: { hasNextPage: false, endCursor: null } } } };
  });
  const prs = await collectMergedPrs(client, 'acme/app', 0, Date.parse('2027-01-01'), { pageSize: 50, log: () => {} });
  assert.deepEqual(
    prs[0]?.reviews.map((r) => r.author?.login),
    ['a', 'b', 'renovate'],
  );
  assert.equal(prs[0]?.reviews[2]?.author?.isBot, true);
});

test('merged PRs: halves the page size after repeated server errors', async () => {
  const sizes: number[] = [];
  const client = fakeClient((_q, vars) => {
    sizes.push(vars.first as number);
    if ((vars.first as number) > 12) throw new GitHubError('GitHub returned 502', 502, true);
    return { repository: { pullRequests: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } };
  });
  await collectMergedPrs(client, 'acme/app', 0, 1, { pageSize: 50, log: () => {} });
  assert.deepEqual(sizes, [50, 25, 12]);
});

test('merged PRs: asks for smaller pages when GitHub reports a heavy query in the body', async () => {
  const pullRequests = { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } };
  const sizesFor = async (error: { type?: string; message: string }) => {
    const sizes: number[] = [];
    const fetch: FetchLike = async (_url, init) => {
      const { first } = JSON.parse(init.body).variables;
      sizes.push(first);
      // Partial data comes with the error, and must not be taken as the whole page.
      return jsonResponse({ data: { repository: { pullRequests } }, ...(first > 20 ? { errors: [error] } : {}) });
    };
    const client = createClient({ token: 't', fetch, sleep, maxRetries: 1 });
    await collectMergedPrs(client, 'acme/app', 0, 1, { pageSize: 50, log: () => {} });
    return sizes;
  };
  const limit = { type: 'RESOURCE_LIMITS_EXCEEDED', message: 'Too much.' };
  assert.deepEqual(await sizesFor(limit), [50, 25, 12], 'at once');
  assert.deepEqual(await sizesFor({ message: 'Resource limits for this query exceeded.' }), [50, 25, 12]);
  const failed = { message: 'Something went wrong while executing your query. This may be the result of a timeout.' };
  assert.deepEqual(await sizesFor(failed), [50, 50, 25, 25, 12], 'after a retry');
});

test('client does not return partial data from an overloaded query', async () => {
  const { fetch } = scriptedFetch([
    jsonResponse({ data: { a: null }, errors: [{ type: 'RESOURCE_LIMITS_EXCEEDED', message: 'Too much.' }] }),
  ]);
  const client = createClient({ token: 't', fetch, sleep });
  await assert.rejects(client.query('{ a }', {}, { partial: true }), /Too much/);
});

test('missing repositories produce a clear error', async () => {
  const client = fakeClient(() => ({ repository: null }));
  await assert.rejects(
    collectMergedPrs(client, 'acme/gone', 0, 1, { pageSize: 50, log: () => {} }),
    /acme\/gone.*not found/,
  );
});

function rawIssue(number: number, extra: Partial<RawIssue> = {}): RawIssue {
  return {
    number,
    title: `Issue ${number}`,
    url: `https://github.com/acme/app/issues/${number}`,
    createdAt: '2026-02-10T00:00:00Z',
    closedAt: null,
    author: { login: 'ada', __typename: 'User' },
    labels: { nodes: [{ name: 'bug' }] },
    timelineItems: { nodes: [] },
    ...extra,
  };
}

test('issues: keeps those created or closed in the window and reads the closer', async () => {
  const pages = [
    {
      nodes: [
        rawIssue(1),
        rawIssue(2, {
          createdAt: '2025-01-01T00:00:00Z',
          closedAt: '2026-02-11T00:00:00Z',
          timelineItems: {
            nodes: [
              {
                actor: { login: 'grace', __typename: 'User' },
                closer: { __typename: 'PullRequest', number: 7, url: 'pr7', repository: { nameWithOwner: 'acme/app' } },
              },
            ],
          },
        }),
        rawIssue(3, { createdAt: '2025-01-01T00:00:00Z' }),
      ],
      pageInfo: { hasNextPage: false, endCursor: null },
    },
  ];
  const client = fakeClient(() => ({ repository: { issues: pages.shift() } }));
  const issues = await collectIssues(client, 'acme/app', Date.parse('2026-02-01'), Date.parse('2026-03-01'), {
    pageSize: 50,
    log: () => {},
  });
  assert.deepEqual(
    issues.map((i) => i.number),
    [1, 2],
  );
  assert.equal(issues[1]?.closedBy?.login, 'grace');
  assert.deepEqual(issues[1]?.closingPr, { repo: 'acme/app', number: 7, url: 'pr7' });
});

test('toIssue tolerates missing timeline data and closers that are commits', () => {
  const i = toIssue(
    'acme/app',
    rawIssue(4, {
      closedAt: '2026-02-11T00:00:00Z',
      timelineItems: { nodes: [{ actor: null, closer: { __typename: 'Commit' } }] },
      labels: null,
    }),
  );
  assert.equal(i.closedBy, null);
  assert.equal(i.closingPr, null);
  assert.deepEqual(i.labels, []);
});

/** Answer a CurrentNames query, with old names mapped to new ones. */
function namesFor(query: string, renames: Record<string, string> = {}): Record<string, { nameWithOwner: string }> {
  return Object.fromEntries(
    [...query.matchAll(/(r\d+): repository\(owner: "(.+?)", name: "(.+?)"\)/g)].map(([, alias, owner, name]) => [
      alias,
      { nameWithOwner: renames[`${owner}/${name}`] ?? `${owner}/${name}` },
    ]),
  );
}

test('renamed repositories are collected once, under their current name', async () => {
  const at = '2026-03-10T10:00:00Z';
  const pageInfo = { hasNextPage: false, endCursor: null };
  const renames = { 'old/app': 'new/app', 'old/hidden': 'new/hidden' };
  const client = fakeClient((query) => {
    if (query.includes('CurrentNames')) return namesFor(query, renames);
    if (query.includes('OwnerRepos')) {
      const nodes = ['new/app', 'new/hidden'].map((nameWithOwner) => ({
        nameWithOwner,
        isArchived: false,
        isFork: false,
      }));
      return { repositoryOwner: { repositories: { pageInfo, nodes } } };
    }
    if (!query.includes('MergedPullRequests')) return { repository: { issues: { pageInfo, nodes: [] } } };
    const ticket = { number: 12, title: '', url: '', repository: { nameWithOwner: 'new/app' } };
    const node = (number: number, baseRefName: string) => ({
      number,
      title: 'fix: login (#12)',
      url: '',
      createdAt: at,
      mergedAt: at,
      updatedAt: at,
      baseRefName,
      headRefName: 'x',
      additions: 0,
      deletions: 0,
      changedFiles: 0,
      author: { login: 'ada', __typename: 'User' },
      commits: { totalCount: 1 },
      reviewThreads: { totalCount: 0 },
      closingIssuesReferences: { nodes: [ticket] },
      reviews: { pageInfo, nodes: [] },
    });
    return { repository: { pullRequests: { pageInfo, nodes: [node(1, 'dev'), node(2, 'production')] } } };
  });
  const config = resolveConfig({
    org: 'new',
    repositories: ['old/app'],
    exclude: ['old/hidden'],
    releaseBranches: ['old/app:production'],
  });
  const ds = await collect(config, { client, now: Date.parse('2026-03-15T12:00:00Z') });
  assert.deepEqual(ds.repositories, ['new/app']);
  const { totals } = analyze(
    ds,
    { from: '2026-03-01', to: '2026-03-31' },
    withCurrentNames(config.analysis, ds.renamed),
  );
  assert.deepEqual([totals.mergedPrs, totals.tickets, totals.promotions], [1, 1, 1]);
});

test('collect merges org repos with explicit ones, skipping archived, forks and excludes', async () => {
  const config = resolveConfig({
    org: 'acme',
    repositories: ['acme/app', 'other/lib'],
    exclude: ['acme/secret'],
    timezone: 'UTC',
    windowMonths: 1,
  });
  const asked: string[] = [];
  const client = fakeClient((query, vars) => {
    if (query.includes('CurrentNames')) return namesFor(query);
    if (query.includes('OwnerRepos')) {
      return {
        repositoryOwner: {
          repositories: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [
              { nameWithOwner: 'acme/app', isArchived: false, isFork: false },
              { nameWithOwner: 'acme/old', isArchived: true, isFork: false },
              { nameWithOwner: 'acme/fork', isArchived: false, isFork: true },
              { nameWithOwner: 'acme/secret', isArchived: false, isFork: false },
              { nameWithOwner: 'acme/web', isArchived: false, isFork: false },
            ],
          },
        },
      };
    }
    asked.push(`${vars.owner}/${vars.name}`);
    const empty = { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } };
    return query.includes('MergedPullRequests')
      ? { repository: { pullRequests: empty } }
      : { repository: { issues: empty } };
  });
  const now = Date.parse('2026-03-15T12:00:00Z');
  const ds = await collect(config, { client, now });
  assert.deepEqual(ds.repositories, ['acme/app', 'other/lib', 'acme/web']);
  assert.equal(ds.window.since, '2026-02-15T00:00:00.000Z');
  assert.equal(new Set(asked).size, 3);
});

test('windowStart counts calendar months back in the configured zone', () => {
  const now = Date.parse('2026-03-31T20:00:00Z');
  assert.equal(new Date(windowStart(now, 'UTC', 1)).toISOString(), '2026-02-28T00:00:00.000Z');
  assert.equal(new Date(windowStart(now, 'Asia/Kolkata', 12)).toISOString(), '2025-03-31T18:30:00.000Z');
});

test('client retries when the connection drops while reading the response', async () => {
  const broken = new Response(new ReadableStream({ start: (c) => c.error(new Error('socket hang up')) }));
  const { fetch } = scriptedFetch([broken, jsonResponse({ data: { ok: 1 } })]);
  assert.deepEqual(await createClient({ token: 't', fetch, sleep }).query('{ ok }'), { ok: 1 });
});

test('client fails fast when the server does not answer with JSON', async () => {
  const { fetch } = scriptedFetch([new Response('<html>')]);
  await assert.rejects(createClient({ token: 't', fetch, sleep }).query('{ ok }'), /did not return JSON/);
});

test('client returns partial data only when asked', async () => {
  const partial = () =>
    scriptedFetch([jsonResponse({ data: { a: 1, b: null }, errors: [{ type: 'NOT_FOUND', message: 'no b' }] })]).fetch;
  const query = (opts?: { partial: boolean }) =>
    createClient({ token: 't', fetch: partial(), sleep }).query('{ a b }', {}, opts);
  assert.deepEqual(await query({ partial: true }), { a: 1, b: null });
  await assert.rejects(query(), /no b/);
});

test('title references to PRs outside the data are looked up and are not tickets', async () => {
  const stacked = pr({ number: 10, title: 'feat: part 2 (#9) for #7, #8 and acme/api#4', closingIssues: [] });
  const queries: string[] = [];
  const client: GraphQLClient = {
    query: async <T>(query: string) => {
      queries.push(query);
      return {
        r0: { ref: { __typename: 'PullRequest' } },
        r1: { ref: { __typename: 'Issue' } },
        r2: null,
      } as T;
    },
  };
  const referencedPrs = await findReferencedPrs(client, [stacked], [issue({ number: 8 })]);
  assert.deepEqual(referencedPrs, ['acme/app#9']);
  assert.match(
    queries[0] ?? '',
    /r1: repository\(owner: "acme", name: "app"\) \{ ref: issueOrPullRequest\(number: 7\)/,
  );
  assert.match(queries[0] ?? '', /r2: repository\(owner: "acme", name: "api"\)/);
  assert.equal(queries[0]?.includes('number: 8'), false, 'known issues are not looked up');

  const range = { from: '2026-03-01', to: '2026-03-31' };
  assert.equal(analyze({ pullRequests: [stacked], issues: [], referencedPrs }, range, options()).totals.tickets, 3);
});
