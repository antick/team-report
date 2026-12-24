#!/usr/bin/env node
import { existsSync, realpathSync, rmSync } from 'node:fs';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { constants, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { analyze } from './analyze/report.ts';
import { withCurrentNames } from './analyze/rules.ts';
import { toSiteData, writeFileAtomic, writeSite } from './build/index.ts';
import { collect, collectionKey, createClient } from './collect/index.ts';
import { CONFIG_FILES, ConfigError, findConfig, loadConfig, type ResolvedConfig } from './config.ts';
import { demoConfig, demoDataset, demoSummaries } from './demo.ts';
import { openBrowser } from './open.ts';
import { serve } from './serve.ts';
import { emptyStore, summarize } from './summarize/index.ts';
import { isPreset, isValidDate, localDate, resolvePreset } from './time.ts';
import type { Dataset, DateRange, SummaryStore } from './types.ts';
import { DATASET_SCHEMA_VERSION } from './types.ts';

const HELP = `team-report — GitHub team activity dashboards

Usage: team-report [command] [options]

With no command, team-report builds your report and opens it in the browser. It
fetches the data first if there is none yet. Without a config file, it shows the demo.

Commands:
  init        Write a starter team-report.config.json
  collect     Fetch merged PRs and issues from GitHub (needs GITHUB_TOKEN),
              then write summaries if a provider is configured
  summarize   (Re)generate written summaries from collected data
  build       Write the static dashboard to the output directory
  serve       Serve the built dashboard locally and open it in the browser
  report      Print one period's numbers as JSON
  demo        Build, serve and open a dashboard from made-up data (no token needed)

Options:
  -c, --config <path>   Config file (default: ${CONFIG_FILES.join(', ')})
  -o, --out <dir>       Output directory for build/demo (default: config outDir or "site")
  -p, --port <n>        Port for serve/demo (default: 4173)
      --no-summary      collect: skip summaries
      --from <date>     report: start date, YYYY-MM-DD
      --to <date>       report: end date, YYYY-MM-DD
      --range <preset>  report: this-week | last-week | this-month | last-month | this-quarter
      --no-serve        demo, or no command: only build
      --no-open         Don't open the browser
  -h, --help            Show this help
  -v, --version         Show the version

Docs: https://github.com/antick/team-report#readme`;

const log = (message: string): void => {
  process.stderr.write(`${message}\n`);
};

class UsageError extends Error {}

function packageRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..');
}

async function version(): Promise<string> {
  const pkg = JSON.parse(await readFile(join(packageRoot(), 'package.json'), 'utf8')) as { version: string };
  return pkg.version;
}

const paths = (config: ResolvedConfig, cwd: string) => ({
  dataset: resolve(cwd, config.dataDir, 'dataset.json'),
  summaries: resolve(cwd, config.dataDir, 'summaries.json'),
  out: resolve(cwd, config.outDir),
});

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

async function readDataset(path: string): Promise<Dataset> {
  if (!existsSync(path)) throw new UsageError(`No collected data at ${path}. Run "team-report collect" first.`);
  const ds = await readJson<Dataset>(path);
  if (ds.schemaVersion !== DATASET_SCHEMA_VERSION)
    throw new UsageError(`${path} was written by an incompatible version. Run "team-report collect" again.`);
  return ds;
}

function warnIfOutdated(dataset: Dataset, config: ResolvedConfig): void {
  if (dataset.collectedWith !== collectionKey(config))
    log('Warning: the data was collected with other repositories or another time window. Run "team-report collect".');
}

/** Without this, days outside the data would look like days without work. */
function warnIfNotCovered(dataset: Dataset, range: DateRange, timezone: string): void {
  const first = localDate(dataset.window.since, timezone);
  const last = localDate(dataset.generatedAt, timezone);
  if (range.from < first || range.to > last)
    log(
      `Warning: the data covers ${first} to ${last}, but the report covers ${range.from} to ${range.to}. Days outside the data count as zero.`,
    );
}

async function readSummaries(path: string): Promise<SummaryStore> {
  return existsSync(path) ? readJson<SummaryStore>(path) : emptyStore();
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFileAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
}

