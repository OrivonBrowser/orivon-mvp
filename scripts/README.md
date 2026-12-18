# `scripts/`: the tools that build, check, run and ship Orivon

| Folder | What it holds |
|---|---|
| [`guards/`](guards/README.md) | The rules CI enforces, run as `npm run check:*` |
| [`build/`](build/README.md) | Everything that makes `out/`, and the pieces `electron.vite.config.ts` pulls in |
| [`run/`](run/README.md) | Starting the app: `npm run dev`, `npm start` and the headless wrapper every test launch goes through |
| [`qa/`](qa/README.md) | Checking the running app: smoke, the QA sheet, the unit tests a change reaches, the probes |
| [`ci/`](ci/README.md) | What only CI runs: the e2e selection and shards, cross-OS runs, live sessions |
| [`release/`](release/README.md) | Shipping a version: the one-line installers, the preflight, the notes, the packaged smoke checks |
| [`hosting/`](hosting/README.md) | What runs on the pinning servers, not on your machine |
| [`data/`](data/README.md) | Regenerating, by hand, data files the build ships |
| [`ai/`](ai/README.md) | Tools for agent sessions, and `worktree-gc.mjs` |
| [`lib/`](lib/README.md) | `cli.mjs`: helpers the guards and the launch scripts share |
