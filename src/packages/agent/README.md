# `src/packages/agent/`: the AI agent package

**What it is.** The AI agent the browser brings, `orivon.agent`: an AI agent like any a site offers, pre-installed from the files the build carries. Core holds nothing of it.

| Folder or file | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The agent's declaration and documents, the scripts of its host page, panel and build worker, its loop, tools and workspace, and what it says to a bug report (its [`README.md`](integration/README.md)) | No: plain TypeScript for a Chromium page |
| `packet.ts` | The files of its site, for the build | No |
| `listing.ts` | Its line in the build's list of packets, and what it takes over from the row an earlier version ran | No |
| `main/` | The door (`index.ts`) and the one-time move of what the agent kept at its earlier address ([`README.md`](main/README.md)) | `carry-lend.ts` and the door |
| `e2e/`, `tests/` | The end-to-end specs, and the tests of the files of the site | |