async function runSummaries(
  config: ResolvedConfig,
  dataset: Dataset,
  summariesPath: string,
  required: boolean,
): Promise<void> {
  if (!config.summary) {
    if (required)
      throw new UsageError(
        'No "summary" provider in the config. See https://github.com/antick/team-report/blob/main/docs/configuration.md#ai-summaries',
      );
    return;
  }
  if (config.hideTitles) {
    log('Skipping summaries: hideTitles is on, and summaries would quote titles.');
    return;
  }
  const apiKey = process.env[config.summary.apiKeyEnv];
  if (!apiKey) {
    const message = `Skipping summaries: set ${config.summary.apiKeyEnv} to enable them.`;
    if (required) throw new UsageError(message);
    log(message);
    return;
  }
  const result = await summarize(dataset, config, await readSummaries(summariesPath), { apiKey, log });
  await writeJson(summariesPath, result.store);
  log(
    `Summaries: ${result.generated} written, ${result.reused} unchanged, ${result.skipped} periods without activity${result.failed ? `, ${result.failed} failed` : ''}.`,
  );
  if (result.fatalError) {
    if (required) throw result.fatalError;
    log('Summaries stopped early. The data and the dashboard are not affected.');
  }
}

function parseRange(values: { from?: string; to?: string; range?: string }, config: ResolvedConfig): DateRange {
  if (values.from || values.to) {
    if (!values.from || !values.to || !isValidDate(values.from) || !isValidDate(values.to))
      throw new UsageError('--from and --to must both be dates like 2026-03-01');
    if (values.from > values.to) throw new UsageError('--from must be on or before --to');
    return { from: values.from, to: values.to };
  }
  const preset = values.range ?? 'last-week';
  if (!isPreset(preset)) throw new UsageError(`Unknown --range "${preset}"`);
  return resolvePreset(preset, Date.now(), config.analysis.timezone, config.analysis.weekStartsOn);
}

async function startServer(dir: string, port: number, open: boolean): Promise<void> {
  if (!existsSync(join(dir, 'index.html')))
    throw new UsageError(`Nothing to serve in ${dir}. Run "team-report build" first.`);
  const server = await serve(dir, port).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE')
      throw new UsageError(`Port ${port} is already in use. Stop the other server, or pass another --port.`);
    throw err;
  });
  const address = server.address();
  const actual = typeof address === 'object' && address ? address.port : port;
  const url = `http://localhost:${actual}/`;
  log(`Serving ${dir} at ${url} (Ctrl+C to stop)`);
  // Only open a browser for a person at a terminal, not in scripts or CI.
  if (open && process.stderr.isTTY && !process.env.CI) openBrowser(url);
}

/** Delete a temporary folder when the process ends, including when the server is stopped. */
function removeOnExit(dir: string): void {
  process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
    process.once(signal, () => process.exit(128 + constants.signals[signal]));
}

const STARTER = {
  title: 'Our team',
  repositories: ['your-org/your-repo'],
  members: { 'github-login': 'Display Name' },
  timezone: 'UTC',
  releaseBranches: [],
  windowMonths: 12,
  hideTitles: false,
};

