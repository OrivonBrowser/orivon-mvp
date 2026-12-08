# `src/main/standards/model-providers/`: the connections a person makes to language models, and the provider of `LLM_0_1` each one is

**What lives here.** One connection is one description (a kind of service, an address, the models it lists, how the person pays), one secret in a vault,
and one `CodeProvider` of `LLM_0_1` registered with the router in the person's order. A call is checked, sent through the library, mapped back into
the items of the code, written in a record that holds no content, and tells the connection's health how it ended.

| File | What it is |
|---|---|
| `model-types.ts` | the shapes of a request, an item and the final value, as `src/standards/official/llm-0-1.json` states them, and the reasoning effort levels |
| `model-choice.ts` | what the person chose for a connection, over the list it offers: the model a call that names none runs, the effort it is asked at, the checks of a change, and the words a report and the page are given (the rules are in `DESIGN.md`) |
| `request-rules.ts` | the one validator of `respond` requests and items, including what the module cannot state (exactly one payload per part and per item); the scripted model of the test integrations keeps a copy held equal by a test |
| `failure-kinds.ts` | the failure kinds (auth, usage-limit, rate-limit, too-large, model-unavailable, timeout, connection, rejected, local-address), the map from what a service said to a kind, and the fixed words of each; a failure is `unavailable` with the kind in `platformCode` |
| `stream-mapping.ts`, `keep-alive.ts` | the library's stream events into items, the total usage and the stop; cuts what is longer than the code allows and ends a refusal as `refused`, not as a failure; and the usage items sent while a model works and has no item to send |
| `guarded-fetch.ts` | the `fetch` the library is given: only the connection's own origin, no redirect, and the status and the first bytes of a refusal kept for the failure map; a request that the hosted road refused for where its server is (`../../route/hosted-road.ts`) is kept as `local`, and the failure kind is `local-address` |
| `pi-bridge.ts` | the one file that imports the library, when a connection is first asked: a provider for each connection through its kind's adapter, the request into the library's conversation, the events out, and its catalogue: limits, which models think and are given their thinking back, and the efforts each takes (`DESIGN.md`) |
| `replay-turns.ts`, `thinking-store.ts` | the hash that finds an assistant turn again and what is kept of it; the bounded, memory-only store of the thinking a model signed (`DESIGN.md`) |
| `model-provider.ts` | `createModelProvider`: the `CodeProvider` of one connection, the model a call runs (named, else the person's choice, else the first listed) and the effort it is asked at, its cancel, deadline, health and record |
| `conversation-key.ts` | the key a service is given in place of a conversation id: an HMAC of the caller and the id under this process's 32 random bytes |
| `connection-kinds.ts` | the kinds of connection (OpenAI, Anthropic, Gemini, xAI, OpenRouter, Ollama, any OpenAI-compatible server, the ChatGPT plan) as one table: address, the library's adapter, how the service lists its models, whether a key or a sign-in is needed, how it is paid |
| `connection.ts`, `connection-store.ts` | the description of a connection, the check of an address against its kind, and the small per-profile file that keeps the descriptions, the models each lists and what the person chose for each |
| `model-lists.ts` | one service's list of models read into the entries of `models()`: the request each kind makes, the response shapes, the limits and the stated default, and the failure kind of a refused list (also the check of a new connection); an answer is read up to 4 MiB, a local server's answer about one model up to 1 MiB, then cancelled and refused |
| `credential-vault.ts` | the secrets, encrypted by the system keyring, as ciphertext in a file of their own |
| `plan-sign-in.ts`, `plan-host-id.ts`, `plan-flow.ts` | the sign-in with ChatGPT: the service's description, client registration, this browser's identity as a key thumbprint, PKCE, the code exchange, the identity token's check, refresh and revocation; and the flow that opens the page in a tab and reads the code from its redirect |
| `plan-sessions.ts` | the sign-in of each plan connection: its tokens in the vault, a current access token, one renewal at a time per connection, and the revocation at removal |
| `plan-fetch.ts`, `plan-request.ts` | the plan's request: a refused access token renewed once and the request repeated, and its body (store off, streamed, none of the fields the route rejects, the instructions not as a `system` item) |
| `plan-output.ts` | the output limit of a request to the plan, kept on the stream because the route takes none: items are passed, shortened where the limit falls or dropped, and a cut call is recorded as the router counts one that ends with no report |
| `plan-connection.ts`, `plan-words.ts` | the plan as a connection (its address, name and models) and the sentences the sign-in and the plan's state are shown with, in one place |
| `call-ledger.ts`, `ledger-file.ts` | the record of calls (caller, connection, model, destination origin, tokens, outcome; the model is an id the connection lists, else `unlisted`), per profile, bounded in size and in age (thirty days, or the person's shorter history retention); and the count of the calls sites made, by outcome, which a report states |
| `model-conditions.ts` | `registerModelConditions`: a connection's row waits for the person when its key is refused or missing and fails when the service fails it, registered with `../../integrations/own-conditions.ts` by the service that holds the connections |
| `model-health.ts` | each connection's state: connected, needs sign-in, usage limit, failing; a spent plan is paused and asked again only at a spacing or when the person asks |
| `model-service.ts` | the connections as one service: add (checked first), refresh, remove, list, choose a model and an effort, each one's registry row, and what a bug report says of them |

The connection to the person's own Claude Code is not a connection of this folder: it has no key, no address and no list a service gives, and lives in [`../claude-code/`](../claude-code/README.md), sharing this folder's failure kinds, record and health.

The wiring tied to Electron is [`../install-models.ts`](../install-models.ts) alone: the route a request leaves by (a hosted service by the hosted road of
[`../../route/install-hosted-roads.ts`](../../route/install-hosted-roads.ts)), the system keyring, the profile folder.

**Tied to Electron?** No file here: each takes the `fetch`, the storage and the places it is given, so a test hands it fakes or a loopback server (`test/integrations/model-server.ts`).

**What it depends on.** [`../standard-router.ts`](../standard-router.ts) (the provider type and the router's context), [`../who-pays.ts`](../who-pays.ts) (how a connection is paid),
[`../../../broker/errors.ts`](../../../broker/errors.ts), [`../../route/hosted-road.ts`](../../route/hosted-road.ts) (the refusal a hosted road raises, read by `guarded-fetch.ts`), [`../../../broker/adapters/atomic-write.ts`](../../../broker/adapters/atomic-write.ts),
[`../../keyring/seed-store.ts`](../../keyring/seed-store.ts) (the storage type and whether a real keyring is behind it),
[`../../../standards/meter.ts`](../../../standards/meter.ts) and the official registry (`plan-output.ts`: the weight of a request, for a call that was cut), [`../../../integrations/registry-edit.ts`](../../../integrations/registry-edit.ts) (the row type), [`../../../protocols/servers/endpoint-mask.ts`](../../../protocols/servers/endpoint-mask.ts)
(which addresses are this computer's or a home network's) and the model library, in `pi-bridge.ts` alone: its core, the three adapters it speaks (chat completions, Responses, Messages) and its catalogues of the models of four services. Also [`../integrations/own-conditions.ts`](../integrations/own-conditions.ts), the registry that draws every row's health and that this folder registers the condition of its rows with.

**What it must never import.** `electron`; the library anywhere but `pi-bridge.ts`; a file that opens a connection of its own. Nothing here makes a request except through the
`fetch` the service is given for a connection, and nothing reads a key from anywhere but the vault.

**Owner stream.** `broker`.

## Design notes

**A hosted service is reached only at a public address.** The person's key and the conversation go to the service the connection names, so the road to a hosted service (`../../route/hosted-road.ts`, which `../install-models.ts` builds for the connections and for the sign-in service of a plan) looks the name up before it sends anything, and refuses a name that leads to this computer or a local network with the key unsent. The address each response came from is judged as well, since the network stack looks the name up again for the request: a response from an address that is not public is cancelled unread. No browser API reports the address a request connects to before its first byte is written, so a name whose answer changes between the lookup and the connection is reached once, with the request, and its answer is not used; what is closed is that nothing of it is believed, shown or kept. A refusal is the failure kind `local-address`, counted by road and reason in the report, and its words never name the address. A server of this computer or a home network is not on this road: the person typed its address.

**Every request goes out by the route the browser chose for its own requests.** A hosted service is asked through `ownFetch`, so the whole browser being on the tunnel carries a model
call too, and a call is never made outside it. A server of this computer or a home network is asked directly at the address the person gave, never through a tunnel (its address means nothing
at the tunnel's far end), by a fetch that dials only localhost, a loopback literal or a private one. The library is given that `fetch` for every call and reads no environment
variable, no file and no stored credential of its own (`guarded-fetch.ts` refuses any other origin and any redirect).

**The library is read when a connection is first asked.** Its vendor SDKs are large, and a browser whose person connected no model, or asked none yet, should not parse them at start: `pi-bridge.ts` imports the library, its three adapters and the catalogue of a kind with `import()` the first time a call or a list of models needs them, keeps what loaded for the run, and tries again at the next need when a load failed. `tests/reachability.test.ts` fails if the library comes to be in the chunk the bridge starts from.

**Only the providers a connection stands for are registered.** The library ships sign-in flows for plans and a legacy provider that borrow another program's client id. None is registered:
`pi-bridge.ts` builds a collection of the connection providers alone, and `tests/reachability.test.ts` bundles what this process builds and fails if the strings of those flows are in it.

**A connection is a kind, and a kind is a row of one table.** The table (`connection-kinds.ts`) says where a hosted service is reached (the person gives no address for it, and one that names another is refused), which of the library's adapters speaks to it, how its models are listed, whether a key is needed and what the person pays by. OpenAI and xAI are spoken in the Responses format, Anthropic in the Messages format, and Gemini, OpenRouter, Ollama and a server the person names in the chat-completions format. Gemini is reached through the OpenAI-compatible endpoint its service documents, because the library's own Gemini adapters refuse a `fetch` they are given, and a request by any other way would not take the person's route. Ollama and an OpenAI-compatible server are billed nothing at an address of this computer or a home network, and per request at any other.

**Adding a connection asks the service first.** The service's list of models is the check: a key or an address that is wrong ends the add in the failure kind's fixed words, and the description, the models and then the key are kept only when the list came. An Anthropic key that is the sign-in token of a Claude plan is refused before any request and by the bridge at every call, because the library would send it as the Claude Code program.

**Each model carries the limits its service states.** The list says what each service says of a model: Anthropic and Gemini give the context window, the output limit and picture support; OpenRouter gives them for the provider behind the model and says which models take tools; Ollama's own `show` answers give the trained window and the abilities; OpenAI, xAI and a plain compatible server give names only. For those the library's catalogue is asked, and a model it does not know gets 8,192 tokens of context, 4,096 of output (never more than the context) and no claim to call tools or read pictures. Models that do not answer a conversation (embeddings, speech, images) are left out, a list is cut to the 64 `models()` can hold (OpenRouter's tool-calling models first), and the person may name the ids to keep. Ollama lists the window a model was trained for, which can be larger than the one the server loads unless it is started with `OLLAMA_CONTEXT_LENGTH`.

**A picture reaches a model that reads pictures, in a user's message and in a tool's result.** `request-rules.ts` allows an image part in both and refuses it for a model whose entry states it reads none (`this model reads no images`) before anything is sent. For a model that reads them, `pi-bridge.ts` gives the library the picture as the image content of the message, beside the text of a tool's result, and the service gets its bytes (`tests/pi-bridge.test.ts`). What a service does with a picture it cannot decode is its own failure, read as any other.

**The lists are asked for again on a schedule, never per call.** A list older than six hours is asked for again at most once an hour while it keeps failing; a service that is down changes nothing, and one that refuses the key makes the connection ask for a key. A call never makes a list request.

**The service is told the browser's name and nothing of this computer.** The guarded `fetch` takes out the platform, architecture and runtime headers the vendors' client libraries add on their own, so the user agent is `Orivon` alone.

**The key is read per call and handed to nothing else.** It leaves the vault inside the call that needs it, goes into the library's request and is not kept: a service that refuses it
makes the connection `needs-sign-in`, and the record, the health, the report and the log name no key. A server of this computer that needs none is sent a placeholder, because the library will not
make a request without one.

**A failure is a kind, and the router decides on the kind alone.** The library's error text is read once, by `failure-kinds.ts`, with the status and the first bytes of the service's answer, and
never leaves it: what the router, the health, the record and the Models page see is one of eight fixed words. The router walks on to the next provider only before the first item; after it, the
failure is the answer. A refusal by the model (`content_filter` and the like) is a finished answer that ended `refused`, not a failure.

**Who pays is part of the provider.** A connection is `subscription`, `per-request` or `none` (a server of this computer). The router never moves a call that missed a subscription to a
per-request connection unless the setting `models.fallbackToPerRequest` is on, and it is off until the person turns it on (`../who-pays.ts`).

**A call that ends with no report counts what it could have used, and a service adds to it.** A call cancelled, cut off or failed after the service began, or one whose final value reports no usage, is counted by the router at the request's `maxOutputTokens` (else 8,192), plus the request as input (`../../../standards/meter.ts`: a picture counts 50,000 whichever message holds it; `../tests/standard-router-llm-meter.test.ts`), plus what the connection declares in `meterOverhead`, and never less than the last usage item it sent. `pi-bridge.ts` therefore sends the service `maxOutputTokens` or `DEFAULT_OUTPUT_TOKENS`, never the model's own limit, so the count is a bound the service honours; `tests/llm-meter.test.ts` holds the default equal to the module's `boundDefault`. `ADDED_TOKENS` (1,000) is what a service puts into a call that the request does not show: the largest documented is a hosted model's prompt for tools (804 tokens).

**A model at work with no item to send keeps the call alive.** A piece of thinking with no words and the arguments of a tool call as they stream are no item, so a long think ends the call `timeout` after the router's 60 s of silence. `mapPiEvents` sends a usage item for them (`keep-alive.ts`), at most one per `KEEP_ALIVE_MS` (5 s, *provisional*), with the count the library gave so far (else none) and never lower than one sent before; a call that sends nothing is ended `timeout` still.

**The plan's route takes no output limit, so the provider keeps it.** `plan-request.ts` removes `max_output_tokens`, so the request's `maxOutputTokens` (else 8,192) cannot reach the service. `plan-output.ts` counts the text, reasoning and tool calls that come back at three bytes to a token (`BYTES_PER_OUTPUT_TOKEN`), passes what fits, shortens the item where the limit falls and drops a tool call that does not fit whole; the stream is then stopped upstream and the call ends as `length`. A stream that ends under the limit keeps the service's own count of tokens. A cut stream is read no further, so the service reports no usage for it: it is recorded as the router counts a call that ends with no report, the request's weight plus `PLAN_ADDED_TOKENS` as input and as output the limit or, when they are more, every byte the service sent (the shortened and the dropped included: a token can be a single byte, so bytes are an upper bound on tokens). `PLAN_ADDED_TOKENS` is the hosted default (1,000): OpenAI states that tool definitions are billed as input and gives no size; a live comparison replaces it.

**The call record names a model only by an id the connection lists.** A request names its model with any string a caller likes, so a call whose model the connection does not list is recorded as `unlisted` and never as the caller wrote it (`model-provider.ts`, and `../claude-code/claude-provider.ts` for the program's aliases); a report that states the model of a call (`../../diagnostics/agent-model-calls.ts`) reads only ids the service listed.

**The call record goes with the history and with a site's data.** An entry names the site that asked, so what forgets the person's history forgets the entries of the same span (`HistoryService` tells `forgetCalls` the range it cleared, all of it for Clear browsing data with all history), and what deletes a site's data (the Web3sites delete plan, the site popup's "Delete all data for this site", Settings' site data list) forgets the entries of that site and of the integrations it offers (`forgetCallsOf`). A removed connection takes its own entries with it. History kept for fewer days than the record's age bound does not shorten the record.

**Nothing is kept in a private session.** The connections and the call record are in memory alone, empty at the start, and the vault keeps a key for the run. A private session has none of the
profile's connections, and one the person makes there lasts until it closes. Letting a connection of the profile answer a private window is a switch the person turns on for that connection, and it is not built.

**The ChatGPT plan signs in with code of this browser's own.** The library ships a sign-in for this plan that presents another program's client id; it is never registered. `plan-sign-in.ts` registers
this browser as the service's dynamic client under an identity made of a key thumbprint (the key is made once and kept in the vault), checks the state and the granted scope, and verifies the identity
token against the service's keys. The plan's tokens are one JSON record in the vault, read only by `plan-sessions.ts`; the record is never shown to the library as a key, and a provider made without the
sessions refuses with the failure `auth`.

**The sign-in takes its code from the tab, and binds no port.** The redirect the service accepts names `127.0.0.1` on port 1455. The page is opened in an ordinary tab of the person's own session in front
(`../../shell/redirect-capture.ts`), and the tab's own navigation to that address is stopped before any request leaves for it: a listener on the port is not needed and none is made. Only the main frame
of the tab that was opened answers; a frame of it that is sent there is stopped and not taken, and another tab is not looked at. The person's own session means a passkey, a single sign-on, a second factor
and a password manager work as on any site, and the page shows its address. A separate profile for the tab gives none of that and protects nothing: the browser only ever sees the code in the address.

**A renewal is one at a time, and a refresh token that is spent ends the sign-in, not the connection.** The refresh token rotates, so two renewals at once would spend it twice. A caller that comes while one
runs waits for it; a request the route refused renews only if no renewal has already replaced the token it was refused with, once. A refresh the service answers as spent writes the record again without
tokens, keeps the client and the account, and the connection is `needs-sign-in` until the person signs in again, which must be as the same account. A service that cannot be reached is a `connection` failure and
costs the sign-in nothing. A rotated token is held in memory until the vault has taken it.

**The route takes less than the library sends.** `plan-request.ts` is the last word on a body sent to the plan's route: the fields it rejects are removed, nothing is stored, the answer streams, a conversation is never
continued by a response id, and instructions go in the `instructions` field. It runs in the library's `onPayload` hook, so it does not depend on the library's own guess about which provider it is talking to.

**A spent plan is left alone, and no reset time is guessed.** The route's usage-limit codes, in the status or as the failed event of a stream, mark the connection `usage-limit`, and a plan that is paused sends
nothing. The route states no time at which the limit lifts, so a request is let through at a spacing of ten minutes, and at once when the person asks. The other codes the route sends for a plan are read as the
kinds the table in `failure-kinds.ts` names: usage it could not check is `connection`; a plan that is not eligible, a user it cannot validate and an unsupported capability or route are `rejected`, since signing in again does not change them.

**A service is given a key of the caller in place of a conversation id.** A caller names its conversation so that a service can reuse what it already read, and the id is the caller's own text: a site chooses it, so a second site can
write the same one, and an id sent as written would give the service a name that site made. `conversation-key.ts` turns the pair of the caller and the id into an HMAC under 32 random bytes made with each provider, and a provider hands the library
that key where it would have handed the id (`model-provider.ts` for a connection, `../claude-code/claude-provider.ts` for the session a conversation belongs to). One caller's conversation has one key on every call, another caller that chose the same
text has another, and the key says neither who asked nor what the id was. Nothing keeps it, so a restart ends the reuse of what a service cached before, and a connection has a key of its own, so two services cannot match their calls. This does not
close what the service's cache tells: it is kept by what the request begins with, so a request that begins as another caller's did is answered faster and reports a cached share of its input while that caller's is still cached (`../site-models/README.md`).

**The models of the plan are the ones this build names.** The route serves `POST /v1/responses` and nothing else, so the account's list cannot be asked for. `plan-connection.ts` names the models; a model
the account lacks is answered as `model-unavailable`. The list is provisional until a live sign-in confirms it (the practice tests name the check).

**One account is one connection, and a sign-in that is not kept is revoked.** A second sign-in as an account that already has a connection is refused and its tokens revoked at the service; a sign-in whose record the vault
could not keep is revoked too. Removing the connection revokes the refresh token at the service before the record is deleted; a service that cannot be reached does not keep the connection listed.

**A bug report names the sign-in state and nothing of what signs in.** The report holds `signed-in`, `signed-out` or `unknown` beside the state and the last failure kind; never a token, a code, the key of this
browser's identity, the client or what was asked.
