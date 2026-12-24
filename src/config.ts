import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_PR_TYPES } from './analyze/rules.ts';
import { assertTimeZone } from './time.ts';
import type { AnalysisOptions, PrTypeRule } from './types.ts';

export type SummaryProvider = 'anthropic' | 'openai';

/** The shape users write in team-report.config.json (or .js/.mjs/.ts). */
export interface TeamReportConfig {
  $schema?: string;
  title?: string;
  org?: string;
  repositories?: string[];
  exclude?: string[];
  includeArchived?: boolean;
  includeForks?: boolean;
  members?: Record<string, string> | Array<{ login: string; name?: string }>;
  bots?: string[];
  timezone?: string;
  releaseBranches?: string | string[];
  prTypes?: Array<string | { type: string; prefixes?: string[] }>;
  weekStartsOn?: number | 'sunday' | 'monday' | 'saturday';
  windowMonths?: number;
  hideTitles?: boolean;
  dataDir?: string;
  outDir?: string;
  github?: { apiUrl?: string; tokenEnv?: string };
  summary?: {
    provider: SummaryProvider;
    model?: string;
    apiKeyEnv?: string;
    baseUrl?: string;
    weeks?: number;
    months?: number;
    instructions?: string;
  } | null;
}

export interface ResolvedConfig {
  configPath: string | null;
  title: string;
  org: string | null;
  repositories: string[];
  exclude: string[];
  includeArchived: boolean;
  includeForks: boolean;
  windowMonths: number;
  hideTitles: boolean;
  dataDir: string;
  outDir: string;
  /** `webUrl` is the server's web address, worked out from `apiUrl`. */
  github: { apiUrl: string; webUrl: string; tokenEnv: string };
  summary: {
    provider: SummaryProvider;
    model: string;
    apiKeyEnv: string;
    baseUrl: string;
    weeks: number;
    months: number;
    instructions: string;
  } | null;
  analysis: AnalysisOptions;
}

export const CONFIG_FILES = [
  'team-report.config.json',
  'team-report.config.mjs',
  'team-report.config.js',
  'team-report.config.ts',
];

export class ConfigError extends Error {
  override name = 'ConfigError';
}

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const WEEKDAYS: Record<string, number> = { sunday: 0, monday: 1, saturday: 6 };

const PROVIDER_DEFAULTS: Record<SummaryProvider, { model: string; apiKeyEnv: string; baseUrl: string }> = {
  anthropic: { model: 'claude-opus-5-5', apiKeyEnv: 'ANTHROPIC_API_KEY', baseUrl: 'https://api.anthropic.com' },
  openai: { model: '', apiKeyEnv: 'OPENAI_API_KEY', baseUrl: 'https://api.openai.com/v1' },
};

function fail(message: string): never {
  throw new ConfigError(message);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

type Kind = 'string' | 'boolean' | 'other';

// Typed by the config itself, so a new setting cannot be forgotten here. "other" is checked where it is read.
const CONFIG_KEYS: Record<keyof TeamReportConfig, Kind> = {
  $schema: 'string',
  title: 'string',
  org: 'string',
  repositories: 'other',
  exclude: 'other',
  includeArchived: 'boolean',
  includeForks: 'boolean',
  members: 'other',
  bots: 'other',
  timezone: 'string',
  releaseBranches: 'other',
  prTypes: 'other',
  weekStartsOn: 'other',
  windowMonths: 'other',
  hideTitles: 'boolean',
  dataDir: 'string',
  outDir: 'string',
  github: 'other',
  summary: 'other',
};
const GITHUB_KEYS: Record<keyof NonNullable<TeamReportConfig['github']>, Kind> = {
  apiUrl: 'string',
  tokenEnv: 'string',
};
const SUMMARY_KEYS: Record<keyof NonNullable<TeamReportConfig['summary']>, Kind> = {
  provider: 'string',
  model: 'string',
  apiKeyEnv: 'string',
  baseUrl: 'string',
  weeks: 'other',
  months: 'other',
  instructions: 'string',
};

/** Number of single-character edits between two words. */
function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(
        (row[j] ?? 0) + 1,
        (next[j - 1] ?? 0) + 1,
        (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    row = next;
  }
  return row[b.length] ?? 0;
}

/** Reject misspelled settings and wrong types: a silently ignored "hideTitles" would publish titles. */
function checkKeys(value: Record<string, unknown>, keys: Record<string, Kind>, prefix = ''): void {
  for (const [key, v] of Object.entries(value)) {
    if (!Object.hasOwn(keys, key)) {
      const distance = (k: string): number => editDistance(k.toLowerCase(), key.toLowerCase());
      const [closest = ''] = Object.keys(keys).sort((a, b) => distance(a) - distance(b));
      const hint = distance(closest) <= 3 ? ` Did you mean "${prefix}${closest}"?` : '';
      fail(`Unknown setting "${prefix}${key}".${hint}`);
    }
    if (v === undefined) continue;
    if (keys[key] === 'string' && typeof v !== 'string') fail(`"${prefix}${key}" must be a string`);
    if (keys[key] === 'boolean' && typeof v !== 'boolean') fail(`"${prefix}${key}" must be true or false`);
  }
}

function stringArray(v: unknown, field: string): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || x.trim() === '')) {
    fail(`"${field}" must be an array of non-empty strings`);
  }
  return v.map((x: string) => x.trim());
}

