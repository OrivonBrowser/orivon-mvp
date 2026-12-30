# `scripts/data/unstoppable-endings/`: the endings of Unstoppable Domains

**What lives here.** The tool that cuts [`src/packages/unstoppable/integration/endings.json`](../../../src/packages/unstoppable/integration/endings.json) from Unstoppable Domains' public list of endings: those a chain holds and no DNS serves, by chain.

| File | What it does |
|---|---|
| [`run.mjs`](run.mjs) | The command: reads the list and writes the file, or with `--check` prints what changed and exits 1 on a difference |
| [`cut.mjs`](cut.mjs) | The cut itself, with no network. It stops at an ending on a chain the resolver cannot read |

Run it before a release. An ending that comes or goes changes the declaration, so raise `UNSTOPPABLE_VERSION` in
[`declaration.ts`](../../../src/packages/unstoppable/integration/declaration.ts) with it.

**Not tied to Electron.** A developer tool: nothing in the build runs it. **What it depends on.** The pinned list of the internet's endings, `src/protocols/iana-root-zone.json`, read as data.
