# `src/main/standards/model-providers/`: the connections a person makes to language models, and the provider of `LLM_0_1` each one is

**What lives here.** One connection is one description (a kind of service, an address, the models it lists, how the person pays), one secret in a vault,
and one `CodeProvider` of `LLM_0_1` registered with the router in the person's order. A call is checked, sent through the library, mapped back into
the items of the code, written in a record that holds no content, and tells the connection's health how it ended.

| File | What it is |
|---|---|
| `model-types.ts` | the shapes of a request, an item and the final value, as `src/standards/official/llm-0-1.json` states them |
| `request-rules.ts` | the one validator of `respond` requests and items, including what the module cannot state (exactly one payload per part and per item); the scripted model of the test integrations keeps a copy held equal by a test |
| `failure-kinds.ts` | the failure kinds (auth, usage-limit, rate-limit, too-large, model-unavailable, timeout, connection, rejected), the map from what a service said to a kind, and the fixed words of each; a failure is `unavailable` with the kind in `platformCode` |
| `stream-mapping.ts` | the library's stream events into items, the total usage and the stop; cuts what is longer than the code allows and ends a refusal as `refused`, not as a failure |
| `guarded-fetch.ts` | the `fetch` the library is given: only the connection's own origin, no redirect, and the status and the first bytes of a refusal kept for the failure map |
| `pi-bridge.ts` | the one file that imports the library, when a connection is first asked and not before: one provider of its own for each connection, the request into the library's conversation, the events out |
| `model-provider.ts` | `createModelProvider`: the `CodeProvider` of one connection, its cancel, its deadline, its health and its record |
| `connection.ts`, `connection-store.ts` | the description of a connection, the check of an address, and the small per-profile file that keeps the descriptions |
| `credential-vault.ts` | the secrets, encrypted by the system keyring and kept as ciphertext in a file of their own |
| `call-ledger.ts`, `ledger-file.ts` | the record of calls (caller, connection, model, destination origin, tokens, outcome), bounded in size and age, per profile |
| `model-health.ts` | each connection's state: connected, needs sign-in, usage limit, failing |
| `model-service.ts` | the connections as one service: add, remove, list, the row of the registry each one stands as, and what a bug report says of them |

The wiring that is tied to Electron is [`../install-models.ts`](../install-models.ts) and nothing else: the route a request leaves by, the system keyring,
the profile folder.

**Tied to Electron?** No file here. Each takes the `fetch` it is given, the storage it is given and the places it puts providers and rows, so a test hands it fakes
or a loopback server (`test/integrations/model-server.ts`).

**What it depends on.** [`../standard-router.ts`](../standard-router.ts) (the provider type and the router's context), [`../who-pays.ts`](../who-pays.ts) (how a connection is paid),
[`../../../broker/errors.ts`](../../../broker/errors.ts), [`../../../broker/adapters/atomic-write.ts`](../../../broker/adapters/atomic-write.ts),
[`../../keyring/seed-store.ts`](../../keyring/seed-store.ts) (the storage type and whether a real keyring is behind it),
[`../../../integrations/registry-edit.ts`](../../../integrations/registry-edit.ts) (the row type), [`../../../protocols/verifier-host/light-client/endpoint-mask.ts`](../../../protocols/verifier-host/light-client/endpoint-mask.ts)
(which addresses are this computer's or a home network's) and the model library, in `pi-bridge.ts` alone.

**What it must never import.** `electron`; the library anywhere but `pi-bridge.ts`; a file that opens a connection of its own. Nothing here makes a request except through the
`fetch` the service is given for a connection, and nothing reads a key from anywhere but the vault.

**Owner stream.** `broker`.

## Design notes

**Every request goes out by the route the browser chose for its own requests.** A hosted service is asked through `ownFetch`, so the whole browser being on the tunnel carries a model
call too, and a call is never made outside it. A server of this computer or a home network is asked directly at the address the person gave, never through a tunnel (its address means nothing
at the tunnel's far end), by a fetch that dials only localhost, a loopback literal or a private one. The library is given that `fetch` for every call and reads no environment
variable, no file and no stored credential of its own (`guarded-fetch.ts` refuses any other origin and any redirect).

**The library is read when a connection is first asked.** Its vendor SDKs are large, and a browser whose person connected no model, or has not asked one yet, should not parse them at start: `pi-bridge.ts` imports the library with `import()` the first time a call reaches it, keeps the loaded collection for the run, and tries again at the next call when the load failed. `tests/reachability.test.ts` fails if the library comes to be in the chunk the bridge starts from.

**Only the providers a connection stands for are registered.** The library ships sign-in flows for plans and a legacy provider that borrow another program's client id. None is registered:
`pi-bridge.ts` builds a collection of the connection providers alone, and `tests/reachability.test.ts` bundles what this process builds and fails if the strings of those flows are in it.

**The key is read per call and handed to nothing else.** It leaves the vault inside the call that needs it, goes into the library's request, and is not kept: a service that refuses it
makes the connection `needs-sign-in`, and the record, the health, the report and the log name no key. A server of this computer that needs none is sent a placeholder, because the library will not
make a request without one.

**A failure is a kind, and the router decides on the kind alone.** The library's error text is read once, by `failure-kinds.ts`, with the status and the first bytes of the service's answer, and
never leaves it: what the router, the health, the record and the Models page see is one of eight fixed words. The router walks on to the next provider only before the first item; after it, the
failure is the answer. A refusal by the model (`content_filter` and the like) is a finished answer that ended `refused`, not a failure.

**Who pays is part of the provider.** A connection is `subscription`, `per-request` or `none` (a server of this computer). The router never moves a call that missed a subscription to a
per-request connection unless the setting `models.fallbackToPerRequest` is on, and it is off until the person turns it on (`../who-pays.ts`).

**The call record goes with the history and with a site's data.** An entry names the site that asked, so what forgets the person's history forgets the entries of the same span (`HistoryService` tells `forgetCalls` the range it cleared, all of it for Clear browsing data with all history), and what deletes a site's data (the Web3sites delete plan, the site popup's "Delete all data for this site", Settings' site data list) forgets the entries of that site and of the integrations it offers (`forgetCallsOf`). A removed connection takes its own entries with it. History kept for fewer days than the record's age bound does not shorten the record.

**Nothing is kept in a private session.** The connections and the call record are in memory alone, empty at the start, and the vault keeps a key for the run. Whether a connection may be
used in private windows is the person's to allow; until the Models page offers it, a private session has no connections.
