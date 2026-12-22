# `src/main/standards/model-providers/`: what the connection to the person's Claude Code shares

**What lives here.** The parts [`../claude-code/`](../claude-code/README.md) is built from that are not the program itself: the shapes of a request and an answer, the checks of them, the failure kinds, the health of a connection, the person's choice of a model and an effort, and the record of the calls made (`model-calls.json`). The connections a person makes with a key, a server or a plan are the AI models package's (`src/packages/models/`).

| File | What it is |
|---|---|
| `model-types.ts` | the shapes of a request, an item and the final value, as `src/standards/official/llm-0-1.json` states them, and the reasoning effort levels |
| `request-rules.ts` | the validator of `respond` requests and items, including what the module cannot state (exactly one payload per part and per item) |
| `failure-kinds.ts` | the failure kinds, the map from what a program said to a kind, and the fixed words of each; a failure is `unavailable` with the kind in `platformCode` |
| `keep-alive.ts` | the usage items sent while a model works and has no item to send |
| `conversation-key.ts` | the key a program is given in place of a conversation id: an HMAC of the caller and the id under this process's 32 random bytes |
| `model-choice.ts` | what the person chose, over the list offered: the model a call that names none runs, the effort, the checks of a change, and the words a report and the page are given |
| `model-health.ts` | a connection's state: connected, needs sign-in, usage limit, failing |
| `model-conditions.ts` | what a connection's row says of it in Health |
| `call-ledger.ts`, `ledger-file.ts` | the record of calls (caller, connection, model, destination, tokens, outcome; no content), per profile, bounded in size and age; Clear browsing data and a Delete of a site forget them |
| `rows.ts` | the id of a connection's row, the catalogue of limits, the places a connection is put into the process, the bounds of an item |

**Tied to Electron?** No file here. **What it depends on.** `../standard-router.ts`, `../who-pays.ts`, `../../../broker/errors.ts`, `../../../broker/policy/principal.ts`, `../../../broker/adapters/atomic-write.ts`, `../../../integrations/`. **What it must never import.** `electron`, a file that opens a connection, or a package.

**Owner stream.** `broker`.
