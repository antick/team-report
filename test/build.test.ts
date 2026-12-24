import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { analyze } from '../src/analyze/report.ts';
import { DEFAULT_PR_TYPES, issueType, prType } from '../src/analyze/rules.ts';
import { redactPrTitle, toSiteData, writeSite } from '../src/build/index.ts';
import { resolveConfig } from '../src/config.ts';
import type { Dataset } from '../src/types.ts';
import { issue, pr } from './helpers.ts';

const dataset: Dataset = {
  schemaVersion: 1,
  generatedAt: '2026-03-31T12:00:00Z',
  window: { since: '2025-03-31T00:00:00Z', until: '2026-03-31T12:00:00Z' },
  repositories: ['acme/app'],
  pullRequests: [
    pr({
      title: 'fix(billing): refund Acme Corp invoice #12',
      baseRef: 'feature/secret-merger',
      headRef: 'secret-merger-part-2',
      closingIssues: [{ repo: 'acme/app', number: 13, url: 'u', title: 'Secret customer' }],
    }),
  ],
  issues: [issue({ title: 'Secret customer escalation', labels: ['customer: secret', 'Fix'] })],
};
const summaries = {
  schemaVersion: 1 as const,
  summaries: [
    {
      kind: 'week' as const,
      range: { from: '2026-03-02', to: '2026-03-08' },
      text: 'Refunded Acme',
      inputHash: 'h',
      model: 'm',
      generatedAt: '',
    },
  ],
};

test('redactPrTitle keeps only the type prefix and ticket references', () => {
  assert.equal(redactPrTitle('fix(billing): refund Acme Corp invoice #12', DEFAULT_PR_TYPES), '[fix] #12');
  assert.equal(redactPrTitle('Secret project acme/api#4', DEFAULT_PR_TYPES), 'acme/api#4');
  assert.equal(redactPrTitle('Secret project', DEFAULT_PR_TYPES), '');
});

test('redacted titles keep custom types with digits or spaces', () => {
  const rules = [
    { type: 'p0', prefixes: ['p0'] },
    { type: 'New Feature', prefixes: ['new feature', 'feature'] },
  ];
  for (const title of ['[p0] outage', 'feature: search', '[New Feature] export'])
    assert.equal(prType(redactPrTitle(title, rules), rules), prType(title, rules), title);
});

test('hideTitles removes titles and summaries but keeps every count the same', () => {
  const visible = toSiteData(dataset, summaries, resolveConfig({ repositories: ['acme/app'] }));
  const hidden = toSiteData(dataset, summaries, resolveConfig({ repositories: ['acme/app'], hideTitles: true }));
  const json = JSON.stringify(hidden);
  assert.equal(json.includes('Acme'), false);
  assert.equal(/secret/i.test(json), false, 'no titles, branch names or labels');
  assert.equal(issueType(hidden.issues[0] ?? issue(), null, DEFAULT_PR_TYPES), 'fix', 'labels that set the type stay');
  assert.equal(hidden.summaries.length, 0);
  assert.equal(visible.summaries.length, 1);
  const range = { from: '2026-03-01', to: '2026-03-31' };
  const a = analyze(visible, range, visible.options);
  const b = analyze(hidden, range, hidden.options);
  assert.deepEqual(b.totals, a.totals);
  assert.deepEqual(
    b.people.map((p) => [p.login, p.tickets, p.typeMix]),
    a.people.map((p) => [p.login, p.tickets, p.typeMix]),
  );
});

test('hideTitles keeps release branches, so promotions are still recognised', () => {
  const config = resolveConfig({ repositories: ['acme/app'], releaseBranches: ['main'], hideTitles: true });
  const hidden = toSiteData({ ...dataset, pullRequests: [pr({ baseRef: 'main' }), pr()] }, null, config);
  const { totals } = analyze(hidden, { from: '2026-03-01', to: '2026-03-31' }, hidden.options);
  assert.deepEqual([totals.promotions, totals.mergedPrs], [1, 1]);
});

test('writeSite copies assets and writes data.json', async () => {
  const assets = await mkdtemp(join(tmpdir(), 'tr-assets-'));
  for (const f of ['index.html', 'app.js', 'styles.css']) await writeFile(join(assets, f), f);
  const out = join(await mkdtemp(join(tmpdir(), 'tr-out-')), 'site');
  await writeSite(toSiteData(dataset, null, resolveConfig({ repositories: ['acme/app'] })), out, assets);
  assert.deepEqual((await readdir(out)).sort(), ['.nojekyll', 'app.js', 'data.json', 'index.html', 'styles.css']);
  assert.equal(JSON.parse(await readFile(join(out, 'data.json'), 'utf8')).title, 'Team report');
});

test('the security policy allows the inline script and no other inline code', async () => {
  const html = await readFile(new URL('../src/site/index.html', import.meta.url), 'utf8');
  const policy = /Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? '';
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? '');
  assert.equal(inline.length, 1);
  const hash = createHash('sha256')
    .update(inline[0] ?? '')
    .digest('base64');
  assert.ok(policy.includes(`script-src 'self' 'sha256-${hash}';`), `update the hash to sha256-${hash}`);
  assert.equal(policy.includes('unsafe'), false);
});

test('writeSite explains missing assets', async () => {
  const empty = await mkdtemp(join(tmpdir(), 'tr-empty-'));
  await assert.rejects(
    writeSite(toSiteData(dataset, null, resolveConfig({ repositories: ['a/b'] })), join(empty, 'out'), empty),
    /npm run build/,
  );
});
