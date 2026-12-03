# `scripts/data/`

**What lives here.** Regenerating, by hand or on a schedule, data files the build ships. Each writes a file under
`src/` that is committed; none runs during a build. Tests in `tests/`.

| Script | Does |
|---|---|
| `refresh-eth-checkpoint.mjs` | Rewrites the bundled `.eth` checkpoint from a finalized root two independent beacon APIs agree on; `.github/workflows/refresh-eth-checkpoint.yml` runs it weekly, opens a pull request with the change and merges it once CI passes |
| [`og-census/`](og-census/README.md) | `node scripts/data/og-census/run.mjs` cuts `src/protocols/og/census.json`, the `.og` census the resolver ships, from two public nodes that must agree on every read, so anyone can cut it again and get the same bytes. Re-cut at every release ([`release-checklist.md`](../../docs/development/release-checklist.md)); the TypeScript runs through an esbuild bundle in `.cache/og-census/`; tests in `tests/og-census-*.test.ts` |

`og-census/` is the one folder here that imports from `src/`: it applies the `.og` resolver's own rule.
