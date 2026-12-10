/** Programmatic API. Each stage can be used on its own. */
export { analyze, groupBy } from './analyze/report.ts';
export * from './analyze/rules.ts';
export { collect, createClient, GitHubError, windowStart } from './collect/index.ts';
export type { GraphQLClient } from './collect/index.ts';
export { defineConfig, loadConfig, resolveConfig, ConfigError } from './config.ts';
export type { ResolvedConfig, TeamReportConfig } from './config.ts';
export { summarize, buildPrompt, ProviderError } from './summarize/index.ts';
export { toSiteData, writeSite, redactPrTitle } from './build/index.ts';
export { demoDataset, demoSummaries, demoConfig } from './demo.ts';
export * from './time.ts';
export type * from './types.ts';
