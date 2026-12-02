# App compatibility tiers

Referenced by ADR-0002. This is the answer to *"are we integrating each Web3 app separately?"*

The answer is no, but how much you get for free depends on what form the app already
exists in. What Orivon eliminates is writing a *backend* per app and *modifying the
browser* per app. It does not eliminate frontends. Apps that already have a web frontend get
one for free; apps that don't, don't.

| Tier | App's current form | Frontend | Backend | Examples |
|---|---|---|---|---|
| **1** | Already a web app | **reuse as-is** | none needed | Nostr clients (snort, noStrudel, Coracle), DeFi frontends |
| **2** | Electron / Node desktop app | **reuse as-is**, since it is already HTML | swap Node calls for `orivon-node-shim`, plus one small per-app bridge (below) | IPFS Desktop. The hardware-wallet cluster (Ledger Live, Trezor Suite, Frame) is tier 2 in form but blocked on `hid` |
| **3** | Native / JVM / Qt desktop app | **must rewrite** | bundle a supervised helper process | Bisq, Monero GUI, Electrum, Sparrow, Wasabi |
| **4** | Does not exist yet | **must write** | **must write** | torrent streaming in a browser |

**What qualifies an app is the environment its code runs in, not the language it was written
in** ([`ADR-0036`](../decisions/ADR-0036-an-app-qualifies-by-running-in-the-node-environment.md)).
In this build that environment is Node's, as the shim reproduces it. Node runs WebAssembly
natively, and so does an Orivon app's renderer, so a component compiled to WebAssembly from
Rust, C or Go qualifies on the same terms as JavaScript. A native addon does not carry over, and
is replaced per library (section Where WASM fits). Where Orivon's Node environment falls short of real
Node, [`compatibility-matrix.md`](../planning/compatibility-matrix.md) lists the gap, and each
gap is taken case by case.

## What this implies today

**Today's apps are tier 2.** Orivon ports Node.js and Electron desktop apps (FreeTube,
Element, AirGap Vault, ASGARDEX), each its own unmodified frontend plus one bridge file, in
`orivon-ports`. Tier 2 is where the platform is most literal: software that had to be a desktop app
because a web page could not reach the network or the disk.

**Nostr is tier 1.** Orivon injects `window.nostr` (NIP-07) over the wallet's `NOSTR_0_1`, so a Nostr
web client that offers a browser-extension login finds a signer with no extension installed. Whether
each real client accepts it unmodified is not yet measured (`../open-questions.md` C4).

**Mastodon was considered and rejected** (ADR-0001). Its *client* is tier 1, but the system
is not trustless: identity is `@user@instance`, owned by the instance admin, and the feed
comes from a party you must trust. Running the Mastodon *server* in a URL, as `mastodon.eth`
in the public docs implies, is Rails + Postgres, i.e. tier 3, the hardest case. Nostr
dominates it on both axes.

**A torrent app would be tier 4**: the most expensive thing to build, and the thing nobody else
has. It is an idea, not a build step; `../planning/torrent-app.md` keeps what is known.
Reuse is available even there: `webtorrent-desktop` is MIT-licensed Electron with a working
player UI whose components can be lifted.

**Bisq is tier 3** and is a later direction (`../roadmap.md`). Its UI is JavaFX, so nothing is reusable: it needs
both a new frontend *and* a bundled JVM, for an app used episodically rather than daily.

> **A fourth path for tier 3, parked:**
> [`../planning/container-apps-opportunity.md`](../planning/container-apps-opportunity.md).
> Run the app unmodified inside a Linux container and stream its windows into a tab, so tier 3
> costs an image build instead of a rewrite. It would also reach the tier-2 wallet cluster that
> waits on `hid` (below). Not built, unverified, and it reopens `subprocess`. But the
> "must rewrite" column above is not the only option, and that document says what it would cost.

**What tier 2 actually reaches today.** Ledger Live, Trezor Suite and Frame are
**hardware-wallet applications requiring `hid`/USB**, which `capability-api.md` excludes
entirely, for every tier. The apps ported today are the examples; the wallet cluster
waits on `hid`, a capability not built yet.

**"Swap Node calls for the shim" understates the shim's real surface.** Running `webtorrent` in a
sandboxed renderer needs `Buffer`, `stream`, `events`, `crypto`, `path`, `os` and `process`
polyfills alongside the capability-backed `net`/`dgram`/`fs`, plus an HTTP client for trackers
and web seeds, since a renderer's `fetch` is CORS-bound. The capability-backed part is the small
part. Telling developers it is one import is the same category of dishonesty the trust indicator
exists to prevent.

