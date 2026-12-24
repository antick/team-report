# Metrics

These numbers show **activity, not effort, quality or value**. Use them to see what shipped, not to rank people.

All dates use your configured time zone.

| Metric                      | How it's counted                                                                                                      |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Merged PRs**              | PRs merged in the period, by author. Bot PRs and PRs into release branches are counted separately                     |
| **Tickets**                 | Unique issues that merged PRs close, or mention as `#123` in the title. Counted once per person and once for the team |
| **Commits**                 | Sum of the commits in each merged PR, squashed or not                                                                 |
| **Lines and files**         | Sum over merged PRs. A file changed in two PRs counts twice                                                           |
| **Median time to merge**    | From opening the PR to merging it                                                                                     |
| **Days with a merge**       | Days on which at least one of the person's PRs was merged                                                             |
| **Reviews given**           | Merged PRs by someone else that the person reviewed, once per PR. Bot reviewers don't count                           |
| **Review threads received** | Review comment threads on the person's merged PRs                                                                     |
| **Issues created**          | By author. Bots are counted separately                                                                                |
| **Issues closed**           | By whoever closed them. If a PR closed the issue, that's the person who merged it                                     |
| **PR type**                 | From the title: `fix: …`, `feat(api): …`, `[CHORE] …` or `UPDATE - …`. Otherwise "untagged"                           |
| **Merges by week**          | 7-day blocks from the first day of the period. The last one may be shorter                                            |

## Limits

- One PR can be a one-line fix or a month of work. Tickets usually compare people more fairly.
- Design, mentoring, support and incident work don't show up.
- Generated files and lockfiles add to line counts.
- Commits can count twice when stacked PRs are merged into each other.
- Only the first 25 issues a PR closes are read.
- Deleted accounts appear as `ghost`.
