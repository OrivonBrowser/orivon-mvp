# `scripts/ai/`

**What lives here.** Tools for agent sessions, not guards, and `worktree-gc.mjs`. Tests in `tests/`.

| Script | Does |
|---|---|
| `code-map.mjs` | Prints every directory under `src/`, `test/`, `scripts/` and `vendor/` with what it is for, so an agent finds where a change goes; `node scripts/ai/code-map.mjs <words>` keeps the directories whose path, purpose or file names hold every word |
| `pr-watch.mjs` | Waits for a pull request's checks, reruns failed e2e shards, keeps the branch level with `main` and merges it |
| `renumber-decisions.mjs` | Settles a decision-log conflict: keeps `main`'s rows and renumbers the branch's after them |
| `session-report.mjs` | Reads where a session's time and tokens went |
| `worktree-gc.mjs` | Lists linked worktrees whose branch is merged into `origin/main`, or into any `--base <ref>` given (repeatable: work that lands on an integration branch first); `--remove` removes the clean ones (CLAUDE.md Rule 10). `--branches` also lists local branches merged into a base and checked out in no worktree, and with `--remove` deletes them after its own ancestor check, never a base, `main`, `master`, a checked-out branch or one with no commit of its own |