function positiveInt(v: unknown, field: string, fallback: number, max = 1000): number {
  if (v === undefined) return fallback;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > max)
    fail(`"${field}" must be a whole number between 0 and ${max}`);
  return v;
}

const MEMBER_KEYS: Record<string, Kind> = { login: 'string', name: 'string' };
const PR_TYPE_KEYS: Record<string, Kind> = { type: 'string', prefixes: 'other' };

function normalizeMembers(v: TeamReportConfig['members']): Record<string, string> {
  const out: Record<string, string> = {};
  if (v === undefined) return out;
  if (Array.isArray(v)) {
    for (const [i, m] of v.entries()) {
      if (isObject(m)) checkKeys(m, MEMBER_KEYS, `members[${i}].`);
      if (!isObject(m) || typeof m.login !== 'string' || !m.login) fail('"members" entries need a "login" string');
      out[m.login.toLowerCase()] = typeof m.name === 'string' && m.name ? m.name : m.login;
    }
    return out;
  }
  if (!isObject(v)) fail('"members" must map GitHub logins to display names, or be a list of { login, name }');
  for (const [login, name] of Object.entries(v)) {
    if (typeof name !== 'string') fail(`"members.${login}" must be a display-name string`);
    out[login.toLowerCase()] = name || login;
  }
  return out;
}

function normalizePrTypes(v: TeamReportConfig['prTypes']): PrTypeRule[] {
  if (v === undefined) return DEFAULT_PR_TYPES.map((r) => ({ ...r, prefixes: [...r.prefixes] }));
  if (!Array.isArray(v) || v.length === 0) fail('"prTypes" must be a non-empty array');
  return v.map((entry, i) => {
    if (isObject(entry)) checkKeys(entry, PR_TYPE_KEYS, `prTypes[${i}].`);
    if (typeof entry === 'string' && entry.trim()) {
      return { type: entry.trim(), prefixes: [entry.trim().toLowerCase()] };
    }
    if (isObject(entry) && typeof entry.type === 'string' && entry.type.trim()) {
      const prefixes = stringArray(entry.prefixes, `prTypes.${entry.type}.prefixes`).map((p) => p.toLowerCase());
      const own = entry.type.trim().toLowerCase();
      return { type: entry.type.trim(), prefixes: prefixes.includes(own) ? prefixes : [own, ...prefixes] };
    }
    return fail('"prTypes" entries must be strings or { "type": "fix", "prefixes": ["bugfix"] }');
  });
}

/** "https://api.github.com/graphql" → "https://github.com"; Enterprise Server keeps its own host. */
function webUrlOf(apiUrl: string): string {
  if (!URL.canParse(apiUrl)) fail(`"github.apiUrl" "${apiUrl}" is not a valid URL`);
  const { protocol, host, hostname } = new URL(apiUrl);
  if (protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(hostname))
    fail('"github.apiUrl" must use https, because the GitHub token is sent to it');
  return `${protocol}//${host.replace(/^api\./, '')}`;
}

