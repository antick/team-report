import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyze } from '../src/analyze/report.ts';
import { resolveConfig } from '../src/config.ts';
import type { CompletionRequest } from '../src/summarize/index.ts';
import { buildPrompt, complete, emptyStore, ProviderError, summarize, summaryPeriods } from '../src/summarize/index.ts';
import type { Dataset } from '../src/types.ts';
import { options, pr, user } from './helpers.ts';

const config = resolveConfig({
  repositories: ['acme/app'],
  members: { ada: 'Ada Lovelace' },
  timezone: 'UTC',
  summary: { provider: 'anthropic', weeks: 2, months: 1 },
});

const DARK_MODE = pr({ number: 1, mergedAt: '2026-03-10T10:00:00Z', title: 'feat: dark mode' });

function dataset(prs = [DARK_MODE]): Dataset {
  return {
    schemaVersion: 1,
    generatedAt: '2026-03-12T00:00:00Z',
    window: { since: '2026-01-01T00:00:00Z', until: '2026-03-12T00:00:00Z' },
    repositories: ['acme/app'],
    pullRequests: prs,
    issues: [],
  };
}

test('summaryPeriods lists the latest weeks and months, clipped to the data', () => {
  const periods = summaryPeriods(dataset(), config);
  assert.deepEqual(periods, [
    { kind: 'week', range: { from: '2026-03-02', to: '2026-03-08' } },
    { kind: 'week', range: { from: '2026-03-09', to: '2026-03-12' } },
    { kind: 'month', range: { from: '2026-03-01', to: '2026-03-12' } },
  ]);
});

test('buildPrompt groups items by type and returns null for empty periods', () => {
  const r = analyze(dataset(), { from: '2026-03-09', to: '2026-03-15' }, options());
  const prompt = buildPrompt(r, 'week');
  assert.ok(prompt?.includes('feat:\n- feat: dark mode (acme/app#'));
  assert.ok(prompt?.includes('by Ada Lovelace'));
  const empty = analyze(dataset(), { from: '2026-02-01', to: '2026-02-07' }, options());
  assert.equal(buildPrompt(empty, 'week'), null);
});

test('summarize generates, then reuses cached summaries until the input changes', async () => {
  const calls: CompletionRequest[] = [];
  const completeFn = async (req: CompletionRequest): Promise<string> => {
    calls.push(req);
    return ` Summary ${calls.length} `;
  };
  const first = await summarize(dataset(), config, emptyStore(), { apiKey: 'k', completeFn });
  assert.deepEqual([first.generated, first.reused, first.skipped], [2, 0, 1]);
  assert.deepEqual(first.store.summaries.map((s) => s.text).sort(), ['Summary 1', 'Summary 2']);
  assert.equal(calls[0]?.apiKey, 'k');

  const second = await summarize(dataset(), config, first.store, { apiKey: 'k', completeFn });
  assert.deepEqual([second.generated, second.reused], [0, 2]);

  const nextDay = await summarize({ ...dataset(), generatedAt: '2026-03-13T00:00:00Z' }, config, first.store, {
    apiKey: 'k',
    completeFn,
  });
  assert.deepEqual([nextDay.generated, nextDay.reused], [0, 2], 'a new day without new work is not sent again');
  assert.ok(nextDay.store.summaries.every((s) => s.range.to === '2026-03-13'));

  const changed = dataset([...dataset().pullRequests, pr({ mergedAt: '2026-03-11T10:00:00Z', author: user('grace') })]);
  const third = await summarize(changed, config, second.store, { apiKey: 'k', completeFn });
  assert.deepEqual([third.generated, third.reused], [2, 0], 'the week and the month both changed');
});

