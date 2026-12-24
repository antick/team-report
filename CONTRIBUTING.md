# Contributing to team-report

Thanks for helping. This guide covers setup, the checks your change needs to pass, and how to send it.

## Setup

You need Node.js 26 (the current LTS), as pinned in `.nvmrc`.

```sh
git clone https://github.com/antick/team-report.git
cd team-report
npm ci
npm run check     # Biome lint and format check, typecheck and tests
npm run format    # apply Biome formatting and safe fixes
npm run demo      # build, then serve the demo dashboard on http://localhost:4173
```

Tests run the TypeScript sources directly with `node --test`, so there's no build step before testing.

## Project layout

```text
src/
  cli.ts              command-line entry point
  config.ts           config loading and validation
  time.ts             time-zone calendar helpers (shared with the browser)
  types.ts            JSON contracts between stages
  analyze/            counting rules and the period report (shared with the browser)
  collect/            GitHub GraphQL client, queries and pagination
  summarize/          optional LLM summaries
  build/              writes data.json and the site assets
  site/               the dashboard (bundled with esbuild)
  demo.ts             made-up demo data
docs/                 configuration and metric reference
test/                 node:test suites and fixtures (test/helpers.ts)
examples/             example config and GitHub Pages workflow
```

## Making changes

- **Counting rules** live in `src/analyze/`. Every rule needs a test in `test/report.test.ts` or `test/rules.test.ts`. Build fixtures with the helpers in `test/helpers.ts`. If you change what a number means, update the table in `docs/metrics.md` and the "Reading the numbers" section in `src/site/index.html`.
- **GitHub queries** live in `src/collect/queries.ts`. The tests use a fake client, so they never call GitHub. Check new fields against the [GraphQL reference](https://docs.github.com/en/graphql/reference).
- **Dashboard** changes should work at phone width (390px) and in both themes. Keep charts usable without colour: each one has a legend or direct labels, a tooltip and a table view.
- **Dependencies:** the CLI has no runtime dependencies, and we'd like to keep it that way. Pin exact versions for dev dependencies.
- **Never commit tokens**, API keys or real company data. Use the demo generator or the test helpers.

## Before you open a pull request

```sh
npm run check
npm run build
node dist/cli.js demo --no-serve
```

CI runs the same checks on Node 26.

- Keep pull requests focused, and describe what changed and why.
- Use [Conventional Commits](https://www.conventionalcommits.org/) for commit messages, for example `fix: count reviews once per PR`.
- Add a line to the "Unreleased" section of `CHANGELOG.md` for any user-facing change.

## Reporting bugs and asking for features

Open an issue with the matching template. For bugs, include your Node version, the command you ran, and the output with tokens removed. For security problems, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

## Releasing (maintainers)

1. In a pull request, run `npm version <patch|minor|major> --no-git-tag-version`. Update the version in `examples/github-pages.yml`, and move the "Unreleased" notes in `CHANGELOG.md` under the new version.
2. After merging, tag the merge commit on `main` and push the tag:

   ```sh
   git switch main && git pull
   git tag -a v1.2.3 -m "team-report 1.2.3" && git push origin v1.2.3
   ```

3. Approve the **Release** workflow run on GitHub. It publishes to npm with provenance, so no npm token is needed.
