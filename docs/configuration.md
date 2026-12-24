# Configuration

team-report reads `team-report.config.json`, `.mjs`, `.js` or `.ts` from the current folder, or the file you pass with `--config`. Misspelled settings stop with an error.

Examples: [JSON](../examples/team-report.config.json) · [TypeScript](../examples/team-report.config.ts)

## Settings

Only `repositories` or `org` is required.

| Setting           | Default            | What it does                                                                                   |
| ----------------- | ------------------ | ---------------------------------------------------------------------------------------------- |
| `repositories`    | `[]`               | Repositories to include, as `"owner/name"`                                                     |
| `org`             | –                  | Include every repository an organization or user owns                                          |
| `exclude`         | `[]`               | Repositories to skip, as `"owner/name"`                                                        |
| `includeArchived` | `false`            | With `org`, include archived repositories                                                      |
| `includeForks`    | `false`            | With `org`, include forks                                                                      |
| `title`           | `"Team report"`    | Page heading                                                                                   |
| `members`         | `{}`               | Display names by GitHub login. Members always get a row; other people appear under their login |
| `bots`            | `[]`               | Extra logins to treat as bots. GitHub's own bot accounts are detected                          |
| `timezone`        | `"UTC"`            | Time zone for all dates, such as `"America/New_York"`                                          |
| `weekStartsOn`    | `"monday"`         | `"monday"`, `"sunday"`, `"saturday"`, or `0`–`6` from Sunday                                   |
| `releaseBranches` | `[]`               | Branches that only receive releases, such as `"production"` or `"owner/name:production"`       |
| `prTypes`         | feat, fix, docs, … | PR types read from titles: `"fix"`, or `{ "type": "fix", "prefixes": ["bugfix"] }`             |
| `windowMonths`    | `12`               | How many months to fetch                                                                       |
| `hideTitles`      | `false`            | Publish counts without titles. See [Hidden titles](#hidden-titles)                             |
| `dataDir`         | `".team-report"`   | Where fetched data is saved                                                                    |
| `outDir`          | `"site"`           | Where the site is built                                                                        |
| `github.tokenEnv` | `"GITHUB_TOKEN"`   | Environment variable that holds the token. `GH_TOKEN` also works                               |
| `github.apiUrl`   | GitHub.com         | For Enterprise Server: `"https://github.example.com/api/graphql"`                              |
| `summary`         | –                  | See [AI summaries](#ai-summaries)                                                              |

If your team merges straight into `main`, leave `releaseBranches` empty. PRs into a release branch aren't credited to anyone.

Add `.team-report/` and `site/` to your `.gitignore`.

## AI summaries

Add a provider to the config and set its key. `collect` then writes a short summary for each recent week and month.

```json
"summary": { "provider": "anthropic" }
```

```sh
export ANTHROPIC_API_KEY=sk-ant-...
npx team-report summarize && npx team-report
```

| Setting            | Default                                 | What it does                                                     |
| ------------------ | --------------------------------------- | ---------------------------------------------------------------- |
| `provider`         | –                                       | `"anthropic"`, or `"openai"` for any OpenAI-compatible API       |
| `model`            | `claude-opus-5-5`                       | Required for `"openai"`                                          |
| `apiKeyEnv`        | `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` | Environment variable that holds the key                          |
| `baseUrl`          | The provider's API                      | For a proxy or local model, such as `http://localhost:11434/v1`  |
| `weeks` / `months` | `12` / `12`                             | How many recent weeks and months to summarize. `0` turns one off |
| `instructions`     | –                                       | Extra guidance for the AI                                        |

- PR and issue titles, repository names and display names are sent to the provider.
- A period is sent again only when its work or your summary settings change.
- If a call fails, the report still builds and keeps the previous summary.

For the GitHub Pages workflow, add the key as a repository secret with the same name.

## Hidden titles

`"hideTitles": true` removes these from the published site:

- PR and issue titles
- branch names, except your release branches
- issue labels, except those that match a PR type
- AI summaries

The counts don't change. People's names, repository names, issue and PR numbers, and links are still published.

`.team-report/dataset.json` always has the full data. Don't commit, publish or cache it.
