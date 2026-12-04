# `src/main/standards/`: the modules and decoders this process uses

**What lives here.** The process-wide registry of Standard boundary modules, the decoders compiled into the
browser, and the router that sends a call of a code to the provider that answers it. Plain TypeScript, except
the subsystem that starts them:

| File | What it is |
|---|---|
| `live-registry.ts` | the one registry of the process: it starts with the official modules, each checked against its pinned hash, offers the broker the read side, and installs and removes the modules integrations bring after checking who may define the code |
| `standard-router.ts` | routes a call: the person's order, keyed providers, core-answered codes, depth and deadline, buckets (a page's by principal, the browser's own by the request it serves), and every provider call, a page's by principal and code and the browser's own by internal principal and code, counted until the provider's own work ends; `callInternal` and `streamInternal` for the browser's own code; `forBroker` is the router without them; a function that streams is asked through `stream`, which tries the providers in order until one sends its first item and keeps that one for the rest of the stream |
| `call-rules.ts` | the rules the router keeps for a function the shape language cannot judge, one entry per `module.function`: an argument refused before any provider is asked (the coin type of `NAMES_PAY_0_1.payTo`), the first provider of the call's key that answers alone (its failure ends the call, no other is asked; `registry-providers.ts` keeps a row that cannot answer in the list for it), and an answer rewritten to its canonical text or refused (the account of `payTo`); a refusal and a call that ended at its first provider are counted for the report |
| `stream-session.ts` | one streamed answer's life: the provider's async iterator read one item at a time, every item and the final value checked, and the ends a stream can meet (an idle wait or the whole time running out, a failure, the asker leaving or cancelling); it cuts the provider off with its signal and `return()`, drops what arrives after, and says when the provider's own work has ended, which is what the router counts against the limit of calls in flight |
| `use-metering.ts` | what a call of a metered group costs the holder: `startMetering` opens the holder's ticket with the broker before any provider is asked (a spent budget fails `limit` with the reason `budget` there), and the `MeteredCall` it returns counts the usage the answer reports, else the most the request allowed, once; a stream is counted when it ends, and a cancel or a cut-off counts the bound |
| `budget-rows.ts` | what the pages where the person sees and sets a daily budget are told and may ask: the rows of a holder's metered groups with the words ("12,000 of 200,000 tokens used today", the calls refused) and the bounds, with an empty box on an integration's rows (no limit unless set) and the only change to no limit that main takes, the one change a page's request may name, checked field by field, and the settings over the broker's budgets that Settings, an integration's page and the Uses page of the site-info popup share; and, for a site's panel, the lines of what the site used through each integration that spends a metered group for it ("AI model (respond) through <the integration's name>", against the figure it is held to), the change of that figure (a whole daily budget, never no limit, and only for a group a line is drawn for) and its settings over `through` and `changeThrough` |
| `answering-integrations.ts` | which installed integrations answer the groups a site holds: every provider of the group's module that is an integration and answers the group, once, skipping a group that is metered itself; the principal stays in main and the line is told only its name |
| `site-through-settings.ts` | the site panel's lines wired to this process: the broker, the standards and the module titles, read at each call because they are published after the pages start |
| `provider-work.ts` | the calls the router has under way, in two views: the provider work not yet ended, by principal and code, which the router's limit of calls in flight reads (a caller that stops waiting does not always stop the work, so the work is counted and not the wait), and the calls listed by the principal that made them, which `cancelCallsOf` on the router ends (each answers `closed`, streams included) |
| `router-types.ts` | what the router and its providers are made of, as types: the context a provider is handed, a provider, the table that orders them, the doors into the router and its options |
| `rate-buckets.ts` | the bucket of calls a principal may make on a code, which the router asks once per call |
| `error-marks.ts` | the marks a call's error carries so that a caller can tell what may have been done: an answer of the wrong shape, a provider that crashed, a wait for an address held by earlier transactions |
| `call-tracker.ts` | the calls waiting now, for the status line, and the waits the verifier host reports |
| `connection-levels.ts` | a provider's integration level: Orivon's own level for what the browser ships, the Web3 Score providers' for an installed provider, judged on the `integration` subject, 1 to 4, under its row's identifier (`refresh` asks them, `levelOf` reads what they settled and asks no one), or the level of the provider another works through (`follow`), capped by the provider it reads through (`bound`), or "not rated"; never the provider's own word |
| `standards-service.ts` | the registry, router, tracker, provider book and connection levels together: `ctx.standards` |
| `registry-providers.ts` | the table that puts the person's registry of integrations in charge of the order of the providers: the rows that are on, each answered by the provider bound to it or, for a row that runs in a host of its own, by the provider made once for the declaration the person accepted, with the choice an integration made for its own calls, and the provider a site runs for itself (`scoped`: only to a caller in its scope, only for a code the browser has no provider for); an installed name resolver's `provenance`, in any function of a name-resolution module (read from the registry, so a later names code is covered), is written as its row's name with the proof and block it said, a built-in row keeping its own word; for a code with a function that one provider answers alone (`call-rules.ts`), a row the person has not turned off that cannot answer stays in the list as a stand-in (see Design notes) |
| `integration-provider.ts` | `createIntegrationProvider`: the provider an installed integration that runs in a host of its own answers through. It asks the host's channel, checks the answer against the module's shape and the exactly-one rule, and collapses every failure to `unavailable` before the router sees it (a stream's failed reads and broken items included, which also strike it), except a function of a write section (by its module, or the official table), whose failure is `timeout`: that ends the router's walk, so no later provider is handed bytes the first may have sent, and a call the function declined (`orivonIntegration.refusal`), `invalid` for a read as for a write, which ends the walk and strikes nothing |
| `followed-code.ts` | `followedCodeOf`: the one network code a node reads when its `net` is `[]`; `firstAnswering`: who answers it for the browser now, the cap of the node's level. No Electron |
| `hosted-providers.ts` | `createHostedProviders`: builds the channel hub over the integration host's pool and the factory that makes the provider of an installed row that runs as a page or a component (or of a site's own integration, whose declaration it reads from `ctx.onTheFly`); `hostedChannelsOf` finds the hub for a test build |
| `standards-subsystem.ts` | creates the service at start-up and publishes it; critical |
| `builtin-providers/` | the providers the browser ships: the Web3 Score provider (the page-score lookup), Helios, the Ethereum light client (the reads, and one send of a signed transaction), the ENS resolver for `NAMES_0_1`, `NAMES_0_2` and `NAMES_PAY_0_1` (the records of a `.eth` name and the account it is paid to on a coin, each asked of the verifier host), the IPFS node and the Swarm node, each over the verifier host's requests, the core providers of `CRYPTO_ACCESS_0_1` and of the `fetch` group of `DATA_GATHERING_0_1` (a page's fetch of a record by its address, over the host's walk of the person's rows), the count of how log reads over a range of blocks end, by chain, for the report (`log-reads.ts`), and the curated connection level of what is shipped |
| `answer-form-notes.ts` | counts, for `orivon://report`, each answer a provider gave in a form its standard does not allow, by the code and the function (an installed standard's are not named), never by the value; the router calls it for a built-in provider's answer and `integration-provider.ts` for an installed one's; it counts the same way a call the router refused for an argument, one that ended at the first provider of its key or at a row of the person's list that cannot answer, and an ask a standard's switch refused (`standard-off`) |
| `standard-switch.ts` | a standard's switch as the broker reads it: on while a row that defines it is on or none does, read at every ask; off with no registry |
| `page-words.ts` | the few words a page is told, in fixed sentences: a log query to narrow, a name that cannot be judged, an address held by a request still open, a hash type never signed. The router gives every failure one wording per code and passes on only a `limit` or an `unavailable` whose message is exactly one of these, so a provider's own text, an address or a server never reaches a page |
| `who-pays.ts` | how a provider is paid (`subscription`, `per-request`, `none`) and the one rule the router keeps about it: a call that missed a provider the person pays for with a plan is not moved on to one they pay for request by request, unless the person turned that on |
| `model-providers/` | the connections a person makes to language models: one provider of `LLM_0_1` for each, with its secret in the system keyring, its call record, its health and the library that speaks to the service ([README](model-providers/README.md)) |
| `site-limit/` | the question a site's spent daily limit puts to the person, and what each answer does ([README](site-limit/README.md)) |
| `site-models/` | the person's models as a site is given them: one list in the browser's own ids whichever connections offer a model, an id of the site's own for a model the catalogue does not know, a call routed by the person's order, and no word that names a provider ([README](site-models/README.md)) |
| `claude-code/` | the person's own Claude Code as a provider of `LLM_0_1`: the program found by its header bytes, its login read, started with fixed flags and an allowed environment, and its tool calls bridged to the caller ([README](claude-code/README.md)) |
| `web-fetch/` | the page reader: the provider the browser answers `WEB_FETCH_0_1` with itself, the question before a website is read, the websites the person allowed and the record of what was read ([README](web-fetch/README.md)) |
| `install-agent-reads.ts`, `asker-of.ts` | makes the record of what an AI agent was shown and seats it, with the question asked when the agent composes an address or a reference ([`../agent-floor/README.md`](../agent-floor/README.md)), and names who asks from the registry's rows (the agent that comes with the browser by its own name, any other caller by its declared name and its site); no provider takes part in the rule, so it holds whichever provider answers |
| `install-web-fetch.ts` | makes the page reader of the process, adds its provider as a core one, and gives it the person's route, the resolver of Chromium and the question panel; called by `install-standards.ts` |
| `install-models.ts` | reads the connections the profile kept, makes a provider and a registry row for each, and sends their requests by the browser's own route; called by `install-standards.ts` before the registry is put in charge of the order, and hands back the way to give a site the providers as `site-models/` makes them |
| `models-view.ts`, `models-domain.ts`, `models-runner.ts` | what the Models page of Integrations is told and may ask: the connections as rows in the order `LLM_0_1` asks them (each with its health in fixed words, its calls and tokens today, the models it lists with the efforts each takes and what the person chose, never a key, token, address or content), the `models` internal domain that connects each kind, checks, moves, removes, sets who pays, and keeps the person's choice of a model and an effort per connection (`choose`, `detectAgain`), and the subscriptions that tell the page a connection changed; `models-domain.ts` is plain TypeScript over the services, `models-runner.ts` is the one file that reaches for the process's services and the page publisher |
| `agent-calls.ts` | the model calls the AI agents made, read from the call record and grouped by the kind of connection that answered and the model, with how each ended and the tokens: the part of a bug report that states them |
| `model-readings.ts` | what a bug report says of the model connections: the kinds, counts and fixed words of the services, with the place each has in the order, whether its row is on and whether its key outlives the run |
| `install-claude-code.ts` | makes the Claude connection of this process (the provider and the row appear when the person connected it), ends its sessions when the browser closes, and runs the checks of the program and the login; called by `install-models.ts`, which shares the call record |
| `install-standards.ts` | adds those providers to the service (the crypto-access one and the data-fetch one as core providers, the first listing the cryptocurrencies whose rows are on), binds the three nodes and the ENS resolver to their rows, puts the registry in charge of the order, rates them, gives the connection levels their source for installed providers (the identity the integration is filed under in the person's registry, the ratings from the mixed score client), and publishes `ctx.websiteScore` as a call of `WEB3_SCORE_0_1`, so trust and use share one path |
| `../publish-scan/` | the check before a folder is published, built by `install-standards.ts` over the same verifier requests ([README](../publish-scan/README.md)) |
| `../announce/` | announcing a kept folder and naming it, after that check and the person's yes; `install-standards.ts` builds it and adds `builtin-providers/ipfs-announce.ts` as a core provider ([README](../announce/README.md)) |
| `builtin-decoders.ts` | the decoders compiled into the browser, registered by id; `decodeFacts` answers the facts of a payload under a module's decoder, and `unavailable` for a WebAssembly one; a line that is empty, too long or holds a character that draws as nothing or as a blank is `invalid`, because a decoder spells those out |
| `decoder-runner.ts` | runs a module's decoder: a built-in one here, a WebAssembly one through the decoder host after its hash and limits are checked; also runs a module's decoder vectors |
| `decoder-host/` | the utility process that runs WebAssembly decoders, and its supervisor ([README](decoder-host/README.md)) |

The format, the rules and the official modules are in
[`docs/architecture/standard-boundary-module.md`](../../../docs/architecture/standard-boundary-module.md); the
code that validates and answers questions about a module is in [`../../standards/`](../../standards/).

**Tied to Electron?** Only `standards-subsystem.ts`, `install-standards.ts`, `install-models.ts`, `install-claude-code.ts`, `models-runner.ts` and `hosted-providers.ts`, which publish into the subsystem
context, and the decoder host's process entry and launch (`decoder-host/`). The rest imports `node:crypto` at most and runs under plain vitest. `builtin-providers/` takes the verifier
host's requests and the score lookup as arguments (it imports their types and nothing that opens a connection), so a
test hands it fakes.

**What it depends on.** [`../verifier/verifier-requests.ts`](../verifier/verifier-requests.ts) and
[`../browsing/page-score-lookup.ts`](../browsing/page-score-lookup.ts) for the types `builtin-providers/` is given (and [`../browsing/mixed-score-client.ts`](../browsing/mixed-score-client.ts) for the connection ratings `install-standards.ts` is given),
[`../../protocols/verifier-host/protocol.ts`](../../protocols/verifier-host/protocol.ts) (its reply types and the read limit) and
[`../../protocols/verifier-host/eth-rpc-params.ts`](../../protocols/verifier-host/eth-rpc-params.ts) (the wording of two refusals),
[`../../protocols/ipfs/names.ts`](../../protocols/ipfs/names.ts) (`canonicalCid`), [`../../protocols/ens/coin-types.ts`](../../protocols/ens/coin-types.ts) (the coins a name can be paid on and the account of a coin, `call-rules.ts` only), [`../registry.ts`](../registry.ts) (`publishWebsiteScore`),
[`../../standards/`](../../standards/) (the registry, the official modules, the built-in
decoders, the call context), [`../../broker/policy/`](../../broker/policy/) (codes and principals),
[`../../broker/errors.ts`](../../broker/errors.ts), [`../../broker/use-contracts.ts`](../../broker/use-contracts.ts), [`../../broker/grants/code-grant-storage.ts`](../../broker/grants/code-grant-storage.ts) and [`../consent/daily-budget.ts`](../consent/daily-budget.ts) (the bounds of a daily budget and its words, `budget-rows.ts` only),
[`../verifier/process-supervisor.ts`](../verifier/process-supervisor.ts) (the decoder host's supervisor base), `node:worker_threads` and `node:crypto`,
and [`../integrations/`](../integrations/) for the registry's rows (`registry-providers.ts`) and the ids of the three nodes' rows (`install-standards.ts`) and the names Helios and the ENS resolver share with their rows (`eth-net.ts`, `names.ts`),
[`../diagnostics/problem-hook.ts`](../diagnostics/problem-hook.ts) (`answer-form-notes.ts` notes a refused answer), [`../publish-scan/check-before-publish.ts`](../publish-scan/check-before-publish.ts) (`install-standards.ts` builds the check before a publish), [`../announce/install-announcer.ts`](../announce/install-announcer.ts) (it builds the announcer over the same check),
[`../keyring/`](../keyring/) and [`../route/own-requests.ts`](../route/own-requests.ts) for the secrets and the route of a model call (`model-providers/`, `install-models.ts`),
[`../agent-floor/`](../agent-floor/) for the seat of the floors and of the record of what an AI agent was shown (`hosted-providers.ts`, `install-agent-reads.ts`, `asker-of.ts`),
and [`../integration-host/`](../integration-host/) for a hosted integration's channel (`integration-provider.ts` takes its type, `hosted-providers.ts` builds the hub).

**What `integration-provider.ts` is handed, and what it never hands on.** It is built with `partiesOf`, because the call it forwards serves a caller and a
chain, and only code that holds the router can learn them. It gives the channel the context the call serves; the channel sends the integration the
call's depth and deadline and nothing of the parties, so a provider the browser does not ship learns no more than `ProviderContext` carries.

**What it must never import.** `electron`, except `decoder-host/entry.ts` and `decoder-host/decoder-host-launch.ts` (the utility process and its fork), anything under `src/wallet/` but the pure decoder file of each coin that `builtin-decoders.ts` registers by id
(`src/wallet/btc/btc-decoder.ts`, `src/wallet/eth/eth-decoder.ts`, `src/wallet/nostr/nostr-decoder.ts`), or anything that opens a connection.

**Owner stream.** `broker`.

## Design notes

**The official modules are data, bundled.** They are JSON files imported by `src/standards/official/index.ts`, so
the bundler writes them into the main process's one file and nothing reads them from disk at run time; a unit
test bundles the registry and checks that the modules are inside it. `createLiveRegistry` throws when an official
module differs from its pin, because a changed file that nobody re-pinned is a mistake that should be loud. The
registry is made on first use and nothing calls it yet (this build), so whoever wires it into the main process
creates it at start-up, and a mismatch then stops the start.

**An official code is never replaced.** `install` refuses a module whose code Orivon ships, whoever asks, and
`uninstall` leaves it, and removing any other module follows the rule of installing it: a third party's module can define its own `CODE@definer` and nothing the browser already
means.

**The registry hands out the read side.** The installer holds the whole `LiveRegistry`; the broker and the
router are given `view`, which has no way to install.

**Two doors into the router.** A call that comes through `orivon.use` goes through `call`, which refuses a
browser-only function whoever the principal says it is. The browser's own code calls `callInternal` with a
principal on the internal list, and only `ctx.standards.router` has it. What a broker is given is
`ctx.standards.useRouter`, an object that holds `hasProvider` and `call` and nothing else. A caller of `callInternal` that bounds what it
asks of one provider is handed, through `InternalCallOptions.onWork`, a promise for each provider the call asks that settles when the provider's work
stops counting (it ended, or `USE_LIMITS.maxCallMs` past the call's deadline), because a call the caller stopped waiting for does not stop a provider that hangs.

**A provider is told little.** The context a provider receives holds its depth, its deadline and a signal. The
site, whom the chain serves and the code as the page asked for it stay in the router and the tracker; a provider
that makes a call of its own passes that context as `parent`, and the router finds the rest.

**The browser's own providers are told whom they serve.** `StandardRouter.partiesOf` answers, for a context the
router handed out, the caller and the party of the chain. The nodes need it because what they keep and read is in
the space of the caller, and the score lookup because its caches and its rate are per caller. It is on the router
and not on `forBroker`, and only `install-standards.ts` builds providers with it: a provider the browser does not
ship receives the context alone.

**A routed app's reads of Ethereum, IPFS and Swarm are `unavailable`.** The verifier host carries no installed app's
route, so it would answer them on the direct route and an offchain lookup or a peer would see the address the
tunnel hides. `builtin-providers/environment.ts` (`servedForHost`) refuses them before the host is asked, as the loader
pauses an app's update checks, and `install-standards.ts` says which origins are routed apps. It looks at both parties of the
call: a read an integration makes inside an app's call is refused as the app's own is. A website in a tunnel's
profile is not refused: its reads travel its tunnel.

**An installed node or resolver is asked only for a call its own route can carry.** `hosted-providers.ts` gives the provider of an installed
row the check `network-nodes/serve-check.ts` applies to the browser's own nodes, before the host's channel is asked: a call that serves a
routed app is `unavailable`, and so is one that serves a website on a tunnel (its own, a tab's choice, or a walked name's, `ServedParties.tunnel`)
unless the site that offered the integration leaves by that same tunnel (`RouteHub.kindOf`); the router walks on. A row that
opens no connection of its own (`opensConnection`) is not looked at, and a chain in a tunnel's profile is asked only of providers with `servesTunnel`: [DESIGN.md](DESIGN.md).

**A read follows the route of the party the chain serves.** The providers that ask the host tell it the origin `routeOriginOf` names: the
party of the chain when there is one, else the caller. A resolver that reads IPFS inside a tunnelled site's call is therefore read through
the site's tunnel, never through the route of the resolver's own site. The caller stays the principal whose space the work happens in.

**A refusal of the host is the request's fault or the source's.** `builtin-providers/environment.ts` maps a
refusal to `invalid` (except a log query over its range, which is `limit`, and `feeHistory`, which a light client
cannot answer and a provider with a node can), and a source that could not serve, lied or has no node for the
function to `unavailable`, so the next provider in the person's order is asked. The IPFS provider answers `add`,
`pin`, `unpin` and `pins` the way the node does where it does not keep files: `unavailable`.

**The router never says which provider answered.** A refusal has one wording per code, not the provider's, and
an answer carries no provider. The integration level shown beside a provider is read from `connection-levels.ts`,
which a provider cannot write to.

**Core providers are listed apart.** The provider book keeps the browser's own providers in a list an
integration's provider cannot join, so a coreAnswered code is never routed to an integration whatever order the
person chose.

**The wallet's decoders are registered here, by id.** `builtin-decoders.ts` imports each coin's decoder from its own folder under
`src/wallet/` (`decodeBtc` for `btc-0-1`) and registers it beside the browser's own, so a module's `{ kind: 'builtin', id }` resolves
in every process that builds the set. A wallet decoder is a pure function of the payload; what only the wallet knows (which outputs are
the person's) reaches it through a setting the wallet installs, never through an argument this directory could forge.

**The first resolver of an ending decides where a name is paid, even when it cannot answer.** For a code with a function that one provider answers alone (`NAMES_PAY_0_1.payTo`), `registry-providers.ts` keeps a row the person has not turned off even when it cannot answer, unlike every other code: a row that is revoked, passed over for failing, asking, stopped or without a provider running stays as a stand-in that answers `unavailable` and is never asked anything, so the router's call ends at the first such row and no row below it decides where money goes. Only a row the person turned off is skipped. A revoked row is off but keeps its place, whatever its state, for the reason the list names; one the person also switched off still ends the call until it is removed. A row counts only if it lists the code, so a row for a name system no provider of this code answers must list it for a `payTo` call to end there. The stand-in has its own id, so a call that ended at it never strikes the row, and an integration's own calls never name it: that choice is the person's. The code's question says only the first resolver of an ending answers (`../consent/name-endings.ts`), and `orivon://report` counts each call that ended at one by code and function (`first-cannot-answer`).

**A WebAssembly decoder is never run here.** A third party's decoder is code, so `decodeFacts` answers
`unavailable` for it and `decoder-runner.ts` sends it to the decoder host, a utility process that bounds it by
memory and time. A decoder that could not be run (the host is down, or busy) leaves the confirmation showing
the call without plain facts.

**The registry orders the providers; the book only holds them.** `ProviderBook.govern` puts a table in charge of `providersFor`, so the router
and the consent facts read one order. `registry-providers.ts` is that table: for a module code it walks the registry's rows that are on and
provide it (a profile such as `ETH_NET_0_1_READONLY` belongs to its module, and answers only the groups of that profile: a call for another group skips its row), each answered by the provider `bind` tied to the row's id; a row
that is off, idle or asking answers no call, and a provider bound to a row the registry does not hold stays silent. A provider no row
stands for (the Web3 Score provider) answers after the rows. A row of a namespace or a record type answers only that key. An integration
that named a row for a code in its record is answered by that row alone, and by the person's order again when the row is off or gone.

**A row that keeps failing is left out of the order, and the router says how each call went.** The table is given `skip`, which names a
provider the lifetime manager has struck out (three strikes inside ten minutes, until a call is let through a minute after the last).
A skipped row in an ordered group is not asked; in an exclusive group the built-in beside it answers in its place, or, when there is
none, the code has no provider and the call ends `unavailable`. Because `providersFor` is the table everyone reads, `hasProvider` and the
consent facts see the same order, so an installed integration that uses a code only a failing row answered shows as needing setup. The
router tells whoever `StandardsService.observe` was given which provider answered in the standard's shape and which missed its deadline,
and counts a miss only when the call had at least a second and ended at its deadline, whether the router's timer or the provider's own won.

**Metering is a bracket round the provider call, not a provider's business.** The router opens the ticket after the rate bucket
and before it looks for a provider, so a budget that is spent is refused whether or not anything answers; it counts once the call
settles, whichever provider answered, and a call that falls back to a second provider is still one call. A call that fails before
the provider worked on it (nothing answers, the asker left first) counts nothing; one the provider began and did not finish
(a deadline, an error that is not `unavailable`, the asker leaving mid-call) counts the bound, because the provider may have spent
what it was asked to. A call under way when the budget is crossed finishes: the router never counts ahead of the answer, so the
overshoot is at most the calls in flight at that moment. The count is keyed by the module's code, so a profile of it cannot
multiply the budget, and it is the broker's `use.budgets`, not a router field, that holds the budget and the day's count.

**A provider is told the proof the caller asked for only when it is the browser's own.** `ProviderContext.proof` is `'with'` or `'only'` when the call carries `UseOptions.proof` (only an integration's own calls can: a site's `orivon.use` ignores it) and is never passed on by an integration's adapter, so no integration or site learns it. The core Ethereum node (`builtin-providers/eth-net.ts`) reads it for one thing: for `'with'` it lets the verifier host answer `getLogs` and `getTransaction` from the execution servers, marked unproven, when the light client cannot prove the history; every other caller is answered by what the client proves.

**A chain's lines go to one step, and each provider says them under its own name.** The browser's own code that starts a call for a load or a sheet gives `callInternal` a sink (`InternalCallOptions.progress`); the router puts it on the chain's `CallContext.lines`, and `nested()` carries it into every call made inside the chain, at any depth and through either host. The provider of the first call is handed the sink as it is (`ServedParties.progress`: its lines are the step's own words, under the step's name); the provider of a call made inside it is handed `nestedLines(sink, its own name)`, which writes `<name>: <line>` cut to one line and says nothing of how far along the step is, so the outer provider's step never shows one provider's words as another's. A provider that makes calls inside its own through a channel of its own (an integration) carries the chain's sink as it is in the context those calls are nested from (`ServedParties.lines`), so the name is added once, by whichever router hands out the call, and the outer integration's code is never handed what a nested provider says. A call a page's own `orivon.use` makes, and the chain of any call that was given no sink, has none: nothing a site or an integration asks of another can open a way to the screen that the browser did not open for the chain. The context a provider sees (`ProviderContext`) carries no field for it, since a field there would be a field of the contract.
