# Architecture

[`README.md`](README.md#the-idea-underneath) says what Orivon is. This page says how it is built:
the one part meant to last, how an app's call reaches the operating system, where the code lives,
how an address becomes an app, and the decisions already settled.

## The part meant to last

Apps program against `orivon.*`, written as types in [`src/contracts/`](src/contracts/)
([`ADR-0002`](docs/decisions/ADR-0002-capability-api-is-the-durable-asset.md)). An app calls
`orivon.net.connect({ host, port })`; today a Node `net.Socket` in Electron's main process answers,
and something else could, without the app changing. Everything else is how Orivon works on
Electron today: the code that touches Electron would be rewritten if the engine beneath it changed,
and the decisions around it, such as the broker's policy, would carry over (section Where things
live says which is which). That is a property of the design, not a plan.

So a shortcut in `src/main/` costs a refactor of code tied to Electron, and a shortcut in
`src/contracts/` costs every app ever written for Orivon. A change there merges first, in a pull
request of its own.

## How an app's call reaches the OS

```
  app page   sandboxed renderer, no require. On an allowed app's tab the
     |       shim adds Node's globals and modules, their I/O built on orivon.*
     |  window.orivon.*
     v
  preload    isolated world: contextBridge closures only. The raw port never
     |       reaches the page: handing it over would hand over a socket [T17]
     |  IPC, plus one MessageChannelMain port pair per socket
     v
  broker     main process: manifest, grants, per-origin checks, handle tables.
     |       Its real I/O sits in src/broker/adapters/
     v
  OS         sockets, files, keyring
```

| Channel | Carries |
|---|---|
| `CONTROL_CHANNEL` (`invoke`/`handle`) | every asynchronous call: open, close, read, sign, set options |
| `SYNC_CONTROL_CHANNEL` (`sendSync`) | the page's synchronous, path-based `fs` calls, such as `readFileSync`; never one that holds a handle ([`ADR-0016`](docs/decisions/ADR-0016-synchronous-file-reads-are-permitted.md)) |
| `PORT_CHANNEL` | the broker handing a new socket's port to the preload |
| `MessageChannelMain`, one port pair per socket | the socket's bytes and their flow control |

