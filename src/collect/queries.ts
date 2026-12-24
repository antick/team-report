/** GraphQL documents and the raw response shapes the collector reads. */

const ACTOR = 'login __typename';

export const OWNER_REPOS = /* GraphQL */ `
query OwnerRepos($login: String!, $first: Int!, $after: String) {
  repositoryOwner(login: $login) {
    repositories(first: $first, after: $after, ownerAffiliations: [OWNER], orderBy: { field: NAME, direction: ASC }) {
      pageInfo { hasNextPage endCursor }
      nodes { nameWithOwner isArchived isFork }
    }
  }
}`;

export const MERGED_PRS = /* GraphQL */ `
query MergedPullRequests($owner: String!, $name: String!, $first: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: MERGED, first: $first, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number title url createdAt mergedAt updatedAt baseRefName headRefName
        additions deletions changedFiles
        author { ${ACTOR} }
        commits { totalCount }
        reviewThreads { totalCount }
        closingIssuesReferences(first: 25) {
          nodes { number title url repository { nameWithOwner } }
        }
        reviews(first: 50) {
          pageInfo { hasNextPage endCursor }
          nodes { state submittedAt author { ${ACTOR} } }
        }
      }
    }
  }
}`;

export const PR_REVIEWS = /* GraphQL */ `
query PullRequestReviews($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviews(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { state submittedAt author { ${ACTOR} } }
      }
    }
  }
}`;

export const ISSUES = /* GraphQL */ `
query Issues($owner: String!, $name: String!, $first: Int!, $after: String, $since: DateTime!) {
  repository(owner: $owner, name: $name) {
    issues(first: $first, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }, filterBy: { since: $since }) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number title url createdAt closedAt
        author { ${ACTOR} }
        labels(first: 20) { nodes { name } }
        timelineItems(itemTypes: [CLOSED_EVENT], last: 1) {
          nodes {
            ... on ClosedEvent {
              actor { ${ACTOR} }
              closer {
                __typename
                ... on PullRequest { number url repository { nameWithOwner } }
              }
            }
          }
        }
      }
    }
  }
}`;

/** Asks for the current "owner/name" of each repository; GitHub follows renames. */
export function currentNames(repos: string[]): string {
  const fields = repos.map((repo, i) => {
    const [owner, name] = repo.split('/');
    return `r${i}: repository(owner: "${owner}", name: "${name}") { nameWithOwner }`;
  });
  return `query CurrentNames {\n  ${fields.join('\n  ')}\n}`;
}
export type CurrentNamesResponse = Record<string, { nameWithOwner: string } | null>;

/** Asks whether each "owner/name#123" key is an issue or a pull request. Keys must match TITLE_REF. */
export function referenceKinds(keys: string[]): string {
  const fields = keys.map((key, i) => {
    const [, owner, name, number] = /^(.+)\/(.+)#(\d+)$/.exec(key) as unknown as [string, string, string, string];
    return `r${i}: repository(owner: "${owner}", name: "${name}") { ref: issueOrPullRequest(number: ${number}) { __typename } }`;
  });
  return `query ReferenceKinds {\n  ${fields.join('\n  ')}\n}`;
}
export type ReferenceKindsResponse = Record<string, { ref: { __typename: string } | null } | null>;

export interface PageInfo {
  hasNextPage: boolean;
  endCursor: string | null;
}
export interface RawActor {
  login: string;
  __typename: string;
}
export interface RawReview {
  state: string;
  submittedAt: string | null;
  author: RawActor | null;
}

export interface RawPullRequest {
  number: number;
  title: string;
  url: string;
  createdAt: string;
  mergedAt: string | null;
  updatedAt: string;
  baseRefName: string;
  headRefName: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  author: RawActor | null;
  commits: { totalCount: number };
  reviewThreads: { totalCount: number };
  closingIssuesReferences: {
    nodes: Array<{ number: number; title: string; url: string; repository: { nameWithOwner: string } } | null>;
  } | null;
  reviews: { pageInfo: PageInfo; nodes: Array<RawReview | null> } | null;
}

export interface RawIssue {
  number: number;
  title: string;
  url: string;
  createdAt: string;
  closedAt: string | null;
  author: RawActor | null;
  labels: { nodes: Array<{ name: string } | null> } | null;
  timelineItems: {
    nodes: Array<{
      actor?: RawActor | null;
      closer?: { __typename: string; number?: number; url?: string; repository?: { nameWithOwner: string } } | null;
    } | null>;
  } | null;
}

export interface OwnerReposResponse {
  repositoryOwner: {
    repositories: {
      pageInfo: PageInfo;
      nodes: Array<{ nameWithOwner: string; isArchived: boolean; isFork: boolean } | null>;
    };
  } | null;
}
export interface MergedPrsResponse {
  repository: { pullRequests: { pageInfo: PageInfo; nodes: Array<RawPullRequest | null> } } | null;
}
export interface PrReviewsResponse {
  repository: { pullRequest: { reviews: { pageInfo: PageInfo; nodes: Array<RawReview | null> } } | null } | null;
}
export interface IssuesResponse {
  repository: { issues: { pageInfo: PageInfo; nodes: Array<RawIssue | null> } } | null;
}
