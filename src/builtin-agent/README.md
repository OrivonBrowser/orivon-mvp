# `src/builtin-agent/`: the pages of the AI agent that comes with the browser

**What lives here.** The source of the two pages of the built-in AI agent: a hidden page that keeps the conversations and asks the
person's AI model, and the panel the person types in. The browser bundles each into one script, puts them in a bundle with a
manifest that declares the agent like any site would, pins it when the browser is built, and serves it from the agent's own
session (`../main/builtin-agent/`). The agent is a bundle that runs exactly as an installed agent's does: it asks for `LLM_0_1`
through `orivon.use`, reaches nothing else, and holds no privilege a third party's agent lacks. One request, one answer: no loop
and no tools.

| File | Job |
|---|---|
| `declaration.ts` | The agent's declaration, its origin, its row id and the manifest the bundle carries. Read by the build and by the browser |
| `bounds.ts` | What is kept and how much: the caps in conversations and bytes, the title, and which conversations go first |
| `store.ts` | The conversations in the IndexedDB of the agent's session; the write and the deletes that keep the caps are one transaction |
| `protocol.ts` | The messages the two pages send each other over a BroadcastChannel, and the parsers that read them |
| `answer.ts` | The one request to the model and the reading of its answer |
| `host-core.ts` | What the hidden page does with a message from the panel; everything outside the page is handed in |
| `host.ts` | The hidden page's script: opens the store, reads the channel, reports the counts |
| `panel-model.ts`, `panel.ts` | The panel's state and its DOM |
| `pages.ts` | The two documents and the stylesheet |
| `usage-cookie.ts` | The name of the cookie in which the hidden page leaves its counts for a bug report |

**Tied to Electron?** No. Every file is plain TypeScript for a Chromium page and runs under plain vitest (the store over
`fake-indexeddb`); `host.ts` and `panel.ts` are the only files that touch `window`, `document` or `BroadcastChannel`.
Durable: nothing here would change with the engine.

**What it depends on.** [`../contracts/`](../contracts/) for the declaration's type, and
[`../integrations/reserved-origin.ts`](../integrations/reserved-origin.ts) for the name its origin is built from.

**What it must never import.** `electron`, anything under `../main/`, or a module that reaches the network. The pages are bundled
alone and a test fails the build when a script names `fetch`, a socket or a worker.

**Owner stream.** `integrations`.

## Design notes

**Conversations live in the agent's session, not in a file of the browser's.** The session is the agent's own, so "delete its data"
is the same act as removing an installed agent's data, no backup or sync reads it, and no native SQLite is needed
(CLAUDE.md Rule 8). The cost is that the browser cannot read a conversation, which is the point: a bug report states how many are
kept and how many bytes they take, never what they say (the counts reach it through a cookie of that session).

**The caps drop the oldest first and tell the person.** `pruneToCaps` never drops the conversation just written, so the person's
latest words are never what is lost; the host posts a notice with how many went. A single conversation stops taking messages at
`MAX_CONVERSATION_BYTES`, so one long conversation cannot push every other out.

**The hidden page owns the stream; the panel only shows it.** Stop reaches the page, which cancels the `respond` stream. The
panel can close and reopen mid-answer: it asks again (`hello`) and the page sends the conversation with the text so far.
