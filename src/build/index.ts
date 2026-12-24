import { existsSync } from 'node:fs';
import { copyFile, mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPromotion, labelType, prType, TITLE_REF, UNTAGGED, withCurrentNames } from '../analyze/rules.ts';
import type { ResolvedConfig } from '../config.ts';
import type {
  AnalysisOptions,
  Dataset,
  IssueRecord,
  PrTypeRule,
  PullRequestRecord,
  SiteData,
  SummaryStore,
} from '../types.ts';
import { DATASET_SCHEMA_VERSION } from '../types.ts';

export const SITE_ASSETS = ['index.html', 'app.js', 'styles.css'] as const;

/** Directory with the bundled dashboard files (dist/site next to dist/build). */
export function defaultAssetsDir(): string {
  return fileURLToPath(new URL('../site/', import.meta.url));
}

/**
 * Replace a PR title with only what the counting rules need: its type prefix
 * and any `#123` references. Nothing else of the title is published. The type is
 * bracketed because that form also reads back types with digits or spaces.
 */
export function redactPrTitle(title: string, rules: PrTypeRule[]): string {
  const type = prType(title, rules);
  const refs = title.match(TITLE_REF) ?? [];
  return [type === UNTAGGED ? '' : `[${type}]`, ...refs].join(' ').trim();
}

function redactPr(pr: PullRequestRecord, options: AnalysisOptions): PullRequestRecord {
  return {
    ...pr,
    title: redactPrTitle(pr.title, options.prTypes),
    // Release branches are already in the published settings, and are needed to spot promotions.
    baseRef: isPromotion(pr, options) ? pr.baseRef : '',
    headRef: '',
    closingIssues: pr.closingIssues.map((i) => ({ ...i, title: '' })),
  };
}

/** Labels can name customers or projects, so only those that decide an issue's type are kept. */
function redactIssue(issue: IssueRecord, rules: PrTypeRule[]): IssueRecord {
  return { ...issue, title: '', labels: issue.labels.filter((l) => labelType(l, rules) !== null) };
}

/** Combine the dataset, summaries and publishable settings into data.json. */
export function toSiteData(dataset: Dataset, summaries: SummaryStore | null, config: ResolvedConfig): SiteData {
  const hide = config.hideTitles;
  const options = withCurrentNames(config.analysis, dataset.renamed);
  return {
    schemaVersion: DATASET_SCHEMA_VERSION,
    title: config.title,
    generatedAt: dataset.generatedAt,
    window: dataset.window,
    repositories: dataset.repositories,
    hideTitles: hide,
    options,
    pullRequests: hide ? dataset.pullRequests.map((pr) => redactPr(pr, options)) : dataset.pullRequests,
    issues: hide ? dataset.issues.map((i) => redactIssue(i, options.prTypes)) : dataset.issues,
    referencedPrs: dataset.referencedPrs ?? [],
    webUrl: config.github.webUrl,
    // Summaries quote titles, so they are never published when titles are hidden.
    summaries: hide ? [] : (summaries?.summaries ?? []),
  };
}

/** Write a file atomically so an interrupted build never leaves half a file. */
export async function writeFileAtomic(path: string, content: string): Promise<void> {
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, content);
  await rename(tmp, path);
}

export async function writeSite(site: SiteData, outDir: string, assetsDir = defaultAssetsDir()): Promise<string[]> {
  for (const f of SITE_ASSETS) {
    if (!existsSync(join(assetsDir, f))) {
      throw new Error(
        `Dashboard asset ${f} is missing from ${assetsDir}. Run "npm run build" first if you are working from source.`,
      );
    }
  }
  await mkdir(outDir, { recursive: true });
  for (const f of SITE_ASSETS) await copyFile(join(assetsDir, f), join(outDir, f));
  await writeFileAtomic(join(outDir, 'data.json'), JSON.stringify(site));
  await writeFile(join(outDir, '.nojekyll'), '');
  return [...SITE_ASSETS, 'data.json'];
}
