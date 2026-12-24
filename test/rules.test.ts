import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_PR_TYPES, isBot, isPromotion, issueType, median, prTickets, prType } from '../src/analyze/rules.ts';
import { issue, pr } from './helpers.ts';

test('isBot recognises GitHub bot accounts, [bot] logins and configured logins', () => {
  assert.equal(isBot({ login: 'dependabot', isBot: true }, { bots: [] }), true);
  assert.equal(isBot({ login: 'renovate[bot]', isBot: false }, { bots: [] }), true);
  assert.equal(isBot({ login: 'ci-runner', isBot: false }, { bots: ['ci-runner'] }), true);
  assert.equal(isBot({ login: 'CI-Runner', isBot: false }, { bots: ['ci-runner'] }), true);
  assert.equal(isBot({ login: 'ada', isBot: false }, { bots: [] }), false);
  assert.equal(isBot(null, { bots: [] }), false);
});

test('isPromotion matches plain and repository-specific release branches', () => {
  const opts = { releaseBranches: ['main', 'acme/api:production'] };
  assert.equal(isPromotion({ repo: 'acme/app', baseRef: 'main' }, opts), true);
  assert.equal(isPromotion({ repo: 'acme/app', baseRef: 'develop' }, opts), false);
  assert.equal(isPromotion({ repo: 'acme/api', baseRef: 'production' }, opts), true);
  assert.equal(isPromotion({ repo: 'acme/app', baseRef: 'production' }, opts), false);
  assert.equal(isPromotion({ repo: 'acme/app', baseRef: 'main' }, { releaseBranches: [] }), false);
});

test('prType reads conventional, bracketed and upper-case prefixes', () => {
  const t = (title: string): string => prType(title, DEFAULT_PR_TYPES);
  assert.equal(t('feat: add login'), 'feat');
  assert.equal(t('feat(auth)!: drop v1 tokens'), 'feat');
  assert.equal(t('FIX: crash on save'), 'fix');
  assert.equal(t('[REFACTOR] split module'), 'refactor');
  assert.equal(t('UPDATE - bump copy'), 'update');
  assert.equal(t('Hotfix: payment rounding'), 'fix');
  assert.equal(t('FIX- crash'), 'fix');
  assert.equal(t('Test-driven retries'), 'untagged');
  assert.equal(t('Build-time flags'), 'untagged');
  assert.equal(t('Add a thing'), 'untagged');
  assert.equal(t('wip: something'), 'untagged');
  assert.equal(t(''), 'untagged');
});

test('prType honours custom prefixes', () => {
  const rules = [{ type: 'Bug', prefixes: ['bug', 'fix'] }];
  assert.equal(prType('fix: x', rules), 'Bug');
  assert.equal(prType('feat: x', rules), 'untagged');
});

test('issueType prefers the closing PR, then labels', () => {
  const i = issue({ labels: ['docs'] });
  assert.equal(issueType(i, 'fix: x', DEFAULT_PR_TYPES), 'fix');
  assert.equal(issueType(i, 'no prefix', DEFAULT_PR_TYPES), 'docs');
  assert.equal(issueType(issue(), null, DEFAULT_PR_TYPES), 'untagged');
});

test('prTickets combines closing issues and title references once', () => {
  const p = pr({
    repo: 'acme/app',
    number: 50,
    title: 'fix: #12 and acme/api#7 (again #12)',
    closingIssues: [
      { repo: 'acme/app', number: 12, url: '', title: '' },
      { repo: 'acme/app', number: 13, url: '', title: '' },
    ],
  });
  assert.deepEqual([...prTickets(p, new Set())].sort(), ['acme/api#7', 'acme/app#12', 'acme/app#13']);
});

test('prTickets ignores references to known PRs (stacked PRs), its own number and non-references', () => {
  const p = pr({
    repo: 'acme/app',
    number: 51,
    title: 'feat: part 2, stacked on #50 (#51) for #14, see abc#9 and &#38;',
  });
  assert.deepEqual([...prTickets(p, new Set(['acme/app#50']))], ['acme/app#14']);
});

test('median handles empty, odd and even inputs', () => {
  assert.equal(median([]), null);
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 2.5);
});
