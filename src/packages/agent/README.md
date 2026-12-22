# `src/packages/agent/`: the AI agent package

**What it is.** The AI agent that comes with the browser. This build moves it out of core in steps: the agent's own code is here, and core still builds its files, installs its row and reads its facts.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The agent's declaration and documents, the scripts of its host page, panel and build worker, its loop, tools and workspace (its [`README.md`](integration/README.md)) | No: plain TypeScript for a Chromium page |

**What core still imports.** The files of `src/main/` that import from `integration/` are each named in [`../tests/boundary.test.ts`](../tests/boundary.test.ts) (`CORE_IMPORTS_OF_THE_AGENT`). The list may only shrink: it has no door of this package yet (`main/index.ts`), and a new importer fails the test.
