# `scripts/data/`

**What lives here.** Regenerating, by hand or on a schedule, data files the build ships. Each writes a file under
`src/` that is committed; none runs during a build. Tests in `tests/`.

| Script | Does |
|---|---|
| `refresh-eth-checkpoint.mjs` | Rewrites the bundled `.eth` checkpoint from a finalized root two independent beacon APIs agree on; `.github/workflows/refresh-eth-checkpoint.yml` runs it weekly, opens a pull request with the change and merges it once CI passes |
| `gen-confusables.mjs` | Writes `src/protocols/resolution/confusables.json` from Unicode's `confusables.txt` (UTS #39), the table a provider's mark label is read against, beside the licence notice `src/protocols/resolution/confusables.LICENSE.txt` that Unicode's licence requires with the data (the script refuses to write without it); `--check` exits 1 when the JSON in the tree differs from a given file. Run by hand when Unicode publishes a version; a build never reaches the network |
| [`og-census/`](og-census/README.md) | `node scripts/data/og-census/run.mjs` cuts `src/packages/og/integration/census.json`, the `.og` census the resolver ships, from two public nodes that must agree on every read, so anyone can cut it again and get the same bytes. Re-cut at every release ([`release-checklist.md`](../../docs/development/release-checklist.md)); the TypeScript runs through an esbuild bundle in `.cache/og-census/`; tests in `tests/og-census-*.test.ts` |
| [`unstoppable-endings/`](unstoppable-endings/README.md) | `node scripts/data/unstoppable-endings/run.mjs` cuts `src/packages/unstoppable/integration/endings.json`, the endings the resolver of Unstoppable Domains' names serves, from its public list; `--check` says what changed |

`og-census/` is the one folder here that imports from `src/`: it applies the `.og` resolver's own rule.
