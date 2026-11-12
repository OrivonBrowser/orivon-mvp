# Architecture

[`README.md`](README.md#the-idea-underneath) says what Orivon is and what an Electron app means
here. This document covers what it does not: how a capability call actually travels, which parts
of the codebase are meant to survive, and which decisions are already settled.

## What is tied to Electron, and what is not

Almost all of this is tied to Electron: the shell, the preload, the renderer chrome, the Node
shim. Each is how Orivon works today, and each would be rewritten if the foundation
underneath changed.

One thing would not, and that is the interface apps program against, in
[`src/contracts/`](src/contracts/). An app calls `orivon.net.connect({ host, port })`; today
that is a Node `net.Socket` in an Electron main process, and the interface is shaped so it could
be something else later without any app already written having to change.

That is a property of the design, not a plan. Stronger sandboxing is expected later, and WASI and
WebAssembly are explored inside the layer that runs apps today
([`docs/roadmap.md`](docs/roadmap.md)).

The practical rule that follows: a shortcut in `src/main/` costs a refactor of code tied to
Electron. A shortcut in `src/contracts/` costs every app ever written for Orivon. Spend your care
accordingly.

## How a capability call reaches the OS

```
  app page  (renderer process, sandboxed: no Node, no require)
      |
      |  window.orivon.*            the durable interface -> src/contracts/
      v
  preload  (isolated world)          contextBridge closures ONLY.
      |                              The raw MessagePortMain never crosses
      |  IPC  +  MessageChannelMain  into the page. Handing it over would be
      |                              handing over a raw socket.  [T17]
      v
  broker  (main process)             AUTHORISATION: manifest, grants,
      |                              per-origin enforcement, handle tables
      v
  OS  (sockets, filesystem, keychain)
```

There are three transports on purpose, because per-message IPC is far too slow for torrent-rate
data:

| Transport | Carries |
|---|---|
| `CONTROL_CHANNEL` (Electron IPC, `invoke`/`handle`) | every control method: open, close, read, sign, set options |
| `SYNC_CONTROL_CHANNEL` (Electron IPC, `sendSync`) | `fs.readFileSync` and nothing else ([`ADR-0016`](docs/decisions/ADR-0016-synchronous-file-reads-are-permitted.md)) |
| `MessageChannelMain` (one port pair per handle) | bytes only |

Detail in [`src/broker/transport/README.md`](src/broker/transport/README.md) and
[`src/preload/README.md`](src/preload/README.md).

**Capability is checked once, at acquisition.** `connect()` either returns a handle or it does
not; later operations just reference the handle. That avoids re-authorising every call, and it
avoids the TOCTOU race where a check and its use disagree.

## Where things live

The third column answers one question: if the engine beneath Orivon changed, would this code
have to be rewritten? It is a measure of where care is worth spending.

| Directory | What | Tied to Electron? |
|---|---|---|
| [`src/contracts/`](src/contracts/) | The `orivon.*` interface, types only | **No. This is the asset.** It imports nothing, by enforced rule |
| [`src/broker/policy/`](src/broker/policy/) | Pure decision functions: capability matching, path confinement, origin derivation | **No.** No Electron, no I/O, portable anywhere |
| [`src/broker/`](src/broker/) | Grants, prompts, session partitions, handle tables | Partly: the decisions are portable, the OS plumbing relies on Electron |
| [`src/standards/`](src/standards/) | The format of a Standard boundary module and the checks a module must pass: the bounded type language, the risk floors, validation | **No.** Pure data and decisions, imports only `src/contracts/` and `src/broker/policy/` |
| [`src/integrations/`](src/integrations/) | The registry of a profile's integrations (entries, group kinds, defaults, private-window switch), the record of what a person accepted for each, health, and the check that no integration needs one that needs it | **No.** Pure data and decisions, imports only `src/contracts/`, `src/broker/policy/` and `src/standards/` |
| [`src/wallet/`](src/wallet/) | The three wallet layers over the integration registry (Account, Crypto, Address list), the path grammar they share, and the triage that picks an account, a list and an address for each calling site | **No.** Pure data and decisions, imports only `src/contracts/`, `src/integrations/` and the code grammar of `src/broker/policy/` |
| [`src/payments/`](src/payments/) | The route planner for a payment: the legs facilitators offer for an asset pair and an amount, how they compose into routes, a route's weakest-leg score, the rules a person sets per payment type, and the ranking | **No.** Pure data and decisions over injected quoters, imports only `src/wallet/`'s pure modules |
| [`src/main/`](src/main/) | Window, tabs, consent dialogs, permissions, app install, subsystem registry | **Entirely** |
| [`src/protocols/esplora/`](src/protocols/esplora/) | The client of the Esplora explorer API (mempool.space, blockstream.info): reads that fail over, a broadcast sent once | **No** |
| [`src/main/network-nodes/`](src/main/network-nodes/) | The built-in network nodes the main process runs under their own route identity: the Bitcoin node over Esplora, the THORChain node over THORNode and the Lightning node over Boltz, each labelled Connection L1 | **Partly:** only `main-nodes.ts` touches Electron |
| [`src/main/network-nodes/`](src/main/network-nodes/) | The built-in network nodes the main process runs under their own route identity: the Bitcoin node over Esplora, labelled Connection L1, and the Chainlink prices that read the ether and bitcoin dollar feeds through the person's Ethereum node, labelled with that node's level | **Partly:** only `main-nodes.ts` touches Electron |
| [`src/main/standards/`](src/main/standards/) | The registry of Standard boundary modules this process uses (the official ones, and those integrations bring) and the decoders compiled into the browser, by id | **Partly:** the registry and the decoders are plain TypeScript; only where they are wired into the main process relies on Electron |
| [`src/main/dashboard/`](src/main/dashboard/) | Which page a new tab opens: Orivon's own, or the dashboard an integration offers, served from the files the person accepted in a sealed session of its own; and `INTEGRATION_LIST_0_1`, the list of what is installed | **Partly:** the choice, the service, the question and the list are plain TypeScript; the session relies on Electron |
| [`src/main/integration-host/`](src/main/integration-host/) | The sealed hidden host of one hosted integration declaration: its session, which serves only the integration's own pinned bundle and lets nothing leave, and its offscreen view | **Partly:** the handler, the seal's decision and the partition name are plain TypeScript; the session, the view and the request hooks rely on Electron |
| [`src/libraries/`](src/libraries/) | What names a shared library: the grammar of its id (`lib.<name>@<semver>`) and the reference (`id`, `version`, `sha256`) that names one copy of it | **No.** Pure data and decisions, imports only `src/contracts/` |
| [`src/main/libraries/`](src/main/libraries/) | The shared copies of libraries on this computer, one file for each hash, and what the Libraries list of `orivon://settings/integrations` shows of them; a private session starts none | **Partly:** the store is plain TypeScript over Node files; only the subsystem that publishes it relies on Electron |
| [`src/main/integrations/`](src/main/integrations/) | The registry of this process (the built-ins and the integrations the person installed, in their order), what they accepted for each, and what a private session is given of both | **Partly:** the stores and the service are plain TypeScript over Node files; only the subsystem that publishes the registry relies on Electron |
| [`src/main/wallet/`](src/main/wallet/) | The built-in Account's keystore (recovery phrases sealed by the OS keyring), its creation at a profile's first start, its health, the Account that asks the signer process to sign, the supervisor of that process and the local signing log | **Partly:** the keystore, the first start, the health, the Account and the log are plain TypeScript over Node files, an injected keyring and an injected signer; only the subsystem and the launch of the signer process rely on Electron (`safeStorage`, `utilityProcess`) |
| [`src/main/payments/`](src/main/payments/) | The facilitators a payment is planned over (the rows of the payment type that are on, in the person's order), what the person holds, and the executors that sign and send a confirmed route's legs as `internal:payments` | **Mostly not:** plain TypeScript over injected ports (the router's internal door, the light client's proven read, the wallet's balance reader); only the subsystem reads the process |
| [`src/protocols/account-signer/`](src/protocols/account-signer/) | The utility process that holds the built-in Account's seeds and signs, with no network: its messages, its seal and the service that derives a key for one call | **Disposable:** only `entry.ts` uses a utility process's parent port; the rest is plain TypeScript |
| [`src/main/site-storage/`](src/main/site-storage/) | A hidden document of a site's own origin, so that origin's local storage, IndexedDB and cookies can be read and written in the session its tab uses | **Entirely**: an offscreen `WebContentsView` and Electron sessions |
| [`src/main/web3site-data/`](src/main/web3site-data/) | Acting on what a Web3site keeps on this computer: opening its files folder, and deleting its files, browser storage, permissions and offline copy | **Partly:** the delete plan, the busy check, the files-folder path and the domain are plain TypeScript; only `web3site-data-runner.ts` imports Electron (sessions, shell, the web contents that show a site) |
| [`src/preload/`](src/preload/) | The privilege boundary | **Entirely.** "preload" is an Electron concept |
| [`src/loader/`](src/loader/) | Manifest discovery, fetch, cache, hash-pinning, the site's published hash tree, the update decision | Partly: the update decision is pure policy; fetching and serving the cache are Electron-specific machinery |
| [`src/shim/`](src/shim/) | Node's `net`/`dgram`/`fs` over `orivon.*` | **Entirely.** A compatibility layer over `orivon.*` |
| [`src/renderer/`](src/renderer/) | Browser chrome UI | **Entirely** |
| [`src/protocols/`](src/protocols/) | The one function every protocol registers through, the address rule (`ipfs://<cid>` shown, `https://<cid>.ipfs.orivon` served), and the registry that orders providers | **No.** Pure data and decisions |
| [`src/protocols/resolution/`](src/protocols/resolution/) | The name-resolver and data-gatherer interfaces | **No.** Pure types and decisions |
| [`src/protocols/ens/`](src/protocols/ens/) | ENS: proving a `.eth` name's contenthash, over any EIP-1193 provider | **No** |
| [`src/protocols/ipfs/`](src/protocols/ipfs/) | IPFS: `ipfs://` and `ipns://` addresses, and loading content from Orivon's own node or trustless gateways, every block hashed against its CID | **No** |
| [`src/protocols/verifier-host/`](src/protocols/verifier-host/) | The utility process that runs every protocol's providers, including the light client, and serves their pages on loopback | **Entirely**: an Electron utility process, reaching the network through Electron's `net` (one narrow, gated exception: `dns-fallback.ts`'s direct connection to a gateway a resolver appears to be lying about) |
| [`src/protocols/nym-tunnel/`](src/protocols/nym-tunnel/) | The utility process that runs Nym's mixnet client (WebAssembly, pinned by hash) and offers it to the tunnel for apps as a SOCKS5 server on loopback, one tunnel per app, its only network being `https` and `wss` to public addresses | **Entirely**: an Electron utility process |
| [`src/main/standards/decoder-host/`](src/main/standards/decoder-host/) | The utility process that runs a third party's WebAssembly decoder (no imports, a memory capped at 256 pages, 250 ms per decode, a worker thread each) so it never runs in the main process | **Entirely**: an Electron utility process |
| [`src/protocols/links/`](src/protocols/links/) | Strict parsers for `bitcoin:` (BIP-321) and `nostr:` (NIP-21) links, which the external-link gate applies before it offers either scheme | **No.** Pure functions of a string |
| [`src/protocols/local-node/`](src/protocols/local-node/) | The utility process that runs a node of Orivon's own (WebAssembly) behind a network and a directory it is handed, and serves its API on loopback; one entry runs any kind of node | **Entirely**: an Electron utility process (its WASI host, `src/shim/wasi-p2/`, is durable) |
| [`src/protocols/swarm-node/`](src/protocols/swarm-node/) | Orivon's own Swarm light node, as a kind of local node: its arguments and config, and the peers that make it ready | **No** |
| [`src/protocols/ipfs-node/`](src/protocols/ipfs-node/) | Orivon's own IPFS node, as a kind of local node: its arguments, the routing choice, and its health-check readiness | **No** |
| [`test/apps/`](test/apps/) | The apps this repository's own test suite serves: the e2e fixture and an Orivon-native demo. Ported third-party apps live in `orivon-ports` | **No.** They touch only `orivon.*`, exactly like a third-party app |
| [`vendor/`](vendor/) | Third-party source kept in its upstream shape, each with an `UPSTREAM.md` listing Orivon's patches: electron-browser-shell's Chrome-extension libraries (`ADR-0043`) and Firefox's `declarativeNetRequest` matcher (`ADR-0051`). `nym-smolmix/` holds no source, only the patch and build notes for Nym's WebAssembly mixnet client, which is built outside the app and published as `resources/nym-tunnel/` | The extension libraries **entirely**; the matcher **no**, it is plain JavaScript; the Nym module **no**, it is WebAssembly |
| [`spike/`](spike/) | Week-0 evidence. **Historical, not live code** | n/a |

Every directory carries a `README.md` saying what it depends on and what it must never import.
Those are the actual boundaries; this table is the summary.

## How a URL becomes an app

A normal page stays a normal page. An origin becomes an app when a manifest is found at
`/.well-known/orivon.json`, automatically, as part of loading the page, never as a separate step
the user takes. Its declared files are fetched, hashed and cached automatically and silently; no
consent is asked at that point.

Consent is asked **once**, as soon as the manifest is read, for the app's whole declared
capability set, in a single dialog. It is not deferred to first use: ported code that has never
heard of Orivon cannot pause mid-request for a popup, and a denial answered while a person is
still reading a dialog looks, to that code, identical to a capability that does not exist at
all. So a first visit never runs the app with a half-answered question: the page loads at once
as an ordinary website, with no grants and no Node globals, while the app is cached beside the
dialog, and the tab reloads as the app, with its grants held from its first line, when the
person allows it. Every later visit is unaffected, because the grant is already held by the
time the app runs.

**The manifest is never probed automatically.** An unsolicited request to every origin you visit
is an active, attributable *"this visitor runs Orivon"* signal, sent from a privacy-branded
browser to an audience that reads its own traffic. Discovery is a
`<link rel="orivon-manifest">` hint in HTML already delivered; nothing is fetched from a page
that never included it.

**A `.eth` name is an origin like any other**, `https://<name>.eth`
([`ADR-0030`](docs/decisions/ADR-0030-a-eth-name-is-an-origin-served-by-a-verifier.md)). A light
client proves what the name points to, the content comes from IPFS with every block hashed
against its CID, and a verifier on loopback serves only bytes that passed. From there the page is
an ordinary one: the same hint, the same one dialog, the same pin, which also records the CID. The
address bar and every other surface that shows an origin show it as `ipfs://<name>`, since the
content it loads is always IPFS content in this build
([`ADR-0038`](docs/decisions/ADR-0038-an-address-scheme-is-shown-as-itself-and-served-over-https.md));
typing or linking either `ipfs://<name>` or `ipns://<name>` opens the name's own
`https://<name>.eth` origin, unchanged.

**An `ipfs://` or `ipns://` address is shown as itself and served over HTTPS**
([`ADR-0038`](docs/decisions/ADR-0038-an-address-scheme-is-shown-as-itself-and-served-over-https.md)).
The address bar and every consent surface read `ipfs://<cid>/`; the page runs at
`https://<cid>.ipfs.orivon/`, an ordinary https origin the same verifier serves. Every address
scheme shares the `.orivon` suffix, routed once at launch. Registering a protocol while Orivon runs
is not part of this build; the shared suffix is what would let one route with no restart. Each protocol is registered through one function over data the shell can read
([`src/protocols/README.md`](src/protocols/README.md) says how to add one).

**An allowed app runs where a website at its address runs**
([`ADR-0108`](docs/decisions/ADR-0108-an-allowed-web3-site-runs-where-websites-run-and-its-kept-copy-is-served-there-through-the-verifier.md)).
When the verifier's server answers its host, the shell serves the app's kept copy to the shared session
through that server, so the session, the tunnel setting, the person's site data and the extensions treat the
app as the website it is, with one copy of an extension and one set of its data. What the page may do beyond a
website is decided by the grants held for its origin, never by the session. An app on a host the server does
not answer (a plain https host, a loopback address) keeps a session of its own, as does one whose route is
not the shared session's (*provisional*, until the shared session sends the app as its own route does).

**The grant prompt is origin-first.** Any origin can serve a manifest, and the `name` in it is
self-asserted, so the origin is the largest and primary element and the app's claimed name is
visibly subordinate. There is no separate "open as app" action anywhere in the browser: a
Web3site is not a category a user converts a website into, it is the URL.

## The design choices

All nine below are settled. The line given here is the sharpest reason, not the whole case; if
you disagree with one, the ADR is where the objections are already answered.

**What gets built, and what outlasts it**

- **There is no flagship app; real desktop apps are the test.** Existing Node.js and Electron
  apps are ported to run from a URL without being forked, in a repository of their own
  ([`ADR-0020`](docs/decisions/ADR-0020-ported-apps-live-in-a-separate-repository.md)), and a
  gap one of them finds is fixed here for every app. The torrent flagship of
  [`ADR-0001`](docs/decisions/ADR-0001-flagship-app-bittorrent-streaming.md) is withdrawn and
  kept as an idea.
- **An app qualifies by the environment its code runs in, not its language.** WebAssembly runs
  in an app as it runs in Node, so a component compiled to it qualifies like JavaScript; a native
  addon does not carry over
  ([`ADR-0036`](docs/decisions/ADR-0036-an-app-qualifies-by-running-in-the-node-environment.md)).
- **The capability API is the durable asset.** The engine beneath it may change. Stronger
  sandboxing of untrusted code is expected later, and a switch to a WebAssembly runtime is a
  possible option, not a plan ([`ADR-0002`](docs/decisions/ADR-0002-capability-api-is-the-durable-asset.md)).

**How an app reaches you**

- **Apps are addressed by URL and cached, never bundled or installed.** No review and no
  gatekeeper. It also forces the hard problem to be solved rather than avoided
  ([`ADR-0005`](docs/decisions/ADR-0005-apps-are-url-addressed-not-bundled.md)).
- **A cached bundle keeps its real origin.** Serving it from a synthetic origin would break the
  web's own security model
  ([`ADR-0007`](docs/decisions/ADR-0007-cached-bundles-served-at-their-own-origin.md)).
- **A kept app behaves as a website does.** Keeping an app only stores it on this computer; its
  tunnel switch, popup and permissions are a website's. A difference needs a reason in the copy
  being local (its own session, update offers) or in a security boundary
  ([`ADR-0089`](docs/decisions/ADR-0089-each-website-and-app-picks-its-own-tunnel-and-an-installed-apps-tunnel-is-set-as-a-websites-is.md)).

**What you are told, and what is kept**

- **Local-first storage; no Orivon server holds user data.** Per-origin isolation, keys derived
  on the machine. There is no account to breach because there is no account. The only servers of
  ours are the endpoint for opt-in statistics and bug reports and static hosting of first-party
  app bundles ([`ADR-0003`](docs/decisions/ADR-0003-local-first-storage.md)).
- **Telemetry is an explicit choice on first run.** The metric requires measurement; the first
  screen asks with two equal buttons, nothing preselected, nothing sent before you choose, and
  Settings shows the literal messages ([`ADR-0004`](docs/decisions/ADR-0004-telemetry.md),
  [`ADR-0063`](docs/decisions/ADR-0063-telemetry-v2.md)).
- **Trust is shown as a level with its evidence, never as a bare grade.** The address bar's Web3
  Score shield and the Web3 Score page it opens lead with the canonical Website level, coloured
  red/orange/yellow/green, and a mark at the pill's right end names it: Web2 (Level 1), Web2.5
  (Levels 2-3) or Web3 (Level 4), or a gray Web? for a Level 2 site no provider has judged yet. Level 1 or 2 is what the machine
  observed: whether the site meets DDOC. A level a loaded site earned stays while Orivon cannot look
  again (offline, a tunnel down, a provider unreachable); only evidence against it, a file that fails its
  check, a moved name or a provider's lower answer, lowers it. Level 3 and above are the judgement of the provider the
  person chose (any address Orivon opens, asked by hash bucket so a request never names the site),
  named, shown grey `?` when it has not judged, and kept apart from what was observed; a
  developer-only override can preview one, always named as an override. That override's Level 4,
  or the first provider's Level 4 with no provider warning, shows a site's high-risk requests softer (amber,
  no double press), never what the broker allows. The evidence sits under the level,
  never behind it
  ([`ADR-0006`](docs/decisions/ADR-0006-trust-indicator-from-observed-behaviour.md),
  [`ADR-TBD`](docs/decisions/ADR-TBD-four-risk-levels-and-softening-by-web3-score.md),
  [`ADR-0054`](docs/decisions/ADR-0054-a-web3-score-provider-is-any-address-asked-by-hash-bucket.md)).

**How the API behaves**

- **Handles are WHATWG streams; Node's shapes live in the shim.** Streams give real
  backpressure. An `EventEmitter` has no way to say "not yet"
  ([`ADR-0008`](docs/decisions/ADR-0008-handles-are-whatwg-streams.md)).

## Three things people keep re-proposing

Each was considered and decided against, and each gets suggested again by someone who assumes it
was simply overlooked.

- **App signing, not built.** With one publisher it is capability-identical to no signing,
  nothing specified the mechanism, and it would have put a red UNSIGNED badge beside
  *"connect to any computer on the internet"* in every first-party app's prompt. Integrity is hash-pinning,
  and a site can publish its bundle hash tree, which the Web3 Score page compares with the pin
  (DDOC, `ADR-0029`).
- **Auto-install of unsigned updates, not built.** Unsigned `electron-updater` verifies a hash
  fetched from the same host that serves the binary, which is a standing remote-code-execution
  channel and weaker than what is demanded of third-party apps. Today Orivon checks and notifies;
  installing a signed update is expected next ([`docs/roadmap.md`](docs/roadmap.md)).
- **`activeSec` rather than uptime**, in the success metric. Not a cut, but the same kind of
  call: some apps do their work in the background, a node syncing or a client seeding, so
  measuring "app open" would let someone who started one and walked away hit the target on day
  one. This makes the target harder, which is the point.

## Two facts that are expensive to rediscover

Both were found by measurement, and both contradict what you would
reasonably assume.

**1. Transferable `ArrayBuffer`s renderer → main silently never arrive.**
[electron#34905](https://github.com/electron/electron/issues/34905) reproduces, and it is worse
than reported: the message does not throw, does not corrupt, and never arrives at all, at every
size tested. Two rules follow: *never transfer on this path*, and *every reply-carrying message
needs a timeout, because this transport fails by silence rather than by error.* The first spike
run hung on exactly this.

Structured clone is the only mechanism available, and it is plenty: 1134 MB/s renderer → main
measured, against the 1-5 MB/s that 1080p streaming needs.

**2. A naive webtorrent renderer bundle is WebRTC-only.** Its `browser` field maps `net`,
`bittorrent-dht`, `ut_pex` and `utp` to `false`. Left alone you get Brave parity, which is
precisely what running a torrent client in Orivon would exist to beat. The fix is per-module
resolution overrides in `electron.vite.config.ts`.

## What to read next

| | |
|---|---|
| [`src/contracts/`](src/contracts/) | The product surface, in fourteen files |
| [`docs/architecture/capability-api.md`](docs/architecture/capability-api.md) | The specification those files transcribe |
| [`docs/architecture/handle-contracts.md`](docs/architecture/handle-contracts.md) | What each handle does: backpressure, close semantics, errors, revocation |
| [`docs/architecture/security-model.md`](docs/architecture/security-model.md) | The threat model. Today's model is authorisation, not containment; stronger sandboxing is expected later; see [`SECURITY.md`](SECURITY.md) |
| [`docs/development/parallel-work.md`](docs/development/parallel-work.md) | How several people work here at once |
