import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { analyze } from '../src/analyze/report.ts';
import { SITE_ASSETS } from '../src/build/index.ts';
import { main } from '../src/cli.ts';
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
  await writeFile(join(dir, '.team-report', 'dataset.json'), JSON.stringify(demoDataset(Date.now(), demoConfig())));
  assert.equal(await run(), 0);
  assert.equal(await title(), 'Mine');
  await assert.rejects(main(['--config', 'missing.json'], dir), /Config file not found/);
});

test('demo data is deterministic and exercises every rule', () => {
  const now = Date.parse('2026-06-15T12:00:00Z');
  const a = demoDataset(now);
  assert.deepEqual(demoDataset(now), a);
  const r = analyze(a, { from: '2026-01-01', to: '2026-06-14' }, demoConfig().analysis);
  assert.ok(r.totals.promotions > 0 && r.totals.botPrs > 0 && r.totals.botIssuesClosed > 0);
  assert.ok(r.people.some((p) => !p.isMember));
});