/** Validate a raw config object and fill in defaults. */
export function resolveConfig(raw: unknown, configPath: string | null = null): ResolvedConfig {
  if (!isObject(raw)) fail('The config must be a JSON object');
  checkKeys(raw, CONFIG_KEYS);
  const c = raw as TeamReportConfig;
  if (c.github !== undefined) {
    if (!isObject(c.github)) fail('"github" must be an object');
    checkKeys(c.github, GITHUB_KEYS, 'github.');
  }

  const repositories = stringArray(c.repositories, 'repositories');
  const exclude = stringArray(c.exclude, 'exclude');
  for (const [field, list] of Object.entries({ repositories, exclude }))
    for (const r of list) if (!REPO_RE.test(r)) fail(`"${r}" in "${field}" must look like "owner/name"`);
  const org =
    c.org === undefined
      ? null
      : typeof c.org === 'string' && c.org.trim()
        ? c.org.trim()
        : fail('"org" must be a string');
  if (!org && repositories.length === 0) fail('Set "repositories" (["owner/name", …]) or "org"');

  const timezone = c.timezone ?? 'UTC';
  try {
    assertTimeZone(timezone);
  } catch {
    fail(`"timezone" "${timezone}" is not a known IANA time zone (for example "Europe/Berlin")`);
  }

  let weekStartsOn: number;
  if (typeof c.weekStartsOn === 'string') {
    weekStartsOn =
      WEEKDAYS[c.weekStartsOn.toLowerCase()] ?? fail('"weekStartsOn" must be "monday", "sunday", "saturday" or 0–6');
  } else {
    weekStartsOn = positiveInt(c.weekStartsOn, 'weekStartsOn', 1, 6);
  }

  const releaseBranches = stringArray(
    typeof c.releaseBranches === 'string' ? [c.releaseBranches] : c.releaseBranches,
    'releaseBranches',
  );

  let summary: ResolvedConfig['summary'] = null;
  if (c.summary) {
    if (!isObject(c.summary)) fail('"summary" must be an object');
    checkKeys(c.summary, SUMMARY_KEYS, 'summary.');
    const provider = c.summary.provider;
    if (provider !== 'anthropic' && provider !== 'openai') fail('"summary.provider" must be "anthropic" or "openai"');
    const d = PROVIDER_DEFAULTS[provider];
    const model = c.summary.model ?? d.model;
    if (!model) fail('"summary.model" is required for the "openai" provider');
    summary = {
      provider,
      model,
      apiKeyEnv: c.summary.apiKeyEnv ?? d.apiKeyEnv,
      baseUrl: (c.summary.baseUrl ?? d.baseUrl).replace(/\/+$/, ''),
      weeks: positiveInt(c.summary.weeks, 'summary.weeks', 12, 260),
      months: positiveInt(c.summary.months, 'summary.months', 12, 60),
      instructions: c.summary.instructions ?? '',
    };
  }

  const apiUrl = (c.github?.apiUrl ?? 'https://api.github.com/graphql').replace(/\/+$/, '');
  const windowMonths = positiveInt(c.windowMonths, 'windowMonths', 12, 120);
  if (windowMonths === 0) fail('"windowMonths" must be at least 1');

  return {
    configPath,
    title: c.title ?? 'Team report',
    org,
    repositories,
    exclude: exclude.map((r) => r.toLowerCase()),
    includeArchived: c.includeArchived ?? false,
    includeForks: c.includeForks ?? false,
    windowMonths,
    hideTitles: c.hideTitles ?? false,
    dataDir: c.dataDir ?? '.team-report',
    outDir: c.outDir ?? 'site',
    github: {
      apiUrl,
      webUrl: webUrlOf(apiUrl),
      tokenEnv: c.github?.tokenEnv ?? 'GITHUB_TOKEN',
    },
    summary,
    analysis: {
      timezone,
      members: normalizeMembers(c.members),
      bots: stringArray(c.bots, 'bots').map((b) => b.toLowerCase()),
      releaseBranches,
      prTypes: normalizePrTypes(c.prTypes),
      weekStartsOn: weekStartsOn as AnalysisOptions['weekStartsOn'],
    },
  };
}

export function findConfig(cwd: string): string | null {
  for (const name of CONFIG_FILES) {
    const p = resolve(cwd, name);
    if (existsSync(p)) return p;
  }
  return null;
}

export async function loadConfig(cwd: string, explicitPath?: string): Promise<ResolvedConfig> {
  const path = explicitPath ? resolve(cwd, explicitPath) : findConfig(cwd);
  if (!path)
    fail(`No config found. Create ${CONFIG_FILES[0]} (see examples/team-report.config.json) or pass --config.`);
  if (!existsSync(path)) fail(`Config file not found: ${path}`);
  let raw: unknown;
  if (path.endsWith('.json')) {
    try {
      raw = JSON.parse(await readFile(path, 'utf8'));
    } catch (err) {
      fail(`Could not parse ${path}: ${(err as Error).message}`);
    }
  } else {
    const mod = (await import(pathToFileURL(path).href)) as { default?: unknown };
    raw = mod.default ?? mod;
  }
  return resolveConfig(raw, path);
}

/** Helper for typed .ts/.mjs configs: `export default defineConfig({ … })`. */
export function defineConfig(config: TeamReportConfig): TeamReportConfig {
  return config;
}
