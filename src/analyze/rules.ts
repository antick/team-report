/**
 * Individual counting rules. Each one is a small pure function so the tests
 * can pin its behaviour down without building a whole report.
 */
import type { Actor, AnalysisOptions, IssueRecord, PrTypeRule, PullRequestRecord } from '../types.ts';

export const UNTAGGED = 'untagged';
/** GitHub shows deleted accounts as "ghost". */
export const GHOST = 'ghost';

export const DEFAULT_PR_TYPES: PrTypeRule[] = [
  { type: 'feat', prefixes: ['feat', 'feature'] },
  { type: 'fix', prefixes: ['fix', 'bugfix', 'hotfix'] },
  { type: 'update', prefixes: ['update'] },
  { type: 'refactor', prefixes: ['refactor'] },
  { type: 'perf', prefixes: ['perf'] },
  { type: 'chore', prefixes: ['chore', 'deps'] },
  { type: 'docs', prefixes: ['docs', 'doc'] },
  { type: 'test', prefixes: ['test', 'tests'] },
  { type: 'ci', prefixes: ['ci', 'build'] },
  { type: 'style', prefixes: ['style'] },
  { type: 'revert', prefixes: ['revert'] },
];

export function isBot(actor: Actor | null, options: Pick<AnalysisOptions, 'bots'>): boolean {
  if (!actor) return false;
  const login = actor.login.toLowerCase();
  return actor.isBot || login.endsWith('[bot]') || options.bots.includes(login);
}

export function loginOf(actor: Actor | null): string {
  return actor?.login ?? GHOST;
}

export function displayName(login: string, options: Pick<AnalysisOptions, 'members'>): string {
  const key = login.toLowerCase();
  // Own keys only: GitHub logins such as "constructor" are also built-in object properties.
  return Object.hasOwn(options.members, key) ? (options.members[key] ?? login) : login;
}

/** True when the PR targets a release/production branch and is a promotion, not new work. */
export function isPromotion(
  pr: Pick<PullRequestRecord, 'repo' | 'baseRef'>,
  options: Pick<AnalysisOptions, 'releaseBranches'>,
): boolean {
  const base = pr.baseRef.toLowerCase();
  const repo = pr.repo.toLowerCase();
  return options.releaseBranches.some((entry) => {
    const e = entry.toLowerCase();
    const colon = e.lastIndexOf(':');
    if (colon === -1) return e === base;
    return e.slice(0, colon) === repo && e.slice(colon + 1) === base;
  });
}

/** Point "old/name:branch" release branches at the repository's current name, which the data uses. */
export function withCurrentNames(options: AnalysisOptions, renamed: Record<string, string> = {}): AnalysisOptions {
  const releaseBranches = options.releaseBranches.map((entry) => {
    const colon = entry.lastIndexOf(':');
    const repo = entry.slice(0, Math.max(0, colon)).toLowerCase();
    return Object.hasOwn(renamed, repo) ? `${renamed[repo]}${entry.slice(colon)}` : entry;
  });
  return { ...options, releaseBranches };
}

const BRACKET = /^\s*\[([^\]]+)\]/;
// A hyphen separates only next to a space, so "Test-driven retries" has no prefix.
const CONVENTIONAL = /^\s*([A-Za-z][A-Za-z-]*)(?:\([^)]*\))?!?(?:\s*[:|–—]|\s+-|-\s)/;

/**
 * PR type from a title prefix: "fix: …", "feat(api)!: …", "[FIX] …", "FIX - …".
 * Matching is case-insensitive; unknown or missing prefixes are "untagged".
 */
export function prType(title: string, rules: PrTypeRule[]): string {
  const token = (BRACKET.exec(title)?.[1] ?? CONVENTIONAL.exec(title)?.[1])?.trim().toLowerCase();
  if (!token) return UNTAGGED;
  const rule = rules.find((r) => r.prefixes.includes(token));
  return rule ? rule.type : UNTAGGED;
}

/** The PR type a label names, or null. */
export function labelType(label: string, rules: PrTypeRule[]): string | null {
  const l = label.toLowerCase();
  return rules.find((r) => r.prefixes.includes(l) || r.type === l)?.type ?? null;
}

/** Issue type: the closing PR's type when known, else the first label that names a type. */
export function issueType(issue: IssueRecord, closingPrTitle: string | null, rules: PrTypeRule[]): string {
  if (closingPrTitle !== null) {
    const t = prType(closingPrTitle, rules);
    if (t !== UNTAGGED) return t;
  }
  for (const label of issue.labels) {
    const type = labelType(label, rules);
    if (type !== null) return type;
  }
  return UNTAGGED;
}

export const ticketKey = (repo: string, number: number): string => `${repo.toLowerCase()}#${number}`;

// "#123" or "owner/repo#123", not preceded by a word character, "/" or "&" (HTML entities).
export const TITLE_REF = /(?<![\w/&])(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(\d+)\b/g;

/** Keys of the `#123` and `owner/repo#123` references in a PR title. */
export function titleRefs(pr: Pick<PullRequestRecord, 'repo' | 'title'>): string[] {
  return [...pr.title.matchAll(TITLE_REF)].map((m) => ticketKey(m[1] ?? pr.repo, Number(m[2])));
}

/**
 * Tickets a merged PR accounts for: its closing issues plus `#123` references
 * in its title. Title references that point at a known pull request (for
 * example the parent of a stacked PR) are not tickets.
 */
export function prTickets(pr: PullRequestRecord, knownPrs: ReadonlySet<string>): Set<string> {
  const keys = new Set<string>();
  for (const issue of pr.closingIssues) keys.add(ticketKey(issue.repo, issue.number));
  for (const key of titleRefs(pr)) {
    if (key === ticketKey(pr.repo, pr.number) || knownPrs.has(key)) continue;
    keys.add(key);
  }
  return keys;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
}
