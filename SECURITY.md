# Security policy

## Supported versions

Security fixes go into the latest minor release.

## Reporting a vulnerability

Please don't open a public issue. Report it privately through GitHub instead: on the repository's **Security** tab, choose **Report a vulnerability**.

Include what you found, how to reproduce it, and the impact you expect. We aim to acknowledge reports within 5 working days, and to agree on a disclosure date with you once a fix is ready.

## Scope and design notes

- team-report needs only a **read-only** GitHub token. It never writes to GitHub.
- Tokens and API keys are read from environment variables, and are never written to disk or logs. If you find a path where a secret ends up in `dataset.json`, `summaries.json`, `data.json` or console output, that's a vulnerability.
- The dashboard inserts data from GitHub as text. A PR or issue title that runs script or injects markup is a vulnerability.
- With `hideTitles` on, PR and issue titles must not appear in the published `data.json`. A leak there is a vulnerability.
- Written summaries send titles to the LLM provider you configure. That's documented behaviour, not a vulnerability.
