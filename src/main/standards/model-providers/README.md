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
| `pi-bridge.ts` | the one file that imports the library, when a connection is first asked and not before: one provider of its own for each connection, spoken through the adapter of its kind, the request into the library's conversation, the events out, and the library's catalogue of the limits of models |
| `model-provider.ts` | `createModelProvider`: the `CodeProvider` of one connection, its cancel, its deadline, its health and its record |
| `connection-kinds.ts` | the kinds of connection (OpenAI, Anthropic, Gemini, xAI, OpenRouter, Ollama, any OpenAI-compatible server) as one table: address, the library's adapter, how the service lists its models, whether a key is needed, how it is paid |
| `connection.ts`, `connection-store.ts` | the description of a connection, the check of an address against its kind, and the small per-profile file that keeps the descriptions and the models each lists |
| `model-lists.ts` | one service's list of models read into the entries of `models()`: the request each kind makes, the response shapes, the limits and the stated default, and the failure kind of a list that is refused (which is also the check of a new connection); an answer is read up to 4 MiB, and a local server's answer about one model up to 1 MiB, then cancelled and refused |
| `credential-vault.ts` | the secrets, encrypted by the system keyring and kept as ciphertext in a file of their own |
| `call-ledger.ts`, `ledger-file.ts` | the record of calls (caller, connection, model, destination origin, tokens, outcome), bounded in size and age, per profile |
| `model-health.ts` | each connection's state: connected, needs sign-in, usage limit, failing |
| `model-service.ts` | the connections as one service: add (checked first), refresh, remove, list, the row of the registry each one stands as, and what a bug report says of them |

The connection to the person's own Claude Code is not a connection of this folder: it has no key, no address and no list a service gives, and lives in [`../claude-code/`](../claude-code/README.md), sharing this folder's failure kinds, record and health.

The wiring that is tied to Electron is [`../install-models.ts`](../install-models.ts) and nothing else: the route a request leaves by, the system keyring,
the profile folder.

**Tied to Electron?** No file here. Each takes the `fetch` it is given, the storage it is given and the places it puts providers and rows, so a test hands it fakes
or a loopback server (`test/integrations/model-server.ts`).

