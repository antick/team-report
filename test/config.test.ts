import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ConfigError, loadConfig, resolveConfig } from '../src/config.ts';

test('resolveConfig fills defaults', () => {
  const c = resolveConfig({ repositories: ['acme/app'] });
  assert.equal(c.analysis.timezone, 'UTC');
  assert.equal(c.windowMonths, 12);
  assert.equal(c.hideTitles, false);
  assert.equal(c.summary, null);
  assert.equal(c.analysis.weekStartsOn, 1);
  assert.deepEqual(c.analysis.releaseBranches, []);
  assert.ok(c.analysis.prTypes.some((t) => t.type === 'fix'));
});

test('resolveConfig normalises members, bots, prTypes and release branches', () => {
  const c = resolveConfig({
    org: 'acme',
    members: [{ login: 'Ada', name: 'Ada L.' }, { login: 'grace' }],
    bots: ['CI-User'],
    prTypes: ['FIX', { type: 'Feature', prefixes: ['feat', 'UPDATE'] }],
    releaseBranches: 'main',
    weekStartsOn: 'sunday',
  });
  assert.deepEqual(c.analysis.members, { ada: 'Ada L.', grace: 'grace' });
  assert.deepEqual(c.analysis.bots, ['ci-user']);
  assert.deepEqual(c.analysis.prTypes, [
    { type: 'FIX', prefixes: ['fix'] },
    { type: 'Feature', prefixes: ['feature', 'feat', 'update'] },
  ]);
  assert.deepEqual(c.analysis.releaseBranches, ['main']);
  assert.equal(c.analysis.weekStartsOn, 0);
});

test('resolveConfig fills provider defaults for summaries', () => {
  const c = resolveConfig({ repositories: ['a/b'], summary: { provider: 'anthropic' } });
  assert.equal(c.summary?.apiKeyEnv, 'ANTHROPIC_API_KEY');
  assert.equal(c.summary?.weeks, 12);
});

test('resolveConfig rejects invalid input with a clear message', () => {
  const bad: Array<[unknown, RegExp]> = [
    [{}, /repositories/],
    [{ repositories: ['not-a-repo'] }, /owner\/name/],
    [{ repositories: ['a/b'], timezone: 'Mars/Base' }, /time zone/],
    [{ repositories: ['a/b'], windowMonths: 0 }, /windowMonths/],
    [{ repositories: ['a/b'], summary: { provider: 'other' } }, /provider/],
    [{ repositories: ['a/b'], summary: { provider: 'openai' } }, /model/],
    [{ repositories: ['a/b'], members: { ada: 3 } }, /members/],
    [{ repositories: ['a/b'], releaseBranches: '' }, /releaseBranches/],
    [[], /object/],
  ];
  for (const [input, message] of bad) {
    assert.throws(
      () => resolveConfig(input),
      (err: unknown) => err instanceof ConfigError && message.test(err.message),
    );
  }
});

test('misspelled settings and wrong types are rejected', () => {
  const bad: Array<[object, RegExp]> = [
    [{ hideTitle: true }, /Unknown setting "hideTitle"\. Did you mean "hideTitles"\?/],
    [{ windowMonth: 3 }, /Did you mean "windowMonths"/],
    [{ constructor: 1 }, /Unknown setting "constructor"\.$/],
    [{ github: { tokenenv: 'X' } }, /Did you mean "github\.tokenEnv"/],
    [{ summary: { provider: 'anthropic', modle: 'x' } }, /Did you mean "summary\.model"/],
    [{ hideTitles: 'false' }, /"hideTitles" must be true or false/],
    [{ dataDir: 5 }, /"dataDir" must be a string/],
    [{ summary: { provider: 'anthropic', baseUrl: 5 } }, /"summary\.baseUrl" must be a string/],
    [{ prTypes: [{ type: 'fix', prefix: ['bug'] }] }, /Did you mean "prTypes\[0\]\.prefixes"/],
    [{ members: [{ login: 'a', nmae: 'Ada' }] }, /Did you mean "members\[0\]\.name"/],
    [{ github: 'x' }, /"github" must be an object/],
    [{ exclude: ['old-prototype'] }, /"exclude" must look like/],
  ];
  for (const [extra, message] of bad)
    assert.throws(
      () => resolveConfig({ repositories: ['a/b'], ...extra }),
      (err: unknown) => err instanceof ConfigError && message.test(err.message),
      JSON.stringify(extra),
    );
});

test('webUrl follows the API server', () => {
  const web = (apiUrl?: string) => resolveConfig({ repositories: ['a/b'], github: { apiUrl } }).github.webUrl;
  assert.equal(web(), 'https://github.com');
  assert.equal(web('https://github.example.com/api/graphql'), 'https://github.example.com');
  assert.equal(web('https://api.octo.ghe.com/graphql'), 'https://octo.ghe.com');
  assert.throws(() => web('github.example.com'), /apiUrl/);
  assert.throws(() => web('http://github.example.com/api/graphql'), /must use https/);
  assert.equal(web('http://127.0.0.1:4000/graphql'), 'http://127.0.0.1:4000');
});

test('the TypeScript example loads without team-report installed next to it', async () => {
  const { copyFile, mkdtemp } = await import('node:fs/promises');
  const dir = await mkdtemp(join(tmpdir(), 'tr-config-'));
  await copyFile(new URL('../examples/team-report.config.ts', import.meta.url), join(dir, 'team-report.config.ts'));
  assert.equal((await loadConfig(dir)).org, 'your-org');
});

test('the example config is valid', async () => {
  const { readFile } = await import('node:fs/promises');
  const raw = JSON.parse(await readFile(new URL('../examples/team-report.config.json', import.meta.url), 'utf8'));
  const c = resolveConfig(raw);
  assert.equal(c.analysis.timezone, 'Europe/Berlin');
  assert.equal(c.summary?.provider, 'anthropic');
});
