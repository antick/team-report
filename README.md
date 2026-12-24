# team-report

Turn a GitHub team's pull requests and issues into a permanent, shareable dashboard: who shipped what, which tickets closed, and how the work moved, for any week, sprint, month or custom date range.

[![CI](https://github.com/antick/team-report/actions/workflows/ci.yml/badge.svg)](https://github.com/antick/team-report/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![The team-report dashboard showing headline totals, a written summary, merged PRs per person and merges by week](docs/screenshot.png)

_The demo dashboard, built from made-up data with `npx team-report demo`._

- **One static page.** No server and no database. A scheduled GitHub Action refreshes `data.json` and publishes the page to GitHub Pages.
- **Any period.** Pick this week, last week, this month, last month or this quarter, or choose your own dates. Every chart, card and table recalculates in the browser, and the URL keeps the selected range, so you can share the exact view.
- **Fair counting.** Bots, release promotions and self-reviews are excluded and shown separately. Tickets are counted once per person and once for the team.
- **Written summaries (optional).** At refresh time, an LLM you configure with your own API key writes a short note for each week and month. The dashboard works fully without it.
- **Readable by everyone.** Light and dark mode, phone layouts, charts you can move through with the arrow keys, tooltips, legends, textures and table views.
- **Private by choice.** One setting removes titles from the published data, so only counts are shown.

## Contents

- [Generate your report](#generate-your-report)
- [Try the demo](#try-the-demo)
- [Commands](#commands)
- [Configuration](#configuration)
- [Deploy to GitHub Pages](#deploy-to-github-pages)
- [Written summaries](#written-summaries)
- [How each metric is calculated](#how-each-metric-is-calculated)
- [Limits of the numbers](#limits-of-the-numbers)
- [Privacy and security](#privacy-and-security)
- [How it works](#how-it-works)
- [Contributing](#contributing)

## Generate your report

You need Node.js 26 (the current LTS) or newer.

### 1. Create a GitHub token

Create a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new). Give it **read-only** access to these permissions on the repositories you report on:

- Contents
- Issues
- Pull requests
- Metadata

A classic token with the `repo` scope (or `public_repo` for public repositories) also works. team-report reads the token from `GITHUB_TOKEN`, then `GH_TOKEN`. It never writes the token to disk. Never commit tokens.

```sh
export GITHUB_TOKEN=github_pat_...
```

### 2. Write the config

```sh
mkdir my-team-report && cd my-team-report
npx team-report init
```

Edit `team-report.config.json`. Set at least:

- `repositories` (or `org`): what to report on.
- `members`: GitHub login → display name for each person on the team.
- `timezone`: your team's time zone, such as `"Europe/Berlin"`.
- `releaseBranches`: base branches that only receive promotions, such as `["production"]`. Leave it empty if your team merges its work straight into `main`.

All keys are listed in [Configuration](#configuration).

### 3. Open your report

```sh
npx team-report
```

The first run fetches the last 12 months (`windowMonths`), builds the dashboard and opens it in your browser at <http://localhost:4173>. Press Ctrl+C to stop the server. Later runs reuse the fetched data, so they open right away. If you change the repositories or `windowMonths` in the config, the data is fetched again.

Pick a period at the top of the page. The URL keeps the range.

To fetch new data, run `collect` first:

```sh
npx team-report collect && npx team-report
```

Add `.team-report/` (the data) and `site/` (the dashboard) to your `.gitignore`.

To see one period's numbers in the terminal instead:

```sh
npx team-report report --range last-week
npx team-report report --from 2026-03-01 --to 2026-03-31
```

### 4. Optional: add written summaries

Add `"summary": { "provider": "anthropic" }` to the config, then set your key and run:

```sh
export ANTHROPIC_API_KEY=sk-ant-...
npx team-report summarize && npx team-report
```

`collect` also updates summaries when the key is set. See [Written summaries](#written-summaries) for other providers.

### 5. Optional: publish it and refresh it daily

Follow [Deploy to GitHub Pages](#deploy-to-github-pages). A scheduled workflow then fetches new data, rebuilds the dashboard and publishes it every day. Check [who can see it](#deploy-to-github-pages) first.

### Run from source

Use this when the version you want isn't on npm yet. Replace `npx team-report` with `team-report` in the steps above.

```sh
git clone https://github.com/antick/team-report.git
cd team-report
npm ci
npm run build
npm link          # puts the team-report command on your PATH
```

## Try the demo

```sh
npx team-report demo
```

This builds a dashboard from made-up data in `demo-site/` and opens it in your browser at <http://localhost:4173>. Press Ctrl+C to stop. You don't need a token. The data is anchored to today's date, so every preset period has activity in it.

## Commands

| Command                 | What it does                                                                                                                                                                                                                |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `team-report`           | Builds your report, serves it and opens it in your browser. Fetches the data first if there is none yet. Without a config file, it shows the demo. Options: `--port`, `--out`, `--no-open`, `--no-serve`.                   |
| `team-report init`      | Writes a starter `team-report.config.json`.                                                                                                                                                                                 |
| `team-report collect`   | Fetches merged PRs and issues for the rolling window into `.team-report/dataset.json`. If a summary provider is configured and its API key is set, it also updates the written summaries. Pass `--no-summary` to skip them. |
| `team-report summarize` | Regenerates written summaries from the collected data.                                                                                                                                                                      |
| `team-report build`     | Writes the static dashboard (`index.html`, `app.js`, `styles.css`, `data.json`) to `outDir`, or to the folder given with `--out`.                                                                                           |
| `team-report serve`     | Serves the built site locally and opens it in your browser. Options: `--port`, `--out`, `--no-open`.                                                                                                                        |
| `team-report report`    | Prints one period's numbers as JSON. Pass `--range last-month`, or `--from 2026-03-01 --to 2026-03-31`.                                                                                                                     |
| `team-report demo`      | Builds the demo dashboard, serves it and opens it in your browser. Options: `--port`, `--out`, `--no-open`, or `--no-serve` to only build it.                                                                               |

Every command accepts `--config <path>`. Commands exit with code 1 and a one-line message when something is wrong, for example a missing token, an invalid config or a repository the token can't see.

## Configuration

team-report looks for `team-report.config.json`, `.mjs`, `.js` or `.ts` in the current folder. See [`examples/team-report.config.ts`](examples/team-report.config.ts) for a `.ts` config. If you install team-report in the same project, wrap the config in `defineConfig` for type checking.

```json
{
  "title": "Platform team",
  "repositories": ["your-org/web", "your-org/api"],
  "members": {
    "octocat": "Mona Lisa Octocat",
    "hubot": "Hubot Smith"
  },
  "timezone": "Europe/Berlin",
  "releaseBranches": ["production"],
  "windowMonths": 12,
  "hideTitles": false,
  "summary": { "provider": "anthropic" }
}
```

Unknown or misspelled settings stop with an error, so a typo can't silently turn off a setting such as `hideTitles`.

A complete example is in [`examples/team-report.config.json`](examples/team-report.config.json).

| Key               | Default                                                                 | Description                                                                                                                                                                               |
| ----------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`           | `"Team report"`                                                         | Page heading and browser title.                                                                                                                                                           |
| `repositories`    | `[]`                                                                    | Repositories as `"owner/name"`. You need this list, `org`, or both.                                                                                                                       |
| `org`             | –                                                                       | A GitHub organization or user. All repositories it owns are included.                                                                                                                     |
| `exclude`         | `[]`                                                                    | Repositories to skip, as `"owner/name"`.                                                                                                                                                  |
| `includeArchived` | `false`                                                                 | Include archived repositories when using `org`.                                                                                                                                           |
| `includeForks`    | `false`                                                                 | Include forks when using `org`.                                                                                                                                                           |
| `members`         | `{}`                                                                    | Display names keyed by GitHub login, or a list of `{ "login", "name" }`. Members always get a row, even with no activity. Unknown authors still appear, under their login.                |
| `bots`            | `[]`                                                                    | Extra logins to treat as bots, such as a shared CI account. Accounts GitHub marks as bots, and logins ending in `[bot]`, are detected automatically.                                      |
| `timezone`        | `"UTC"`                                                                 | IANA time zone, such as `"America/New_York"`. Used for every period boundary, day count and label.                                                                                        |
| `weekStartsOn`    | `"monday"`                                                              | `"monday"`, `"sunday"`, `"saturday"` or `0`–`6`. Used by "This week", "Last week" and the weekly summaries.                                                                               |
| `releaseBranches` | `[]`                                                                    | Base branches that mark a PR as a promotion, such as `"production"`. Use `"owner/name:branch"` to limit an entry to one repository. Leave this empty if work merges straight into `main`. |
| `prTypes`         | feat, fix, update, refactor, perf, chore, docs, test, ci, style, revert | PR types, read from title prefixes. Each entry is a string, such as `"fix"`, or `{ "type": "fix", "prefixes": ["bugfix", "hotfix"] }`. Matching ignores case.                             |
| `windowMonths`    | `12`                                                                    | How many months back `collect` fetches.                                                                                                                                                   |
| `hideTitles`      | `false`                                                                 | Publish counts only. See [Privacy and security](#privacy-and-security).                                                                                                                   |
| `dataDir`         | `".team-report"`                                                        | Where collected data and summaries are stored.                                                                                                                                            |
| `outDir`          | `"site"`                                                                | Where `build` writes the dashboard.                                                                                                                                                       |
| `github.tokenEnv` | `"GITHUB_TOKEN"`                                                        | Environment variable that holds the GitHub token.                                                                                                                                         |
| `github.apiUrl`   | `"https://api.github.com/graphql"`                                      | GraphQL endpoint. Change it for GitHub Enterprise Server, for example `https://github.example.com/api/graphql`.                                                                           |
| `summary`         | –                                                                       | Optional. See [Written summaries](#written-summaries).                                                                                                                                    |

## Deploy to GitHub Pages

The dashboard is a static folder, so any static host works. GitHub Pages with a scheduled workflow is the simplest way to keep it current:

1. Create a repository for the report, or use an existing one, and add your `team-report.config.json`.
2. Copy [`examples/github-pages.yml`](examples/github-pages.yml) to `.github/workflows/team-report.yml`.
3. Under **Settings → Pages**, set **Source** to **GitHub Actions**.
4. Under **Settings → Secrets and variables → Actions**, add `TEAM_REPORT_TOKEN`, a read-only token as described in [step 1](#1-create-a-github-token). The built-in `GITHUB_TOKEN` only works when the report covers the same repository.
5. Optional: add `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` for written summaries.
6. Run the workflow from the **Actions** tab, or wait for the daily schedule.

The workflow collects the data, builds the site and deploys it. It caches `.team-report/summaries.json` between runs, so written summaries for unchanged periods are reused rather than generated again. All actions are pinned to commit SHAs.

> **Who can see it?**
>
> - On GitHub Free, Pages needs a public repository.
> - On GitHub Pro or Team, a private repository can use Pages, but anyone with the URL can open the site.
> - Only GitHub Enterprise Cloud can limit a Pages site to organization members.
>
> If titles shouldn't be public, set `"hideTitles": true`. You can also host the `site/` folder somewhere access-controlled, or only view it locally with `team-report serve`.

## Written summaries

When `summary` is set and its API key is available, `collect` (or `summarize`) asks an LLM for a short narrative of what shipped in each recent week and month. It sends the period's merged PRs and closed issues, grouped by type, with each author's display name. The result is stored in `.team-report/summaries.json` and published in `data.json`.

```json
"summary": {
  "provider": "anthropic",
  "model": "claude-opus-5-5",
  "weeks": 12,
  "months": 12,
  "instructions": "Mention customer-facing changes first."
}
```

| Key                | Default                                 | Description                                                                                     |
| ------------------ | --------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `provider`         | –                                       | `"anthropic"` (Claude Messages API) or `"openai"` (any OpenAI-compatible Chat Completions API). |
| `model`            | `claude-opus-5-5` for Anthropic         | Model name. Required for `"openai"`.                                                            |
| `apiKeyEnv`        | `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` | Environment variable that holds the key.                                                        |
| `baseUrl`          | provider default                        | For proxies, Azure, OpenRouter or a local server, such as `http://localhost:11434/v1`.          |
| `weeks` / `months` | `12` / `12`                             | How many recent calendar weeks and months to summarise. Set either to `0` to turn it off.       |
| `instructions`     | –                                       | Extra guidance added to the prompt.                                                             |

- **Cached by input.** Each summary is stored with a hash of its input. A period is sent again only when its PRs or issues change, so finished weeks cost nothing on later runs.
- **Failures don't break the build.** If a call fails, the previous summary is kept, labelled with the days it covers, and the run continues. A rejected API key stops summarising, but `collect` still succeeds and the dashboard is still built.
- **Clearly labelled.** On the dashboard, a summary appears above the charts when the selected range is a calendar week or month, labelled as AI-written. Other ranges, including custom ones, show the grouped list of closed work only.
- **Never with hidden titles.** With `hideTitles` on, summaries are not generated or published.

## How each metric is calculated

Every count uses the selected period, in the configured time zone. A period runs from 00:00 on its first day to the end of its last day.

| Metric                                   | Definition                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Merged PRs**                           | PRs merged in the period, credited to their author. PRs opened by bots are excluded and reported as a bot total. PRs into a `releaseBranches` branch are **promotions**: they're counted and listed separately, never credited to a person, and their commits and lines are left out of the totals.                                                                                      |
| **Tickets**                              | The unique issues a person's merged PRs close (GitHub closing references, such as "Fixes #12") or mention in the title as `#123` or `owner/repo#123`. Each ticket counts once per person and once in the team total, however many PRs touch it. Title mentions that point to a pull request, such as the parent of a stacked PR, are not tickets. Promotions and bot PRs add no tickets. |
| **Commits**                              | The sum of each merged PR's commit count, not commits on the default branch. The count is the same whether the PR was squash-merged or not.                                                                                                                                                                                                                                              |
| **Lines added / removed, files touched** | Sums of each merged PR's additions, deletions and changed files. A file changed in two PRs counts twice.                                                                                                                                                                                                                                                                                 |
| **Median time to merge**                 | The median time from opening to merging across the person's merged PRs, shown in hours, or in days above 48 hours.                                                                                                                                                                                                                                                                       |
| **Days with a merge**                    | Calendar days on which the person merged at least one PR.                                                                                                                                                                                                                                                                                                                                |
| **Reviews given**                        | Merged PRs in the period, written by someone else, that the person reviewed (approved, requested changes or commented). Each PR counts once, however many review rounds it had. Self-reviews, pending reviews and bot reviewers are excluded. Reviews of promotion and bot PRs do count, because reviewing them is real work.                                                            |
| **Review threads received**              | Review comment threads on the person's merged PRs.                                                                                                                                                                                                                                                                                                                                       |
| **Issues created**                       | Issues opened in the period, by author. Bot-opened issues go to a bot total.                                                                                                                                                                                                                                                                                                             |
| **Issues closed**                        | Issues closed in the period, credited to whoever closed them. When a merged PR closes an issue, GitHub records the person who merged it. Issues closed by bots, such as a stale bot, go to a bot total. Closes with an unknown actor count toward the team total only.                                                                                                                   |
| **Contributors**                         | People with at least one merged PR in the period.                                                                                                                                                                                                                                                                                                                                        |
| **Merges by week**                       | 7-day buckets from the first day of the period. The last bucket may be shorter.                                                                                                                                                                                                                                                                                                          |
| **PR type**                              | Read from the title prefix: `fix: …`, `feat(api)!: …`, `[CHORE] …` and `UPDATE - …` all work. Titles without a known prefix are "untagged". A closed issue takes the type of the PR that closed it, else of its first label that matches a type.                                                                                                                                         |

`team-report report --range last-month` prints these numbers as JSON, so you can check them or feed them into another tool.

## Limits of the numbers

These numbers describe **activity, not effort, quality or value**.

- **PR counts aren't effort.** One PR can be a one-line fix, another a month of design work. People who split work into small PRs look busier.
- **Tickets usually compare people more fairly** than PR, commit or line counts, because one ticket is roughly one unit of agreed work, however it was split up.
- **Commits and lines depend on habits.** Squashing, generated files and lockfiles move them a lot.
- **Lots of work is invisible here:** design, mentoring, incident response, support, planning and code review discussions.
- **Data gaps.** Deleted accounts appear as `ghost`. Work outside the configured repositories is not counted. Issues are matched to closing PRs only when GitHub links them.
- **Double counting.** If stacked PRs are merged into each other before the base PR merges, the base PR's commit count includes their commits again. "Files touched" is a sum across PRs, not a count of unique files. Only the first 25 closing issues of a PR are read.

Use the dashboard to see what the team shipped and to start conversations, not to rank people or rate their performance.

## Privacy and security

- **Read-only.** team-report only sends GraphQL queries. It never writes to GitHub.
- **Tokens stay in the environment.** Tokens and API keys are read from environment variables or the Actions secret store. They're never written to `dataset.json`, `data.json` or logs.
- **`hideTitles: true`** removes PR and issue titles, branch names (except your configured release branches), issue labels (except those that match a PR type) and summaries from the published `data.json`, not just from the page. PR titles are reduced to their type prefix and `#123` references, so every count stays the same. The local `.team-report/dataset.json` still holds the full data, so don't publish, commit or cache that file. Anyone who can open a pull request can read a repository's Actions caches.
- **Page rendering.** All data is inserted as text, never as HTML, so a malicious PR title can't inject scripts.
- **Summaries send titles to your LLM provider.** Only enable them if that's acceptable for your repositories.

See [SECURITY.md](SECURITY.md) to report a vulnerability.

## How it works

Three stages, each producing typed JSON that you can inspect and test on its own:

```text
collect ─▶ .team-report/dataset.json ─▶ analyze(dataset, range) ─▶ PeriodReport
   │                                         ▲
   └─▶ summarize ─▶ summaries.json           │ (runs in Node and in the browser)
                          │                  │
build ─▶ site/data.json ◀─┘──── dashboard ───┘
```

- **collect** (`src/collect/`) pages through each repository's merged PRs and issues, newest update first, and stops at the start of the window. Because it doesn't use the search API, it isn't capped at 1,000 results. It waits out primary and secondary rate limits, retries server errors with backoff, and halves the page size when GitHub times out or reports that a page needs too many resources.
- **analyze** (`src/analyze/`) is a pure function that holds every counting rule. The CLI's `report` command and the dashboard both run the same code.
- **build** (`src/build/`) writes `data.json`, applying `hideTitles`, next to the prebuilt dashboard assets.
- **site** (`src/site/`) is a small TypeScript app bundled with esbuild. Its charts are hand-written SVG, with no chart library.

The CLI has no runtime dependencies. The programmatic API is exported from the package root:

```ts
import { analyze, loadConfig } from 'team-report';
```

## Contributing

Bug reports, ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) to get set up. Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE)