**What it depends on.** [`../standard-router.ts`](../standard-router.ts) (the provider type and the router's context), [`../who-pays.ts`](../who-pays.ts) (how a connection is paid),
[`../../../broker/errors.ts`](../../../broker/errors.ts), [`../../../broker/adapters/atomic-write.ts`](../../../broker/adapters/atomic-write.ts),
[`../../keyring/seed-store.ts`](../../keyring/seed-store.ts) (the storage type and whether a real keyring is behind it),
[`../../../integrations/registry-edit.ts`](../../../integrations/registry-edit.ts) (the row type), [`../../../protocols/verifier-host/light-client/endpoint-mask.ts`](../../../protocols/verifier-host/light-client/endpoint-mask.ts)
(which addresses are this computer's or a home network's) and the model library, in `pi-bridge.ts` alone: its core, the three adapters it speaks (chat completions, Responses, Messages) and its catalogues of the models of four services.

**What it must never import.** `electron`; the library anywhere but `pi-bridge.ts`; a file that opens a connection of its own. Nothing here makes a request except through the
`fetch` the service is given for a connection, and nothing reads a key from anywhere but the vault.

**Owner stream.** `broker`.

## Design notes

**Every request goes out by the route the browser chose for its own requests.** A hosted service is asked through `ownFetch`, so the whole browser being on the tunnel carries a model
call too, and a call is never made outside it. A server of this computer or a home network is asked directly at the address the person gave, never through a tunnel (its address means nothing
at the tunnel's far end), by a fetch that dials only localhost, a loopback literal or a private one. The library is given that `fetch` for every call and reads no environment
variable, no file and no stored credential of its own (`guarded-fetch.ts` refuses any other origin and any redirect).

**The library is read when a connection is first asked.** Its vendor SDKs are large, and a browser whose person connected no model, or has not asked one yet, should not parse them at start: `pi-bridge.ts` imports the library, its three adapters and the catalogue of a kind with `import()` the first time a call or a list of models needs them, keeps what loaded for the run, and tries again at the next need when a load failed. `tests/reachability.test.ts` fails if the library comes to be in the chunk the bridge starts from.

**Only the providers a connection stands for are registered.** The library ships sign-in flows for plans and a legacy provider that borrow another program's client id. None is registered:
`pi-bridge.ts` builds a collection of the connection providers alone, and `tests/reachability.test.ts` bundles what this process builds and fails if the strings of those flows are in it.

**A connection is a kind, and a kind is a row of one table.** The table (`connection-kinds.ts`) says where a hosted service is reached (the person gives no address for it, and one that names another is refused), which of the library's adapters speaks to it, how its models are listed, whether a key is needed and what the person pays by. OpenAI and xAI are spoken in the Responses format, Anthropic in the Messages format, and Gemini, OpenRouter, Ollama and a server the person names in the chat-completions format. Gemini is reached through the OpenAI-compatible endpoint its service documents, because the library's own Gemini adapters refuse a `fetch` they are given, and a request that left by any other way would not take the person's route. Ollama and an OpenAI-compatible server are billed nothing at an address of this computer or a home network, and per request at any other.

**Adding a connection asks the service first.** The service's list of models is the check: a key or an address that is wrong ends the add in the failure kind's fixed words, and the description, the models and then the key are kept only when the list came. A key is trimmed. An Anthropic key that is the sign-in token of a Claude plan is refused before any request and by the bridge at every call, because the library would send it as the Claude Code program.

**Each model carries the limits its service states.** The list says what each service says of a model: Anthropic and Gemini give the context window, the output limit and picture support; OpenRouter gives them for the provider behind the model and says which models take tools; Ollama's own `show` answers give the trained window and the abilities; OpenAI, xAI and a plain compatible server give names only. For those the library's catalogue is asked, and a model it does not know gets 8,192 tokens of context, 4,096 of output (never more than the context) and no claim to call tools or read pictures. Models that do not answer a conversation (embeddings, speech, images) are left out, a list is cut to the 64 `models()` can hold (OpenRouter's tool-calling models first), and the person may name the ids to keep. Ollama lists the window a model was trained for, which can be larger than the one the server loads unless it is started with `OLLAMA_CONTEXT_LENGTH`.

**The lists are asked for again on a schedule, never per call.** A list older than six hours is asked for again at most once an hour while it keeps failing; a service that is down changes nothing, and one that refuses the key now makes the connection ask for a key. A call never makes a list request.

**The service is told the browser's name and nothing of this computer.** The guarded `fetch` takes out the platform, architecture and runtime headers the vendors' client libraries add on their own, so the user agent is `Orivon` alone.

**The key is read per call and handed to nothing else.** It leaves the vault inside the call that needs it, goes into the library's request, and is not kept: a service that refuses it
makes the connection `needs-sign-in`, and the record, the health, the report and the log name no key. A server of this computer that needs none is sent a placeholder, because the library will not
make a request without one.

**A failure is a kind, and the router decides on the kind alone.** The library's error text is read once, by `failure-kinds.ts`, with the status and the first bytes of the service's answer, and
never leaves it: what the router, the health, the record and the Models page see is one of eight fixed words. The router walks on to the next provider only before the first item; after it, the
failure is the answer. A refusal by the model (`content_filter` and the like) is a finished answer that ended `refused`, not a failure.

**Who pays is part of the provider.** A connection is `subscription`, `per-request` or `none` (a server of this computer). The router never moves a call that missed a subscription to a
per-request connection unless the setting `models.fallbackToPerRequest` is on, and it is off until the person turns it on (`../who-pays.ts`).

**A call that ends with no report counts what it could have used, and a service adds to it.** A call cancelled, cut off or failed after the service began, or one whose final value reports no usage, is counted by the router at the request's `maxOutputTokens` (else 8,192), plus the request as input (`../../../standards/meter.ts`), plus what the connection declares in `meterOverhead`, and never less than the last usage item it sent. `pi-bridge.ts` therefore sends the service `maxOutputTokens` or `DEFAULT_OUTPUT_TOKENS`, never the model's own limit, so the count is a bound the service honours; `tests/llm-meter.test.ts` holds the default equal to the module's `boundDefault`. `ADDED_TOKENS` (1,000) is what a service puts into a call that the request does not show: the largest documented is a hosted model's prompt for tools (804 tokens), and the framing of a message or a part is a few tokens that the weight of the request already covers.

**The call record goes with the history and with a site's data.** An entry names the site that asked, so what forgets the person's history forgets the entries of the same span (`HistoryService` tells `forgetCalls` the range it cleared, all of it for Clear browsing data with all history), and what deletes a site's data (the Web3sites delete plan, the site popup's "Delete all data for this site", Settings' site data list) forgets the entries of that site and of the integrations it offers (`forgetCallsOf`). A removed connection takes its own entries with it. History kept for fewer days than the record's age bound does not shorten the record.

**Nothing is kept in a private session.** The connections and the call record are in memory alone, empty at the start, and the vault keeps a key for the run. A private session has none of the
profile's connections, and one the person makes there lasts until it closes. Letting a connection of the profile answer a private window is a switch the person turns on for that connection, and it is not built.
