# `scripts/lib/`

**What lives here.** `cli.mjs`: the scaffolding the guards and the launch scripts share (`isInvokedDirectly`,
`relativeToRoot`, `git`, `gitShow`, `mergeBaseOf`, `trackedFiles`, `commandLine`, `spawnCommandSync`), so each script stays a pure function plus a CLI block
([`code-guidelines.md`](../../docs/development/code-guidelines.md) Rule 3). Tests in `tests/`. Node built-ins only.