test('summarize keeps the previous text when a call fails and stops on fatal errors', async () => {
  const ok = await summarize(dataset(), config, emptyStore(), { apiKey: 'k', completeFn: async () => 'Old' });
  const changed = dataset([...dataset().pullRequests, pr({ mergedAt: '2026-03-11T10:00:00Z' })]);
  const failed = await summarize(changed, config, ok.store, {
    apiKey: 'k',
    completeFn: async () => {
      throw new ProviderError('busy');
    },
  });
  assert.equal(failed.failed, 2);
  assert.equal(failed.store.summaries.filter((s) => s.text === 'Old').length, 2);
  let calls = 0;
  const fatal = await summarize(changed, config, ok.store, {
    apiKey: 'k',
    completeFn: async () => {
      calls += 1;
      if (calls === 1) return 'New';
      throw new ProviderError('bad key', true);
    },
  });
  assert.match(fatal.fatalError?.message ?? '', /bad key/);
  assert.deepEqual(fatal.store.summaries.map((s) => s.text).sort(), ['New', 'Old'], 'finished work is kept');
});

test('summarize does nothing without a summary provider', async () => {
  const none = resolveConfig({ repositories: ['acme/app'] });
  const r = await summarize(dataset(), none, emptyStore(), {
    apiKey: '',
    completeFn: async () => {
      throw new Error('should not run');
    },
  });
  assert.equal(r.generated, 0);
});

function capture(
  body: unknown,
  status = 200,
): {
  fetch: typeof fetch;
  seen: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }>;
} {
  const seen: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
  const responses = Array.isArray(body) ? [...body] : [body];
  const fn = (async (url: string, init: RequestInit) => {
    seen.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(init.body as string) as Record<string, unknown>,
    });
    const next = responses.length > 1 ? responses.shift() : responses[0];
    return next instanceof Response ? next : new Response(JSON.stringify(next), { status });
  }) as unknown as typeof fetch;
  return { fetch: fn, seen };
}

const base = { apiKey: 'secret', system: 'sys', prompt: 'items', sleep: async () => {} };

test('anthropic provider sends a Messages request and reads text blocks', async () => {
  const { fetch, seen } = capture({
    stop_reason: 'end_turn',
    content: [
      { type: 'thinking', thinking: '' },
      { type: 'text', text: 'Shipped dark mode.' },
    ],
  });
  const text = await complete({
    ...base,
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    baseUrl: 'https://api.anthropic.com',
    fetch,
  });
  assert.equal(text, 'Shipped dark mode.');
  assert.equal(seen[0]?.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(seen[0]?.headers['x-api-key'], 'secret');
  assert.equal(seen[0]?.headers['anthropic-version'], '2026-10-21');
  assert.equal(seen[0]?.body.fallbacks, 'default');
  assert.equal('temperature' in (seen[0]?.body ?? {}), false);
});

test('anthropic provider reports refusals and retries rate limits', async () => {
  const refused = capture({ stop_reason: 'refusal', content: [] });
  await assert.rejects(
    complete({ ...base, provider: 'anthropic', model: 'claude-haiku-5-5', baseUrl: 'x', fetch: refused.fetch }),
    /declined/,
  );
  assert.equal(refused.seen[0]?.body.fallbacks, undefined);

  const busy = capture([new Response('slow down', { status: 429 }), { content: [{ type: 'text', text: 'ok' }] }]);
  assert.equal(await complete({ ...base, provider: 'anthropic', model: 'm', baseUrl: 'x', fetch: busy.fetch }), 'ok');
  assert.equal(busy.seen.length, 2);
});

test('openai-compatible provider uses chat completions and flags bad keys as fatal', async () => {
  const { fetch, seen } = capture({ choices: [{ message: { content: ' Done. ' } }] });
  assert.equal(
    await complete({ ...base, provider: 'openai', model: 'local', baseUrl: 'http://localhost:11434/v1', fetch }),
    'Done.',
  );
  assert.equal(seen[0]?.url, 'http://localhost:11434/v1/chat/completions');
  assert.equal(seen[0]?.headers.authorization, 'Bearer secret');
  const denied = capture(new Response('nope', { status: 401 }));
  await assert.rejects(
    complete({ ...base, provider: 'openai', model: 'm', baseUrl: 'x', fetch: denied.fetch }),
    (e: unknown) => e instanceof ProviderError && e.fatal,
  );
});
