# `src/packages/agent/main/`: the browser's half of the AI agent package

**What lives here.** The one-time move of what the agent keeps (conversations, workspace and counts) from the storage of the address it
had, `agent.orivon.invalid`, to the storage of the address its host has now.

| File | Job |
|---|---|
| `carry-pages.ts` | The two functions that run in hidden pages: one reads every IndexedDB database of its origin, one writes them, over nothing that differs |
| `carry.ts` | The move: read, write, read back, then clear; the removal that takes its place when the person deletes what the agent kept; its state file (`agent-carry.json`); one attempt each time the browser runs |
| `carry-lend.ts` | The sessions, the hidden pages and `lendAgentCarry`, which makes the move as the new address's host first starts, and the removal at "Delete its data" and at the agent's own removal |

**Tied to Electron?** `carry-lend.ts`. The other two run under plain vitest.

**What it depends on.** [`../integration/`](../integration/) for the name of the conversations' database,
[`../../../main/integration-host/`](../../../main/integration-host/) (the offer, the session's name), [`../../../main/web3site-data/site-deleted-hook.ts`](../../../main/web3site-data/site-deleted-hook.ts) (the agent's removal), `broker/`.

**What it must never import.** The renderer, another package. Nothing here logs or reports anything a database holds.

**Owner stream.** `integrations`.

## Design notes

In [`DESIGN.md`](DESIGN.md).
