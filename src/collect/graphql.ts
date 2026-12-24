/**
 * Minimal GitHub GraphQL client with retries. It waits out primary and
 * secondary rate limits, backs off on server errors, and reports heavy-query
 * failures so callers can retry with smaller pages.
 */

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<Response>;

export interface ClientOptions {
  token: string;
  apiUrl?: string;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
  maxRetries?: number;
  /** Below this many remaining points, wait for the reset before the next call. */
  minRemaining?: number;
  now?: () => number;
  userAgent?: string;
}

export class GitHubError extends Error {
  override name = 'GitHubError';
  readonly status: number | null;
  /** GitHub may answer the same query with a smaller page. */
  readonly tooHeavy: boolean;
  constructor(message: string, status: number | null = null, tooHeavy = false) {
    super(message);
    this.status = status;
    this.tooHeavy = tooHeavy;
  }
}

export interface GraphQLClient {
  /** With `partial`, returns the data GitHub could resolve even when some fields failed. */
  query<T>(query: string, variables?: Record<string, unknown>, opts?: { partial?: boolean }): Promise<T>;
}

// GitHub reports an overloaded query in the body, often with a 200 status and partial data.
const RESOURCE_LIMIT = /resource limits?\b.*exceeded|exceeded.*\bresource limits?\b/i;
const EXECUTION_FAILED = /something went wrong while executing your query|couldn't respond to your request in time/i;

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface GraphQLResponse<T> {
  data?: T;
  errors?: Array<{ type?: string; message: string }>;
}

export function createClient(opts: ClientOptions): GraphQLClient {
  const apiUrl = opts.apiUrl ?? 'https://api.github.com/graphql';
  const doFetch: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init));
  const sleep = opts.sleep ?? defaultSleep;
  const log = opts.log ?? (() => {});
  const maxRetries = opts.maxRetries ?? 6;
  const minRemaining = opts.minRemaining ?? 25;
  const now = opts.now ?? Date.now;
  let pauseUntil = 0;

  const backoff = (attempt: number): number => Math.min(60_000, 1000 * 2 ** attempt) + Math.floor(Math.random() * 250);

  function noteRateLimit(headers: Headers): void {
    const remaining = Number(headers.get('x-ratelimit-remaining'));
    const reset = Number(headers.get('x-ratelimit-reset'));
    if (headers.has('x-ratelimit-remaining') && remaining < minRemaining && reset > 0) {
      pauseUntil = Math.max(pauseUntil, reset * 1000 + 1000);
    }
  }

  function rateLimitWait(res: Response): number {
    const retryAfter = Number(res.headers.get('retry-after'));
    if (retryAfter > 0) return retryAfter * 1000;
    if (res.headers.get('x-ratelimit-remaining') === '0') {
      const reset = Number(res.headers.get('x-ratelimit-reset'));
      if (reset > 0) return Math.max(1000, reset * 1000 - now() + 1000);
    }
    return 60_000; // Secondary rate limits without headers: GitHub asks for at least a minute.
  }

  return {
    async query<T>(
      query: string,
      variables: Record<string, unknown> = {},
      { partial = false }: { partial?: boolean } = {},
    ): Promise<T> {
      let lastError: GitHubError | null = null;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        const wait = pauseUntil - now();
        if (wait > 0) {
          log(`Rate limit nearly used up; waiting ${Math.ceil(wait / 1000)}s for it to reset.`);
          await sleep(wait);
        }

        // Reading the body can fail like the request itself, so both are retried.
        let res: Response;
        let text: string;
        try {
          res = await doFetch(apiUrl, {
            method: 'POST',
            headers: {
              authorization: `bearer ${opts.token}`,
              'content-type': 'application/json',
              accept: 'application/vnd.github+json',
              'user-agent': opts.userAgent ?? 'team-report',
            },
            body: JSON.stringify({ query, variables }),
            signal: AbortSignal.timeout(60_000),
          });
          text = await res.text();
        } catch (err) {
          lastError = new GitHubError(`Network error: ${(err as Error).message}`);
          await sleep(backoff(attempt));
          continue;
        }

        noteRateLimit(res.headers);

        if (res.status === 401) {
          throw new GitHubError('GitHub rejected the token (401). Check that it is set and has not expired.', 401);
        }
        if (res.status === 403 || res.status === 429) {
          if (
            res.status === 403 &&
            !/rate limit|abuse/i.test(text) &&
            res.headers.get('x-ratelimit-remaining') !== '0'
          ) {
            throw new GitHubError(`GitHub refused the request (403): ${text.slice(0, 300)}`, 403);
          }
          const ms = rateLimitWait(res);
          log(`Rate limited by GitHub; retrying in ${Math.ceil(ms / 1000)}s.`);
          lastError = new GitHubError('Rate limited', res.status);
          await sleep(ms);
          continue;
        }
        if (res.status >= 500) {
          lastError = new GitHubError(`GitHub returned ${res.status}`, res.status, true);
          log(`GitHub returned ${res.status}; retrying (${attempt + 1}/${maxRetries}).`);
          await sleep(backoff(attempt));
          continue;
        }
        if (!res.ok) {
          throw new GitHubError(`GitHub returned ${res.status}: ${text.slice(0, 300)}`, res.status);
        }

        let body: GraphQLResponse<T>;
        try {
          body = JSON.parse(text) as GraphQLResponse<T>;
        } catch {
          throw new GitHubError(`${apiUrl} did not return JSON. Check "github.apiUrl".`, res.status);
        }
        if (body.errors?.length) {
          if (body.errors.some((e) => e.type === 'RATE_LIMITED')) {
            const ms = rateLimitWait(res);
            log(`GraphQL rate limit reached; retrying in ${Math.ceil(ms / 1000)}s.`);
            lastError = new GitHubError('Rate limited', 200);
            await sleep(ms);
            continue;
          }
          const messages = body.errors.map((e) => e.message).join('; ');
          // Checked before returning partial data, which would be missing items without saying so.
          if (body.errors.some((e) => e.type === 'RESOURCE_LIMITS_EXCEEDED') || RESOURCE_LIMIT.test(messages))
            throw new GitHubError(`GitHub GraphQL error: ${messages}`, res.status, true);
          if (EXECUTION_FAILED.test(messages)) {
            lastError = new GitHubError(`GitHub GraphQL error: ${messages}`, res.status, true);
            log(`GitHub could not finish the query; retrying (${attempt + 1}/${maxRetries}).`);
            await sleep(backoff(attempt));
            continue;
          }
          if (partial && body.data) return body.data;
          throw new GitHubError(`GitHub GraphQL error: ${messages}`, 200);
        }
        if (body.data === undefined) throw new GitHubError('GitHub returned no data', res.status);
        return body.data;
      }
      throw lastError ?? new GitHubError('Request failed');
    },
  };
}
