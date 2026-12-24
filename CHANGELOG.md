# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.2] - 2026-12-24

### Security

- The local preview server answers only requests for `localhost` and `127.0.0.1`, so another website can't read your report through it.
- The report page has a content security policy, so a crafted PR title can't run code.
- `github.apiUrl` must use HTTPS, except on your own machine, so the token is never sent unencrypted.
- Releases are published from GitHub Actions with npm provenance.

## [0.1.1] - 2026-12-24

### Changed

- Shorter README. The full settings and metric definitions are now in `docs/`.

## [0.1.0] - 2026-12-24

### Added

- `collect` command: fetches merged PRs (commits, lines, files, closing issues, reviews, review threads) and issues (author, closer, closing PR, labels) through the GitHub GraphQL API, with pagination, rate-limit handling and retries.
- Per-person and team metrics for any date range: merged PRs, unique tickets, commits, lines, files, median time to merge, days with a merge, reviews given, review threads received, issues created and closed, merges per week, and PR type mix.
- Counting rules for bots, release-branch promotions, self-reviews, stacked PRs and time-zone period boundaries.
- Static dashboard with period presets, custom ranges kept in the URL, accessible SVG charts, per-person cards, a sortable table, grouped closed work, and light and dark themes.
- Optional written summaries per week and month through Anthropic or any OpenAI-compatible API, cached by input.
- `hideTitles` option that publishes counts only.
- Requires Node.js 26 (LTS). Development uses Biome for linting and formatting.
- `team-report` with no command builds your report and opens it, fetching data first if needed. Without a config file, it shows the demo.
- `serve` and `demo` open the dashboard in the browser. Pass `--no-open` to turn this off.
- `build`, `serve`, `report`, `init` and `demo` commands, an example config and a GitHub Pages workflow.

[Unreleased]: https://github.com/antick/team-report/compare/v0.1.2...HEAD
[0.1.2]: https://github.com/antick/team-report/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/antick/team-report/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/antick/team-report/releases/tag/v0.1.0
