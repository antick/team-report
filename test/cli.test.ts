import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { analyze } from '../src/analyze/report.ts';
import { SITE_ASSETS } from '../src/build/index.ts';
import { main } from '../src/cli.ts';
import { collectionKey } from '../src/collect/index.ts';
import { loadConfig, resolveConfig } from '../src/config.ts';
import { demoConfig, demoDataset } from '../src/demo.ts';
import { openCommand } from '../src/open.ts';

async function capture(fn: (print: (t: string) => void) => Promise<unknown>): Promise<string> {
  let out = '';
  await fn((t) => {
    out += t;
  });
  return out;
}

test('help and version', async () => {
  assert.match(await capture((p) => main(['--help'], process.cwd(), p)), /Usage: team-report \[command\]/);
  assert.match(await capture((p) => main(['--version'], process.cwd(), p)), /^\d+\.\d+\.\d+/);
});

test('unknown commands and bad flags fail clearly', async () => {
  await assert.rejects(main(['nope']), /Unknown command "nope"/);
  await assert.rejects(main(['serve', '--port', 'abc']), /--port/);
});

test('the browser command matches the platform', () => {
  const url = 'http://localhost:4173/';
  assert.deepEqual(openCommand(url, 'linux'), ['xdg-open', [url]]);
  assert.deepEqual(openCommand(url, 'darwin'), ['open', [url]]);
  assert.deepEqual(openCommand(url, 'win32'), ['cmd', ['/c', 'start', '', url]]);
});

test('serve explains a port that is already in use', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tr-cli-'));
  await writeFile(join(dir, 'index.html'), '');
  const other = createServer();
  await new Promise<void>((done) => other.listen(0, '127.0.0.1', done));
  try {
    const { port } = other.address() as AddressInfo;
    await assert.rejects(main(['serve', '--no-open', '--out', dir, '--port', String(port)]), /already in use/);
  } finally {
    other.close();
  }
});

test('init writes a starter config once', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tr-cli-'));
  assert.equal(await main(['init'], dir), 0);
  const cfg = JSON.parse(await readFile(join(dir, 'team-report.config.json'), 'utf8'));
  assert.deepEqual(cfg.repositories, ['your-org/your-repo']);
  assert.deepEqual(resolveConfig(cfg).analysis.releaseBranches, [], 'work merged into main counts by default');
  await assert.rejects(main(['init'], dir), /already exists/);
});

test('collect requires a token and commands require a config', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tr-cli-'));
  await assert.rejects(main(['build'], dir), /No config found/);
  await writeFile(
    join(dir, 'team-report.config.json'),
    JSON.stringify({ repositories: ['a/b'], github: { tokenEnv: 'TR_TEST_UNSET_TOKEN' } }),
  );
  const saved = process.env.GH_TOKEN;
  delete process.env.GH_TOKEN;
  try {
    await assert.rejects(main(['collect'], dir), /Set TR_TEST_UNSET_TOKEN/);
  } finally {
    if (saved !== undefined) process.env.GH_TOKEN = saved;
  }
  await assert.rejects(main(['report'], dir), /Run "team-report collect" first/);
});

test('report prints the analyzer output for a custom range', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tr-cli-'));
  const config = demoConfig();
  const now = Date.parse('2026-06-15T12:00:00Z');
  const dataset = demoDataset(now, config);
  await writeFile(
    join(dir, 'team-report.config.json'),
    JSON.stringify({
      repositories: config.repositories,
      timezone: config.analysis.timezone,
      members: config.analysis.members,
      releaseBranches: ['main'],
      bots: config.analysis.bots,
    }),
  );
  await mkdir(join(dir, '.team-report'));
  await writeFile(join(dir, '.team-report', 'dataset.json'), JSON.stringify(dataset));
  const out = JSON.parse(await capture((p) => main(['report', '--from', '2026-05-01', '--to', '2026-05-31'], dir, p)));
  const expected = analyze(dataset, { from: '2026-05-01', to: '2026-05-31' }, config.analysis);
  assert.deepEqual(out.totals, expected.totals);
  assert.ok(out.totals.mergedPrs > 0);
  await assert.rejects(main(['report', '--from', '2026-05-31', '--to', '2026-05-01'], dir), /on or before/);
});

test('no command shows the demo without a config, and your report with one', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tr-cli-'));
  const out = join(dir, 'out');
  // The bundled app.js only exists after a build, so use stand-in assets.
  const assets = await mkdtemp(join(tmpdir(), 'tr-assets-'));
  for (const f of SITE_ASSETS) await writeFile(join(assets, f), f);
  const run = () => main(['--no-serve', '--out', out], dir, undefined, assets);
  const title = async () => JSON.parse(await readFile(join(out, 'data.json'), 'utf8')).title;
  assert.equal(await run(), 0);
  assert.equal(await title(), 'Demo team report');

  await writeFile(
    join(dir, 'team-report.config.json'),
    JSON.stringify({ title: 'Mine', repositories: ['a/b'], github: { tokenEnv: 'TR_TEST_UNSET_TOKEN' } }),
  );
  const saved = process.env.GH_TOKEN;
  delete process.env.GH_TOKEN;
  try {
    await assert.rejects(run(), /Set TR_TEST_UNSET_TOKEN/);
  } finally {
    if (saved !== undefined) process.env.GH_TOKEN = saved;
  }

  await mkdir(join(dir, '.team-report'));
  await writeFile(
    join(dir, '.team-report', 'dataset.json'),
    JSON.stringify({ ...demoDataset(Date.now(), demoConfig()), collectedWith: collectionKey(await loadConfig(dir)) }),
  );
  assert.equal(await run(), 0);
  assert.equal(await title(), 'Mine');
  await assert.rejects(main(['--config', 'missing.json'], dir), /Config file not found/);
});