## Tier 2 needs one small file per app

An Electron app is really two programs: a **web page** you see, and a **helper** that does what a
web page is not allowed to do, like opening network sockets or writing files. The page asks the
helper for favours over a private channel the app invented for itself, usually `window.<something>`.

Orivon takes the helper's place. The page does not know that. It still calls
`window.ftElectron.chooseDefaultFolder()`, or whatever names that app picked, and if nothing
answers it stops on its first line.

So every ported tier-2 app ships **one small file** that answers those calls and passes them on to
`orivon.*`. It belongs with the app, never in `src/`. Ports live in the `orivon-ports`
repository, one directory per app, alongside the harness that builds and serves them.

**It cannot be written once for all apps.** The names are each app's own inventions, with no
standard behind them. Only that app's own source says what `chooseDefaultFolder` was meant to do.

**It stays small.** Most calls are not missing powers. In the one measured port
(`orivon-ports`'s `apps/freetube/`), of 34 calls: 7 the browser already does itself, 19 are
answered inertly because there is no second program left to talk to, 5 are refused by design,
2 use `orivon.fs`, and 1 needs `orivon.web.context`.

**Three ways to make it smaller**, cheapest first:

1. Declare the file in the manifest, instead of injecting a `<script>` tag into the app's HTML.
2. Cover more of the `electron` module in [`src/shim-electron/`](https://github.com/OrivonBrowser/orivon-shim/tree/main/src/shim-electron/).
   Whatever the shim covers, the per-app file does not have to.
3. Record the calls at runtime behind a `Proxy` and generate the stub, leaving only the
   judgement calls to a person.

**What stays manual.** Anywhere an Orivon capability is deliberately shaped differently from the
Electron one. A picked folder resolves to a handle and never to a host path, so an app that builds
a path string and writes to it has to be re-shaped by hand, not translated.

## The genericity test

The torrent and Nostr apps must be built using only the public capability API, with no
privileged shortcuts and no special-casing inside the shell. If they cannot be, the API is not
generic and that is discovered in week 2 rather than month 6. They are the API's first
consumers and its validation suite.

The measurable claim: app #3 should cost dramatically less than app #1. If it does not,
the design has failed.

## Where WASM fits

**Inside an app, today.** WebAssembly an app calls from its own JavaScript runs in its renderer,
with no host of Orivon's: the served CSP allows it, and `test/app-loading/e2e-served-csp.test.ts` proves it.
It reaches the network and disk the way the app's JavaScript does, through `orivon.*` and the
grants the app holds. AirGap Vault signs in it, Element's encryption is bundled as it, and most of
ASGARDEX's largest chunk is WebAssembly. A library that exists only as a native addon often has a
WebAssembly build (`sql.js` for `better-sqlite3`), which is the usual substitute.

**Not as a way to reach tier 3.** Those apps would need full recompilation plus threads plus a
GUI toolkit, so WebAssembly does not turn a Qt or JVM app into a tier-2 app.

**A standalone WASI program, inside the app's tab.** WebAssembly that imports WASI instead of
calling JavaScript runs against a host in the Node shim ([`src/shim/wasi/`](https://github.com/OrivonBrowser/orivon-shim/tree/main/src/shim/wasi/)), reached through
Node's `wasi` module: each file call it makes is an `orivon.fs` call under the app's grants, so it
gains nothing the app's JavaScript lacks (ADR-0040). A preview1 program reaches files; a WASI 0.2
component, which `spawn` runs from the jco output a port ships beside it ([`src/shim/wasi-p2/`](https://github.com/OrivonBrowser/orivon-shim/tree/main/src/shim/wasi-p2/)),
also opens sockets through `orivon.net`. The same shape is what native modules and child processes
become for a ported app: an addon's WebAssembly build, a WASI program or component for `spawn`, a
Web Worker for `fork`. Native machine code never runs for an app.

**Not a sandbox.** This layer authorises; it does not contain. WebAssembly grows inside it, and a
switch to a WebAssembly runtime is a possible future option, not a plan.

## Licensing caution

Tier 1 and tier 2 reuse means shipping or endorsing third-party code. Licences must be
checked per app before anything is pre-cached or recommended: several Nostr clients are
AGPL, which has real implications for how they are distributed alongside Orivon.
