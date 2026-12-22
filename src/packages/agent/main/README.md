# `src/packages/agent/main/`: the browser's half of the AI agent package

**What lives here.** The one-time move of what the agent keeps (conversations, workspace and counts) from the storage of the address it
had, `agent.orivon.invalid`, to the storage of the address its host has now.

| File | Job |
|---|---|
| `carry-pages.ts` | The two functions that run in hidden pages: one reads every IndexedDB database of its origin, one writes them, over nothing that differs |
| `carry.ts` | The move: read, write, read back, then clear; its state file (`agent-carry.json`); one attempt each time the browser runs |
| `carry-lend.ts` | The sessions, the hidden pages and `lendAgentCarry`, which makes the move as the new address's host first starts |

**Tied to Electron?** `carry-lend.ts`. The other two run under plain vitest.

**What it depends on.** [`../integration/`](../integration/) for the name of the conversations' database,
[`../../../main/integration-host/`](../../../main/integration-host/) (the offer, the session's name), `broker/`.

**What it must never import.** The renderer, another package. Nothing here logs or reports anything a database holds.

**Owner stream.** `integrations`.

## Design notes

The browser writes the new storage from a page of its own rather than handing the agent's page a file to import: the agent's pages ask the
network for nothing, their own origin included, and keep it that way. The old storage is cleared only when the records read back from the
new one are the records read from the old one. A conversation the new address already holds is kept; a workspace or counts it already holds
that differ stop the move, and the old data stays.