/** A GitHub API with one merged PR per repository, and an AI provider that rejects the key. */
async function fakeServer(): Promise<{ url: string; close: () => void }> {
  const at = new Date(Date.now() - 60_000).toISOString();
  const pageInfo = { hasNextPage: false, endCursor: null };
  const pull = {
    number: 1,
    title: 'feat: x',
    url: 'u',
    createdAt: at,
    mergedAt: at,
    updatedAt: at,
    baseRefName: 'dev',
    headRefName: 'x',
    additions: 1,
    deletions: 0,
    changedFiles: 1,
    author: { login: 'ada', __typename: 'User' },
    commits: { totalCount: 1 },
    reviewThreads: { totalCount: 0 },
    closingIssuesReferences: { nodes: [] },
    reviews: { pageInfo, nodes: [] },
  };
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    if (req.url !== '/graphql') return void res.writeHead(401).end('invalid key');
    if (body.includes('CurrentNames')) {
      const names = [...body.matchAll(/(r\d+): repository\(owner: \\"(.+?)\\", name: \\"(.+?)\\"/g)];
      const data = Object.fromEntries(names.map(([, r, owner, name]) => [r, { nameWithOwner: `${owner}/${name}` }]));
      return void res.end(JSON.stringify({ data }));
    }
    const prs = body.includes('pullRequests(');
    const repository = { [prs ? 'pullRequests' : 'issues']: { pageInfo, nodes: prs ? [pull] : [] } };
    res.end(JSON.stringify({ data: { repository } }));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
}

test('a rejected AI key still builds the report, and a changed config collects again', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tr-cli-'));
  const assets = await mkdtemp(join(tmpdir(), 'tr-assets-'));
  for (const f of SITE_ASSETS) await writeFile(join(assets, f), f);
  const server = await fakeServer();
  const configure = (repositories: string[]) =>
    writeFile(
      join(dir, 'team-report.config.json'),
      JSON.stringify({
        repositories,
        github: { apiUrl: `${server.url}/graphql`, tokenEnv: 'TR_TEST_TOKEN' },
        summary: { provider: 'anthropic', baseUrl: server.url, apiKeyEnv: 'TR_TEST_AI_KEY' },
      }),
    );
  const run = (...argv: string[]) => main(argv, dir, undefined, assets);
  const repositories = async () => JSON.parse(await readFile(join(dir, 'site', 'data.json'), 'utf8')).repositories;
  process.env.TR_TEST_TOKEN = 't';
  process.env.TR_TEST_AI_KEY = 'bad';
  try {
    await configure(['acme/app']);
    assert.equal(await run('--no-serve'), 0);
    assert.deepEqual(await repositories(), ['acme/app']);
    await assert.rejects(run('summarize'), /401/, 'the explicit command still fails');

    await configure(['acme/app', 'acme/api']);
    const warnings: string[] = [];
    const stderr = mock.method(process.stderr, 'write', (text: string) => warnings.push(text) > 0);
    await main(['report'], dir, () => {}).finally(() => stderr.mock.restore());
    assert.match(warnings.join(''), /collected with other repositories/);

    assert.equal(await run('--no-serve'), 0);
    assert.deepEqual(await repositories(), ['acme/app', 'acme/api']);
  } finally {
    delete process.env.TR_TEST_TOKEN;
    delete process.env.TR_TEST_AI_KEY;
    server.close();
  }
});

test('report warns only when the range goes outside the data', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tr-cli-'));
  await writeFile(join(dir, 'team-report.config.json'), JSON.stringify({ repositories: ['a/b'] }));
  await mkdir(join(dir, '.team-report'));
  const dataset = {
    ...demoDataset(Date.parse('2026-06-15T12:00:00Z')),
    collectedWith: collectionKey(await loadConfig(dir)),
  };
  await writeFile(join(dir, '.team-report', 'dataset.json'), JSON.stringify(dataset));
  const warningFor = async (from: string, to: string) => {
    let text = '';
    const stderr = mock.method(process.stderr, 'write', (t: string) => {
      text += t;
      return true;
    });
    await main(['report', '--from', from, '--to', to], dir, () => {}).finally(() => stderr.mock.restore());
    return text;
  };
  assert.equal(await warningFor('2026-06-01', '2026-06-15'), '');
  assert.match(await warningFor('2026-06-15', '2026-06-21'), /covers 2025-06-14 to 2026-06-15/);
  assert.match(await warningFor('2025-01-01', '2025-12-31'), /Days outside the data count as zero/);
});

test('demo data is deterministic and exercises every rule', () => {
  const now = Date.parse('2026-06-15T12:00:00Z');
  const a = demoDataset(now);
  assert.deepEqual(demoDataset(now), a);
  const r = analyze(a, { from: '2026-01-01', to: '2026-06-14' }, demoConfig().analysis);
  assert.ok(r.totals.promotions > 0 && r.totals.botPrs > 0 && r.totals.botIssuesClosed > 0);
  assert.ok(r.people.some((p) => !p.isMember));
});
