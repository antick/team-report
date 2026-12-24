# team-report

See what your GitHub team shipped, for any week, month or date range.

[![npm](https://img.shields.io/npm/v/team-report)](https://www.npmjs.com/package/team-report)
[![CI](https://github.com/antick/team-report/actions/workflows/ci.yml/badge.svg)](https://github.com/antick/team-report/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![Dashboard with headline totals, a summary, merged PRs per person and merges by week](docs/screenshot.png)

## Try it

```sh
npx team-report
```

This opens a demo with made-up data. You need [Node.js 26](https://nodejs.org) or newer, and nothing to install. Press Ctrl+C to stop.

## Report on your team

**1. Create a config**

```sh
mkdir my-report && cd my-report
npx team-report init
```

Edit `team-report.config.json`:

```json
{
  "title": "Platform team",
  "repositories": ["your-org/web", "your-org/api"],
  "members": { "octocat": "Mona Lisa" },
  "timezone": "Europe/Berlin"
}
```

**2. Set a GitHub token**

[Create a fine-grained token](https://github.com/settings/personal-access-tokens/new) with **read-only** access to Contents, Issues, Pull requests and Metadata.

```sh
export GITHUB_TOKEN=github_pat_...
```

**3. Open the report**

```sh
npx team-report
```

The first run fetches the last 12 months. Later runs reuse that data. To refresh it:

```sh
npx team-report collect && npx team-report
```

## Commands

| Command                     | What it does                                     |
| --------------------------- | ------------------------------------------------ |
| `npx team-report`           | Fetch data if needed, build and open the report  |
| `npx team-report init`      | Create a config file                             |
| `npx team-report collect`   | Fetch new data from GitHub                       |
| `npx team-report summarize` | Write AI summaries (optional)                    |
| `npx team-report build`     | Build the static site into `site/`               |
| `npx team-report serve`     | Open the site you already built                  |
| `npx team-report report`    | Print the numbers as JSON (`--range last-month`) |
| `npx team-report demo`      | Open the demo                                    |

Run `npx team-report --help` for all options.

## Publish it with GitHub Pages

1. Put your config in a GitHub repository. On the free plan, it must be public.
2. Copy [`examples/github-pages.yml`](examples/github-pages.yml) to `.github/workflows/team-report.yml`.
3. In **Settings → Pages**, set the source to **GitHub Actions**.
4. In **Settings → Secrets and variables → Actions**, add your token as `TEAM_REPORT_TOKEN`.

The report then updates every day.

> [!WARNING]
> Pages sites are public, even from a private repository, unless you use GitHub Enterprise Cloud. Set `"hideTitles": true` to publish counts without PR and issue titles.

## Good to know

- **Read-only.** It never writes to GitHub, and never saves your token.
- **AI summaries are optional.** They send PR and issue titles to the provider you choose. [Set them up](docs/configuration.md#ai-summaries).
- **The numbers show activity, not performance.** Don't use them to rank people. [How each one is counted](docs/metrics.md).

## More

[Configuration](docs/configuration.md) · [Metrics](docs/metrics.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [npm](https://www.npmjs.com/package/team-report)

MIT licensed.