A socket's bytes get a port of their own because per-message IPC is too slow for torrent-rate
data. Two rules hold from a page to main: never transfer an `ArrayBuffer` over a port, since it
silently never arrives ([electron#34905](https://github.com/electron/electron/issues/34905)), and
give every message that expects a reply a timeout, since this transport fails by silence, not by
error. Copying instead is fast enough: 1134 MB/s was measured over a port, renderer to main.

**A handle is authorised once, when it is acquired**, so a check and its use cannot disagree.
Path-based file calls are confined on each call, and withdrawing a grant revokes its handles
([`handle-contracts.md`](docs/architecture/handle-contracts.md)).

An app's children run in a hidden page of its own origin, whose own preload reaches the same
broker: `spawn` runs a WebAssembly program, `fork` a Web Worker
([`ADR-0046`](docs/decisions/ADR-0046-an-app-s-children-live-until-its-last-page-closes.md),
[`ADR-0040`](docs/decisions/ADR-0040-native-shaped-node-features-run-as-webassembly.md)). Orivon's
own services are integrations, whose pages and components run in hosts that reach the same broker
under the grants their declarations name (section Where things live); the verifier host is the one service that runs in a utility process apart from this path, and a page never
reaches a node's port.

## Where things live

`node scripts/ai/code-map.mjs <words>` finds where a change belongs: every directory and what it is
for, read from the tree. A directory's `README.md` is its map: what is here, what it may depend
on, what it must never import.

| Directory | What it is | Tied to Electron? |
|---|---|---|
| [`src/contracts/`](src/contracts/) | the `orivon.*` surface, as types; imports nothing outside itself (`npm run check:contracts`) | **No: the asset** |
| [`src/broker/`](src/broker/) | the capability broker: pure decisions in `policy/`, grants, handles, tunnel routes, real I/O in `adapters/` | only `transport/` |
| [`src/loader/`](src/loader/) | how an address becomes an app: manifest, fetch, hash, cache, serve | only `electron/` |
| [`src/protocols/`](src/protocols/) | how a name or address becomes a page beyond DNS and HTTP: the registry and the load walk, address forms, the verifying readers and gateway scheduling the packages share, the verifier host, the node library | only `verifier-host/`, `local-node/` |
| [`src/packages/`](src/packages/) | every service the browser ships (the Ethereum light client, ENS and `.og`, IPFS, Swarm, EthFS, web3://, the wallet, the network nodes, search, the Web3 Score provider, the default extensions), one folder each, installed at a profile's first start as an added integration is; not core: core reaches a package through two doors, and a package never imports another | `main/` is; `renderer/` is durable DOM code over the bridge |
| [`src/trust/`](src/trust/) | the Website level | No |
| [`src/telemetry/`](src/telemetry/) | opt-in statistics: consent, accounting, what is sent | mostly no |
| [`src/main/`](src/main/) | the main process: windows, tabs and every browser feature, Chrome extensions included (`extension-platform/`, `extensions/`) | entirely |
| [`src/preload/`](src/preload/) | the privilege boundary, `chrome.*` for extension pages and workers included (`extension-platform/`) | entirely |
| [`src/renderer/`](src/renderer/) | the browser's own UI | entirely |

A new component is labelled the same way, by whether it would outlive a change of the engine beneath
it ([`CLAUDE.md`](CLAUDE.md) Rule 5): the label says where care is worth spending.

**Core holds no service.** A service the browser ships is an integration of one of the types in
[`docs/architecture/integrations.md`](docs/architecture/integrations.md), in a package under `src/packages/`
that the first start of a profile installs through the install an added integration takes. It holds the grants a
website holds, in the one grant ledger, and an integration says whether its answer is proven, which core believes
([`ADR-0252`](docs/decisions/ADR-0252-every-built-in-service-is-an-integration-and-core-holds-none.md)). What
core keeps is the machinery between them: the registry, the standards, the code router, the broker, the
integration host, the name router and the load walk, the Wallet System's generic layers, trust and the Web3
Score, and the pages that draw what integrations declare. AI models, Claude Code, tunnels and swap services are packages. Of a coin, core
reads nothing: the installed Crypto says what a request is and whether an answer is the signature, and the browser sends the bytes the person signed. What core still holds of a service, each planned
to leave, is the AI agent's built-in row and the coin codecs in `src/wallet/`, which only an integration's code is to import;
the ADR lists them, with the files that keep a service's name until the step that moves them, and the service code
no step names yet.

The Node shim is the package [`orivon-shim`](https://github.com/OrivonBrowser/orivon-shim), built
in its own repository, pinned to an exact version
([`ADR-0119`](docs/decisions/ADR-0119-the-node-shim-is-its-own-repository-under-mit-and-orivon-pins-a-version-of-it.md))
and bundled into the page and the hidden child host; its tables of what works live there.
[`vendor/`](vendor/) holds third-party libraries and Orivon's patches to them.

## How an address becomes an app

A page is a website until it has a manifest at `<origin>/.well-known/orivon.json` and the person
allows it. There is no "open as app" action.

**Finding the manifest.** A plain `https` site is asked for it only after its page carries
`<link rel="orivon-manifest">`: probing every server would tell every site "this visitor runs
Orivon". An address the verifier serves (next section) has it read on the first visit, as part of
the content its name proves
([`ADR-0074`](docs/decisions/ADR-0074-a-published-app-is-asked-about-and-checked-before-its-page-is-entered.md)).

**The first visit**
([`ADR-0076`](docs/decisions/ADR-0076-a-first-visit-loads-as-a-website-while-the-app-is-asked-about-and-cached.md),
[`ADR-0085`](docs/decisions/ADR-0085-the-first-visit-question-is-one-panel-of-switches.md)). The
page loads at once as an ordinary website, with no grants and no Node globals, while Orivon
downloads the app's files and asks one question in the tab: the origin first, since any manifest
can claim any name, then a switch for each declared capability, all off. Granting reloads the tab
as the app, its grants held from its first line, and pins the bundle hash, one SHA-256 root over
the manifest and every file, once the download ends
([`ADR-0009`](docs/decisions/ADR-0009-the-bundle-hash-is-an-app-s-content-identity.md)).
The question comes before the app runs because ported code cannot pause mid-request for a popup;
a few powers, such as the camera, screen sharing and a wallet moving value, are also asked at the
moment of use.

Later visits run from the pinned copy, and a moved name or a wider manifest is asked about, never
taken
([`ADR-0056`](docs/decisions/ADR-0056-an-installed-app-at-a-name-moves-only-when-the-person-accepts.md)).

**Where an allowed app runs**
([`ADR-0108`](docs/decisions/ADR-0108-an-allowed-web3-site-runs-where-websites-run-and-its-kept-copy-is-served-there-through-the-verifier.md)).
On an address the verifier serves, in the session a website at that origin runs in, with its
tunnel, site data and extensions, served from the pinned copy; its grants, never its session,
decide what more it may do. An app on any other host, such as a plain `https` one or a loopback
address, keeps a session of its own, *provisionally*, until those hosts are served the same way.

## Names and content addresses

**`.eth` and `.og` names are origins**, `https://<name>.eth` and `https://<name>.og`
([`ADR-0030`](docs/decisions/ADR-0030-a-eth-name-is-an-origin-served-by-a-verifier.md),
[`ADR-0116`](docs/decisions/ADR-0116-a-og-name-opens-from-the-linagee-registry-with-only-records-its-holder-wrote.md),
proposed). The [Helios](https://github.com/a16z/helios) light client, the package `orivon.helios`, proves what a `.eth`
name's record points to ([`ADR-0031`](docs/decisions/ADR-0031-helios-is-the-light-client.md)); the ENS
package reads through it, and an answer is proven when the integration that gave it says so. A `.og`
name is read from the Linagee registry by the `.og` package through the same Ethereum code, and only partly proven
([`src/packages/og/integration/README.md`](src/packages/og/integration/README.md) says which parts). With no
node answering, either name fails as unavailable.

**Content is checked, not trusted.** Every IPFS block and Swarm chunk is hashed against its
address by its package's reader. IPFS is read from Orivon's own node, a package's page, and from public gateways only when the person says yes
([`ADR-0079`](docs/decisions/ADR-0079-ipfs-content-is-read-from-orivons-own-node-by-default.md),
[`ADR-0087`](docs/decisions/ADR-0087-the-nodes-follow-the-tunnel-only-when-the-person-asks-and-no-gateway-is-read-without-the-persons-yes.md)).
No untrusted parser runs in the main process: the readers and the light client run in their packages' sandboxed pages,
and the verifier host, a utility process, serves tabs only bytes that passed, from a loopback TLS server.

**A scheme is shown as itself and served over https**
([`ADR-0038`](docs/decisions/ADR-0038-an-address-scheme-is-shown-as-itself-and-served-over-https.md)):
`ipfs://<cid>/` runs at `https://<cid>.ipfs.orivon/`. A name is shown as `ipfs://<name>` or
`bzz://<name>` once this install has learned where its content lives, and as `https://<name>.eth`
before that.

**The protocols are data.** ENS, `.og`, IPFS (`ipfs://`, `ipns://`), Swarm (`bzz://`), EthFS (`eth://`) and
`web3://` are integrations of their packages, whose declarations name the schemes and top-level domains they
serve, and [`src/protocols/README.md`](src/protocols/README.md) says how the registry reads them. Every scheme shares the `.orivon` suffix and each name's top-level domain is
its own, all routed to the verifier once, at launch, so a scheme added while Orivon runs needs no
route of its own. The schemes `protocol` integrations claim, the browser's own packages' among them, join the
table while the browser runs and leave it when the integration is turned off or removed, and every part
that reads the table (the address bar, links, history, the verifier host) follows it live.

## Settled decisions

Each ADR holds the whole case and the objections already answered.

- **Real desktop apps are the test.** Node.js and Electron apps are ported without being forked, in
  a repository of their own
  ([`ADR-0020`](docs/decisions/ADR-0020-ported-apps-live-in-a-separate-repository.md)), and a gap
  one reaches is fixed here, for every app.
- **An app qualifies by where its code runs, not its language.** WebAssembly runs as in Node; a
  native addon runs only as its WebAssembly build
  ([`ADR-0036`](docs/decisions/ADR-0036-an-app-qualifies-by-running-in-the-node-environment.md),
  [`ADR-0040`](docs/decisions/ADR-0040-native-shaped-node-features-run-as-webassembly.md)).
- **Apps are addressed by URL, never bundled into the browser**
  ([`ADR-0005`](docs/decisions/ADR-0005-apps-are-url-addressed-not-bundled.md)). An allowed app's copy is kept on
  this computer and served at its real origin
  ([`ADR-0007`](docs/decisions/ADR-0007-cached-bundles-served-at-their-own-origin.md)), and its tunnel is
  chosen as a website's is
  ([`ADR-0089`](docs/decisions/ADR-0089-each-website-and-app-picks-its-own-tunnel-and-an-installed-apps-tunnel-is-set-as-a-websites-is.md)).
- **Local-first.** Data stays on this computer, keys are derived on it, and there is no account
  ([`ADR-0003`](docs/decisions/ADR-0003-local-first-storage.md)). The one Orivon server the browser
  contacts takes opt-in statistics and the bug reports a person sends
  ([`outbound-requests.md`](docs/privacy/outbound-requests.md)).
- **Telemetry is a choice on first run**: two equal buttons, nothing sent before the choice, the
  literal messages in Settings ([`ADR-0004`](docs/decisions/ADR-0004-telemetry.md),
  [`ADR-0063`](docs/decisions/ADR-0063-telemetry-v2.md)).
- **Trust is a level with its evidence**
  ([`ADR-0006`](docs/decisions/ADR-0006-trust-indicator-from-observed-behaviour.md),
  [`ADR-0054`](docs/decisions/ADR-0054-a-web3-score-provider-is-any-address-asked-by-hash-bucket.md)).
  Levels 1 and 2 are observed on this computer: does the site meet DDOC
  ([`ADR-0029`](docs/decisions/ADR-0029-sites-publish-their-bundle-hash-tree.md)). Levels 3 and 4
  are the judgement of a Web3 Score provider, Orivon's own unless the person picks another or none,
  asked only about a site observed at Level 2, and by hash bucket, which names a group of sites,
  never the site. A level drops only on evidence against it. A developer-only override's Level 4,
  or the first provider's Level 4 with no provider warning, shows a site's high-risk requests softer
  (amber, no double press), never what the broker allows
  ([`ADR-0156`](docs/decisions/ADR-0156-four-risk-levels-and-softening-by-web3-score.md)).
- **Handles are WHATWG streams**, for real backpressure; the shim rebuilds Node's shapes
  ([`ADR-0008`](docs/decisions/ADR-0008-handles-are-whatwg-streams.md)).

## Not built, on purpose

- **App signing.** Integrity is the pinned bundle hash, plus the hash tree a site may publish
  (DDOC). A publisher key served by the host it is meant to defend against is a field, not a
  defence (`ADR-0005`).
- **Installing unsigned updates.** Unsigned `electron-updater` trusts a hash from the host that
  serves the binary: a standing remote-code-execution channel. Orivon installs only a release whose
  list of packages an offline key signed (`ADR-0299`).
- **Uptime as the success metric.** The metric counts `activeSec`: an app working in the
  background, a node syncing, would meet an "app open" target with nobody there (`ADR-0004`).

## What to read next

| | |
|---|---|
| [`src/contracts/`](src/contracts/) | The product surface, as types |
| [`docs/architecture/capability-api.md`](docs/architecture/capability-api.md) | The specification those files transcribe |
| [`docs/architecture/handle-contracts.md`](docs/architecture/handle-contracts.md) | What each handle does: backpressure, close, errors, revocation |
| [`docs/architecture/security-model.md`](docs/architecture/security-model.md) | The threat model: today authorisation, not containment, with stronger sandboxing expected later ([`SECURITY.md`](SECURITY.md)) |
| [`docs/decisions/`](docs/decisions/) | Every decision and its reasons |
