# `src/main/standards/`: the modules and decoders this process uses

**What lives here.** The process-wide registry of Standard boundary modules, the decoders compiled into the
browser, and the router that sends a call of a code to the provider that answers it. Plain TypeScript, except
the subsystem that starts them:

| File | What it is |
|---|---|
| `earlier-call-record.ts` | deletes, at start, the record of model calls an earlier version kept in the profile, which names the sites that asked |
| `live-registry.ts` | the one registry of the process |
| `standard-router.ts` | routes a call: the person's order, keyed providers, core-answered codes, depth and deadline, buckets (a page's by principal, the browser's own by the request it serves) |
| `router-candidates.ts` | what a function declares and who may answer one call of it, in order |
| `admission.ts` | what a refused call waits for, once |
| `call-rules.ts` | the rules the router keeps for a function the shape language cannot judge, one entry per `module.function` |
| `stream-session.ts` | one streamed answer's life |
| `use-metering.ts` | what a call of a metered group costs the holder |
| `budget-rows.ts` | what the pages where the person sees and sets a daily budget are told and may ask |
| `answering-integrations.ts` | which installed integrations answer the groups a site holds |
| `site-through-settings.ts` | the site panel's lines wired to this process |
| `provider-work.ts` | the calls the router has under way, in two views |
| `router-types.ts` | what the router and its providers are made of, as types |
| `rate-buckets.ts` | the bucket of calls a principal may make on a code, which the router asks once per call |
| `error-marks.ts` | the marks a call's error carries so that a caller can tell what may have been done |
| `call-tracker.ts` | the calls waiting now, for the status line, and the waits the verifier host reports |
| `connection-levels.ts` | a provider's integration level |
| `standards-service.ts` | the registry, router, tracker, provider book and connection levels together: `ctx.standards` |
| `registry-providers.ts` | the table that puts the person's registry of integrations in charge of the order of the providers |
| `integration-provider.ts` | `createIntegrationProvider` |
| `followed-code.ts`, `only-reads.ts` | `followedCodeOf`: the one network code a node with no network kind reads |
| `hosted-partition.ts`, `id-tripwire.ts` | the stamp of the space (`hostedPartitionOf`) and the id (`hostedSiteIdOf`) of the site a hosted call serves, none for the browser's own |
| `hosted-providers.ts` | `createHostedProviders`: builds the channel hub over the host pool and the factory for the provider of an installed row that runs as a page or a component (or of a site's own integration, read from `ctx.onTheFly`) |
| `hosted-wiring.ts` | `hostedWiringOf`: the space stamp, spaces file and salt replacement the providers are wired from |
| `fixture-node.ts`, `fixture-names.ts` | test builds only: the nodes (`ORIVON_TEST_NODE_RPC`) and names (`ORIVON_TEST_ETH_FIXTURES`) a suite lists answer their codes in place of a row (`add(.., { inPlaceOf })`) |
| `serve-check.ts` | `serveRoute`: the host of a hosted integration that answers a call, by the route its parties are on |
| `standards-subsystem.ts` | creates the service at start-up and publishes it; critical |
| `routed-proven-read.ts` | the browser's own read of an Ethereum network through the router, asking for proof |
| `builtin-providers/` | the providers the browser ships |
| `answer-form-notes.ts` | counts, for `orivon://report`, each answer a provider gave in a form its standard does not allow, by the code and the function (an installed standard's are not named), never by the value |
| `standard-switch.ts` | a standard's switch, read at every ask |
| `page-words.ts` | the few words a page is told for a `limit` or an `invalid`, in fixed sentences |
| `failure-words.ts` | the words an `unavailable` says to the asker |
| `confirm-each-call/`, `confirmed-call.ts` | the question a group a standard marks `confirmEachCall` puts to the person before any integration answers a call of its listed functions |
| `site-limit/` | the question a site's spent daily limit puts to the person, and what each answer does ([README](site-limit/README.md)) |
| `site-models/` | the person's models as a site is given them |
| `web-fetch/` | the page reader: the provider the browser answers `WEB_FETCH_0_1` with itself, the question before a website is read, the websites the person allowed and the record of what was read ([README](web-fetch/README.md)) |
| `install-agent-reads.ts`, `asker-of.ts` | makes the record of what an AI agent was shown and seats it |
| `install-web-fetch.ts` | makes the page reader of the process, adds its provider as a core one |
| `install-standards.ts` | adds those providers to the service (the crypto-access one and the data-fetch one as core providers, the first listing the cryptocurrencies whose rows are on), binds the three nodes and the ENS resolver to their rows, puts the registry in charge of the order, rates them, gives the connection levels their source for installed providers (the identity the integration is filed under in the person's registry, the ratings from the mixed score client) |
| `../publish-scan/` | the check before a folder is published, built by `install-standards.ts` over the same verifier requests ([README](../publish-scan/README.md)) |
| `builtin-decoders.ts` | the decoders compiled into the browser, registered by id |
| `decoder-runner.ts` | runs a module's decoder: a built-in one here, a WebAssembly one through the decoder host after its hash and limits are checked |
| `decoder-host/` | the utility process that runs WebAssembly decoders, and its supervisor ([README](decoder-host/README.md)) |

The format, the rules and the official modules are in
[`docs/architecture/standard-boundary-module.md`](../../../docs/architecture/standard-boundary-module.md); the
code that validates and answers questions about a module is in [`../../standards/`](../../standards/).

**Tied to Electron?** Only `standards-subsystem.ts`, `install-standards.ts` and `hosted-providers.ts`, which publish into the subsystem
context, and the decoder host's process entry and launch (`decoder-host/`). The rest imports `node:crypto` at most and runs under plain vitest. `builtin-providers/` takes the verifier
host's requests and the score lookup as arguments (it imports their types and nothing that opens a connection), so a
test hands it fakes.

**What it depends on.** [`../verifier/verifier-requests.ts`](../verifier/verifier-requests.ts) and
[`../browsing/page-score-lookup.ts`](../browsing/page-score-lookup.ts) for the types `builtin-providers/` is given (and `../browsing/mixed-score-client.ts` for the connection ratings `install-standards.ts` is given),
[`../../protocols/verifier-host/protocol.ts`](../../protocols/verifier-host/protocol.ts) (its reply types and the read limit) and
[`pay-accounts.ts`](../../standards/pay-accounts.ts) (the coin types a name can be paid on and the shape of an account of each, `call-rules.ts` only), `../registry.ts` (`publishWebsiteScore`),
[`../../standards/`](../../standards/) (the registry, the official modules, the built-in
decoders, the call context, the one spelling of a content id), [`../../broker/policy/`](../../broker/policy/) (codes and principals),
[`../../broker/errors.ts`](../../broker/errors.ts), [`../../broker/use-contracts.ts`](../../broker/use-contracts.ts), [`../../broker/grants/code-grant-storage.ts`](../../broker/grants/code-grant-storage.ts) and [`../consent/daily-budget.ts`](../consent/daily-budget.ts) (the bounds of a daily budget and its words, `budget-rows.ts` only),
[`../verifier/process-supervisor.ts`](../verifier/process-supervisor.ts) (the decoder host's supervisor base), [`../verifier/test-seam.ts`](../verifier/test-seam.ts) and `packages/preinstalled.ts` (`fixture-node.ts`, for the kinds of stand-in node), `node:worker_threads` and `node:crypto`,
[`../integrations/`](../integrations/) for the registry's rows (`registry-providers.ts`), the ids of the three nodes' rows and the built-ins' descriptions `install-standards.ts` binds providers from, and `../wallet/builtins.ts` for the wallet's provider ids,
`../diagnostics/problem-hook.ts` (`answer-form-notes.ts` notes a refused answer), [`confirm-each-call/install-confirm-each-call.ts`](confirm-each-call/install-confirm-each-call.ts) (`install-standards.ts` builds the book of yes answers),
[`../keyring/`](../keyring/) for the vault the key of a site's model ids is kept in (`site-models/`),
[`../agent-floor/`](../agent-floor/) for the seat of the floors and of the record of what an AI agent was shown (`hosted-providers.ts`, `install-agent-reads.ts`, `asker-of.ts`),
and [`../integration-host/`](../integration-host/) for a hosted integration's channel (`integration-provider.ts` takes its type, `hosted-providers.ts` builds the hub).

**What `integration-provider.ts` is handed, and what it never hands on.** It is built with `partiesOf`, because the call it forwards serves a caller and a
chain, and only code that holds the router can learn them. It gives the channel the context the call serves; the channel sends the integration the
call's depth and deadline and, for a call that serves a site, the opaque stamp of its space (`hosted-partition.ts`), nothing else of the parties.

**What it must never import.** `electron`, except `decoder-host/entry.ts` and `decoder-host/decoder-host-launch.ts` (the utility process and its fork), a coin's reader under `src/wallet/`, or anything that opens a connection.

**Owner stream.** `broker`.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