export async function main(
  argv: string[],
  cwd = process.cwd(),
  print: (text: string) => void = (t) => {
    process.stdout.write(t);
  },
  assetsDir?: string,
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    allowNegative: true,
    options: {
      config: { type: 'string', short: 'c' },
      out: { type: 'string', short: 'o' },
      port: { type: 'string', short: 'p' },
      summary: { type: 'boolean', default: true },
      serve: { type: 'boolean', default: true },
      open: { type: 'boolean', default: true },
      from: { type: 'string' },
      to: { type: 'string' },
      range: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  const command = positionals[0];
  if (values.version) {
    print(`${await version()}\n`);
    return 0;
  }
  if (values.help) {
    print(`${HELP}\n`);
    return 0;
  }
  const port = values.port === undefined ? 4173 : Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new UsageError('--port must be a number between 0 and 65535');

  switch (command) {
    case undefined: {
      const run = (name: string, ...extra: string[]) => main([name, ...argv, ...extra], cwd, print, assetsDir);
      if (!values.config && !findConfig(cwd)) {
        log('No config found here, so this is a demo with made-up data. Run "team-report init" to set up your own.');
        if (values.out) return run('demo');
        const dir = await mkdtemp(join(tmpdir(), 'team-report-demo-'));
        if (values.serve) removeOnExit(dir);
        return run('demo', '--out', dir);
      }
      const config = await loadConfig(cwd, values.config);
      const { dataset } = paths(config, cwd);
      const collected = existsSync(dataset) ? await readDataset(dataset) : null;
      if (collected?.collectedWith === collectionKey(config)) {
        log(`Using data collected ${collected.generatedAt.slice(0, 10)}. Run "team-report collect" to refresh it.`);
      } else {
        if (collected) log('The repositories or time window in the config changed, so the data is fetched again.');
        await run('collect');
      }
      await run('build');
      return values.serve ? run('serve') : 0;
    }
    case 'init': {
      const target = resolve(cwd, values.config ?? 'team-report.config.json');
      if (existsSync(target)) throw new UsageError(`${target} already exists.`);
      await writeJson(target, STARTER);
      log(`Wrote ${target}. Edit the repositories and members, then run "team-report".`);
      log('If a branch only receives releases, such as "production", add it to "releaseBranches".');
      return 0;
    }
    case 'collect': {
      const config = await loadConfig(cwd, values.config);
      const token = process.env[config.github.tokenEnv] ?? process.env.GH_TOKEN;
      if (!token)
        throw new UsageError(`Set ${config.github.tokenEnv} to a GitHub token with read access to the repositories.`);
      const client = createClient({
        token,
        apiUrl: config.github.apiUrl,
        log,
        userAgent: `team-report/${await version()}`,
      });
      const dataset = await collect(config, { client, log });
      const p = paths(config, cwd);
      await writeJson(p.dataset, dataset);
      log(`Wrote ${dataset.pullRequests.length} merged PRs and ${dataset.issues.length} issues to ${p.dataset}.`);
      if (values.summary) await runSummaries(config, dataset, p.summaries, false);
      return 0;
    }
    case 'summarize': {
      const config = await loadConfig(cwd, values.config);
      const p = paths(config, cwd);
      await runSummaries(config, await readDataset(p.dataset), p.summaries, true);
      return 0;
    }
    case 'build': {
      const config = await loadConfig(cwd, values.config);
      const p = paths(config, cwd);
      const out = values.out ? resolve(cwd, values.out) : p.out;
      const dataset = await readDataset(p.dataset);
      warnIfOutdated(dataset, config);
      const site = toSiteData(dataset, await readSummaries(p.summaries), config);
      await writeSite(site, out, assetsDir);
      log(`Built the dashboard in ${out}${config.hideTitles ? ' (titles hidden)' : ''}.`);
      return 0;
    }
    case 'serve': {
      let dir = values.out ? resolve(cwd, values.out) : null;
      if (!dir) {
        try {
          dir = paths(await loadConfig(cwd, values.config), cwd).out;
        } catch (err) {
          if (!(err instanceof ConfigError)) throw err;
          dir = resolve(cwd, 'site');
        }
      }
      await startServer(dir, port, values.open);
      return -1; // keep running
    }
    case 'report': {
      const config = await loadConfig(cwd, values.config);
      const dataset = await readDataset(paths(config, cwd).dataset);
      warnIfOutdated(dataset, config);
      const range = parseRange(values, config);
      warnIfNotCovered(dataset, range, config.analysis.timezone);
      const report = analyze(dataset, range, withCurrentNames(config.analysis, dataset.renamed));
      print(`${JSON.stringify(report, null, 2)}\n`);
      return 0;
    }
    case 'demo': {
      const config = demoConfig();
      const dataset = demoDataset(Date.now(), config);
      const out = resolve(cwd, values.out ?? 'demo-site');
      await writeSite(toSiteData(dataset, demoSummaries(dataset, config), config), out, assetsDir);
      log(`Built the demo dashboard in ${out} from made-up data.`);
      if (!values.serve) return 0;
      await startServer(out, port, values.open);
      return -1;
    }
    default:
      throw new UsageError(`Unknown command "${command}". Run "team-report --help".`);
  }
}

function isEntry(): boolean {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntry()) {
  main(process.argv.slice(2)).then(
    (code) => {
      if (code >= 0) process.exitCode = code;
    },
    (err: unknown) => {
      if (err instanceof UsageError || err instanceof ConfigError) log(`Error: ${err.message}`);
      else if (err instanceof Error && (err.name === 'GitHubError' || err.name === 'ProviderError'))
        log(`Error: ${err.message}`);
      else if (err instanceof Error && 'code' in err && (err as { code?: string }).code?.startsWith('ERR_PARSE_ARGS'))
        log(`Error: ${err.message}\nRun "team-report --help".`);
      else log(err instanceof Error ? (err.stack ?? err.message) : String(err));
      process.exitCode = 1;
    },
  );
}
