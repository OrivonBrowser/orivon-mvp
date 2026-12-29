# Integration hosting: what a hosted integration is handed

An integration answers the browser from one of three hosts: a hidden page of its own origin, a script the
browser runs as a Worker of a page of its own, or a WebAssembly component the browser runs inside that
origin's hidden host (`hosting` in [`integrations.md`](integrations.md), section Hosting shapes). This page defines what each is handed
to answer with. The page-hosted surface is written as types in
[`src/contracts/integration-host.ts`](../../src/contracts/integration-host.ts) and the component's in
[`resources/wit/orivon-integration.wit`](../../resources/wit/orivon-integration.wit); both transcribe this page, and where
they disagree this page wins.

Neither surface needs anything Electron supplies: a page, a message channel and WebAssembly are the
web platform's, so an engine beneath Orivon without Electron can host both
([`ADR-0002`](../decisions/ADR-0002-capability-api-is-the-durable-asset.md)).

## The host

One sealed hidden host exists for each hosted declaration: an offscreen view that is never attached to a window, in a session
of its own. The session is named by the declaration, `persist:integration-<32 hex>` where the hex is the first 128 bits of the SHA-256 of
`<origin>#<declarationId>` (in memory, as `integration-<32 hex>`, for a loopback or plain-http origin, which lives until the
browser quits). The name is a folder under `Partitions/`, and 32 digits keep the deepest file the engine makes below it, in Cache
Storage, under Windows' 260-character path limit on a profile folder of up to 70 characters, where the whole 64 would not. A site that offers a resolver and a node has two hosts, so the two share no storage, service worker, message
channel or process, and each is replaceable and removable on its own. The origin's bundle stays one: it is pinned when the
integration is added, and each host of the origin reads it, read-only, at the hash the person accepted. A site's own integration
(`onTheFly`) has a host and a session of its own in the same way, `integration-otf-<32 hex>` in memory in every window, cleared each
time the host ends, and serves the verified files of the page that asked rather than the pinned bundle.

A host:

- **Serves only the integration's own bundle.** The handler is built from that pin each time the host starts and checks the pin's
  hash against the accepted one; any other pin, a changed file or a missing pin denies every request. It is given no reach, no grant
  and no policy of its own, so the page's policy names no host and a request for any other origin is refused, a host the site is
  granted included. It is never the site's own pinned copy, and it never falls through to a session of the site's.
- **Is sealed at the session.** One listener, registered through the web-request owner ahead of the route guard, cancels every
  WebSocket and every request whose origin is not the integration's own; `data:` and `blob:` pass, and plain http passes only for
  an integration offered from a plain-http origin, which the same handler answers.
- **Cannot leave by what the handler and the seal never see.** The session is pointed at a port nothing listens on with the
  loopback bypass taken away, checked with `resolveProxy` before the first load, so a preconnect, WebRTC over TCP or a lookup
  reaches nothing, the verifier and the local nodes included. WebRTC is limited to proxied UDP, so with the discard proxy it reaches nothing, the spellchecker is off with its dictionary
  address on the same dead port, and a service worker's script is refused.
- **Shows nothing and asks nothing.** Navigation away, popups, dialogs (`print()` included, by the sandbox every answer carries, which also drops the page's opener policy, so a host is never cross-origin isolated), downloads, every permission and every device are refused, except what an installed Account holds a grant for (a USB device it was approved, and the camera for its panel alone: see Panels).
- **Is never attributed to a site the person browses.** Its session is no site's session, so the site's grants and the control
  channel never reach it, and the shell's own windows, history, zoom and shortcuts never see its view.
- **Starts empty.** Removing the integration ends its host and clears every kind of data its session holds, so a later integration
  at the same origin and declaration inherits nothing.

A page-hosted integration is the document of its `entry`; a component runs in a Worker started from a document of its own, never
from another declaration's. Each document holds exactly one channel, which the browser binds to its declaration's principal: who is
speaking is the port a message arrived on, never the message or the frame's origin. The channel is the only thing a document has that a
site's page has not. The network is the browser's alone: a declaration that declares a socket kind reaches it through the browser's socket path
(`net`), under the integration's own route and held to the patterns it was granted, and never from the host's session.

Which hosts run, and when:

- **In the background, or on demand.** A declaration the person gave Background execution is started when the browser starts,
  once the standards' providers exist, with or without a tab of its site, and runs until the browser quits or it is switched off. Any other host starts
  when something asks for it and sleeps once it goes unused; the next call starts it afresh. How long it is kept is read from its
  declaration, never from who it is (`idleMsFor`): one minute (`SHORT_IDLE_MS`) when a start has nothing to win back (no
  `capabilities` at all, not a tunnel, no `runner`, no `panel`), ten (`IDLE_MS`) otherwise. A host answering a call is in use however
  long the call takes, and the time counts from the end of its last answer; a stream is a call until it ends. A host that stops is
  started again on the supervisor's backoff, one second doubling to a minute.
- **Quits with the last window.** A host is an offscreen view, not a window, so it keeps nothing alive: closing the last window
  ends the browser and every host with it, with no tray and no resident process. Where the browser stays resident (macOS outside a
  private session), the hosts stay up with it ([`ADR-0171`](../decisions/ADR-0171-background-execution-and-integration-lifetime.md)).
- **A host may be lent something once.** A package that must carry a one-time move into its principal's storage lends its host an offer (files and sealed texts) under `/.orivon-offer/` in the host's own session; the page imports it and says what it holds, and only then does the package let go of the originals. A text that changes while the page runs (a switch of the person's) is lent as values instead, which the same door answers as they stand at each ask and the page's word never ends ([`DESIGN.md`](../../src/main/integration-host/DESIGN.md) of the integration host).
- **No limit on hosts, and sleep only under memory pressure.** However many integrations are installed, a host starts on its first
  call (or with the browser, with Background execution) and a start is never refused for room: a machine with more memory runs more
  of them. Every ten seconds the browser reads the machine's free memory (`os.freemem()` on Linux and Windows, which is the kernel's
  available memory with its cache; `process.availableMemory()` on macOS, which counts inactive and purgeable pages, where `os.freemem()`
  reads low on a healthy machine). Below a line, provisionally a tenth of the machine's memory, it puts one host to sleep: the
  on-demand host used longest ago. The next check does it again while memory is still short, and stops once it is above the line.
  Never put to sleep: a host that runs in the background, a tunnel carrying open connections, a host whose panel is open. A host in the
  middle of answering a call is not told apart, so under real pressure it can be the one chosen. A host that sleeps starts again on its
  next call with its storage kept. `orivon://report` lists each host's kind, whether it runs in the background, its source and its state,
  and the last host put to sleep with the free memory and the line at that moment.
- **Failing is a record, and a router rule.** Three strikes inside ten minutes (a missed deadline, a reply that is not the shape
  the standard defines, a stop the supervisor had to undo) make an integration failing, and a clean answer clears them. The router
  leaves a failing integration out of the order for a minute after its last strike and then lets one call through, leaving it out for
  every other call until that one ends. Calls that were in flight when a node stalled count as one missed deadline, and a refusal that
  came well before the deadline counts for nothing. Missed deadlines that one caller alone saw (a site can ask
  what cannot be answered in time) leave the integration out for that caller only, until another caller or the browser misses one too. A call that has no deadline, which a function of an Account may, never counts as a
  missed one, whatever code it ends in. A host that struck out is started again when its strikes age out if its
  integration has Background execution, and a background host that did not start is tried again each minute. Switching Background
  execution off ends the host that ran under it. In an ordered
  group the next row answers; in an exclusive group the built-in does, or the call ends `unavailable`. The Health view and a card
  group in the Available networks popup say which integration and why; nothing is announced.
- **Not an open page.** A host is no tab of its site: the Web3sites panel does not call a site open because an integration it
  offers runs in the background, so Delete, Export's storage copy and Import still go ahead.
- **Ended before anything else is removed.** Removing an integration stops its host and does not restart it, waits for the host to
  exit, clears its session, and only then releases its grants, its record and the files it ran from.
- **Gone when switched off.** An integration whose every row is off, by the person's switch or by Orivon's list, has its host put
  to sleep at once, whether or not it has Background execution, and is not started again while it is off. Its session keeps what
  the host stored and its grants stay: off is not removal. A request the host sends before it has exited is answered `denied`.
  Switching a row on starts a Background host again at once, also after the browser restarted with the row off; any other starts
  at its next call. A private session reads the rows and the list when it starts, so a host running there stays until that
  session ends unless the row is switched off in that window.
- **In a private window,** only what the person allowed there. A private session hosts the installed integrations they allowed in
  private windows, from copies, in sessions kept in the private directory that go with it, and starts each with empty storage.

## A Worker of a shared page

A declaration hosted as `worker` ([`integrations.md`](integrations.md), Hosting shapes) has no view of its own. It runs as a dedicated
Worker of a page of the browser's, beside other such Workers, so several hosts share one renderer process. Its `entry` is a classic
script of the bundle. Everything above about which hosts run, sleep, strikes, removal and switching off holds for it: ending a host
ends its Worker, and the page goes with its last one.

**Who shares a process** is who the code is from, what it does and the route it leaves by, and all three must be equal:

- **Who.** The packets this build carries count as one, and only when the bundle hash the person's record accepted is the hash of a
  packet the build carries for that origin. Anything else is its origin. Never a publisher account, since a name can pass to somebody
  without the agreement of the people who added it, and never an id, a name or a manifest's word.
- **What.** A Crypto, a link scheme, a payment and an address list are apart from the types that read the network, so what a person
  signs is never built beside code that parses it.
- **Route.** An instance on a tunnel's route never shares a process with one on another route.

The test of an install or an update, and a host a site runs for itself, are alone. A process that dies ends every member with its exit
code, and each is started again as any host is. When the process of one group dies twice within ten minutes, for the rest of the run
each member of it runs in a process of its own, so the one at fault fails alone.

**The page.** An offscreen view in a session in memory, sealed as a host's is, named by the group. Its one origin is
`https://shared.integrations.invalid`, which the session answers itself: a blank document, the bootstrap `/worker.js`, and each
member's pinned files under `/m/<key>/`, where the key is random and the files are gone when the member leaves. Everything else is
`404`. The document and every Worker carry `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'`. The page runs
no script of anybody's; its preload starts and ends Workers on main's word, answers each word once it is done, and passes on whether
each Worker came up, why it failed and the warnings it wrote, bounded as a page host's console is. A page that leaves a word unanswered
for thirty seconds is ended whole, so an integration that was switched off is known to have stopped, and a stuck page is never taken for a
fault of the member it was asked to start. A member counts as up once its script has run, as a page host does once its document has
loaded: only then does the time it has to provide its codes begin. The session is in memory until the browser quits; no script of a member reaches its storage.

**Inside the Worker.** Before the script runs, the bootstrap takes the host's channel, stands `self.orivonIntegration` and takes off
the global scope and its prototypes the network (`fetch`, `XMLHttpRequest`, `WebSocket`, `WebSocketStream`, `WebTransport`,
`EventSource`, `RTCPeerConnection`), storage (`indexedDB`, `caches`, `cookieStore`, `navigator.storage`, `.storageBuckets`, the file
system entries), the ways to another member (`BroadcastChannel`, `Worker`, `SharedWorker`, `navigator.locks`, `.serviceWorker`), devices
(`navigator.gpu`, `.usb`, `.hid`, `.serial`), the badge of the app's icon, `Notification`, `close` and `postMessage`: every member starts and ends through the event loop of
the one page, so none may fill it, and what a script writes to its console is bounded inside its Worker. If any of them cannot be taken, the script is not run. It runs
with `importScripts`, which is taken off afterwards. A script that throws is logged and the host is up, as a page's is. `provide`, `use`,
`refusal`, `limit`, `unavailable`, `condition` and `onForget` are a page's. There is no `net`, `router`, `provideTunnel` or `agent`, and
`secrets` answers `unavailable`.

## Panels

A hosted integration may draw a page of its own inside the browser's window, such as the runner of a network node (`runner` in its
declaration). A panel is never a tab and never its site's page. It is a view attached over the window,
in the session of the integration's own host, loading a page of the pinned bundle that the host's handler answers. It therefore has
the host's seal (the integration's origin only, the discard proxy, no permission, no device, no download; an installed Account's panel is the one exception, below) and its storage, and it
reaches the hosted document of the same declaration through a `BroadcastChannel`, which is not a new surface. It has no
`window.orivonIntegration`, cannot navigate or open a window, and is not counted as an open page of its site. Only the browser draws
the frame around it and decides where the panel goes; a placement that is not whole pixels inside the window, or smaller than 64
pixels on a side, hides the panel. `createPanelView` in `src/main/integration-host/panel-view.ts` is the one place a panel is made.

An AI agent's panel (`panel` in its declaration) is made the same way and placed by the side panel instead of by a sheet: the
side panel owns the view's bounds, below its own header and the frame it draws for the agent. Each window's panel is another view
in the one host's session, so a second window starts no second host, and closing a panel ends only that view. Stop and the AI agent
switch close every panel of the agent's principal, answer its calls in flight `closed` and put its host to sleep.

### The node runner

A network node that declares a `runner` page, a path in its bundle, shows a Node runner section on its page in the Integrations tab with
Open node runner. The button opens a sheet over that tab. The sheet is the browser's: the node's name and "Node runner", whether its host
runs, and a Close button. The runner page is a panel laid over the sheet's body, in the session of the node's own declaration, so it hears
the node's hosted document on a `BroadcastChannel` and asks it to pause or resume. The runner page decides
what it shows (sync progress, peers, disk use) and the browser decides nothing about it but where it sits: the sheet reports where its body
is, main works out the rectangle and the panel host validates it. Opening the sheet starts the host if it does not run (not one the supervisor gave up on, which the sheet reports as failing), and while the sheet
shows, the host is marked busy to the pool and the lifetime manager, so neither the idle timer nor a full pool takes it from a person who is watching it. A
node with Background execution runs with or without the sheet, and the sheet says so. Closing the sheet closes the panel and does
not stop the host. A node that is removed or has no `runner` offers no sheet, and an open sheet closes when the node's record changes
to one without it.
A node that runs as a component has no page to show: its host answers only the component's checked files, so a page of the bundle cannot
be loaded in its session. When it declares a background instance it still has a Node runner section, and its sheet is the status line alone
("Running in the background", or "Failing" with the reason) over the words "This node runs as a component and has no page of its own". A
component without a background instance offers no runner. A short window shrinks the sheet down to 320 pixels high; a window too short for
a usable body hides the page and the sheet asks for a larger window. The sheet closes when the tab it covers navigates.

### An Account's panel and the camera

An installed Account may declare the camera (`capabilities.media.camera` in its declaration, a grant of the ledger under its principal that
the install question shows as a row of its own). A panel that an Account's sheet shows (a signature's, or the Account's setup) may then
open the camera with `getUserMedia({ video })`, and only from that panel: the Account's hidden host holds the same grant and is still
refused, because there is no sheet to say the camera is on. No question is asked when it opens, because the grant the person gave at
install is the consent. The session answers a camera request or check yes only when all of these hold at that moment, each read again
at every question and never remembered from an earlier one:

- the session is an installed Account's and the ledger holds its `media.camera` grant now;
- the question comes from the top frame of a panel that the sheet has placed and shows, so a frame inside the panel, a panel the
  sheet has hidden or closed, and the hidden host are refused;
- the request asks for video alone: any audio, the screen or an empty request refuses the whole request; and
- the origin still leaves the Account a panel (it holds nothing an Account's origin may not).

The band above the panel reads "Shown by <Account>" and, from the moment the browser answers the panel's camera request until the panel
is closed or hidden, "Shown by <Account>, camera on". The words come from main, never from the panel's page, so the page cannot
draw them away or forge them, and the camera words are a separate element that a long Account name cannot cut off. A panel the sheet
hides while the camera is on is ended, so the line never says the camera is off while a track runs. The grant going from the ledger closes an
open panel and ends the host, as it does for the USB grant, and a private window's copy of an Account holds neither. A request made before the sheet
has placed the panel is refused: a panel asks on a press of its own or asks again.

### Sharing resources

A network node that seeds, relays or provides storage or bandwidth to the network says so with the `share` group of its code
([`standard-boundary-module.md`](standard-boundary-module.md) section Sharing resources). The install question shows it as a fixed line of its own,
"Shares your bandwidth and storage with the network", separate from the rows for the codes it answers. It is not a switch: nothing in the
browser tells a node to stop sharing, so the line says what the node does.

### Answering the browser's own calls

A code only the browser calls is `browserOnly` in its module ([`standard-boundary-module.md`](standard-boundary-module.md)). A network node whose module is of kind `network-node` may provide
one, and no other type may provide a code that is browser-only unless the browser itself calls it on that type (an Account, a payment, a protocol).
A site never reaches the code, whoever answers it: its ask reads as one for a code nothing defines, so an installed node is asked by the browser's
own payments, by an integration the person allowed where the module is `openToIntegrations`, and by nothing else. A node that provides one is asked for a grant of its own, `browser-calls`, "Answers your browser's own payments".
It is required, shown in the install question and on the integration's page, and asked again in an update that adds a browser-only code the
person did not accept. Its risk is a payment integration's, raised to the highest group of the codes it covers (*provisional*, as every type's
row is), and its second line is what the modules of those codes say the node learns. Any network node with such a code gets the same grant;
nothing in the browser names a code or a package. The node is a row among the providers of its code, so it answers where the person's order puts it.

## The page-hosted API

`window.orivonIntegration` exists in the host document of a `page` integration only. It is absent in every other document: an ordinary tab, a Web3site's own page, a
dashboard, an extension page. A page that finds it in any of those has found a defect.

| Member | Present | What it does |
|---|---|---|
| `version` | always | `0` |
| `provide(code, implementation, { atOnce }?)` | always | Answers a code the entry declares; `atOnce` says how many calls the integration answers side by side |
| `use` | always | `orivon.use`, on the integration's own grants |
| `condition(id, words?)` | always | Says, in the integration's own words, that something it depends on has gone wrong or is well again; never throws |
| `report(facts, detail?)` | always | Says what a bug report states of the integration under its name; never throws |
| `refusal(reason, words?)` | always | Makes the error a function throws to decline a call on purpose: the asker reads `'invalid'`, with `<the integration's name>: <words>` when it gave words, and the router's walk ends; `reason` is for the log |
| `limit(reason, words?)` | always | Makes the error a function throws when the call reaches a bound the integration keeps for its asker, as a space that is full: the asker reads `'limit'`, with `<the integration's name>: <words>` when it gave words, and the router's walk ends; `reason` is for the log |
| `unavailable(words)` | always | Makes the error a function throws to fail in its own words: the asker reads `'unavailable'` (`'timeout'` for a function that writes) with `<the integration's name>: <words>`, the words cleaned as a report's are, and the bare code when they are empty once cleaned |
| `unsent(words)` | always | Makes the error a function that writes throws when its write sent nothing and kept nothing: the asker reads `'unavailable'`, not `'timeout'`, with `<the integration's name>: <words>` (the words cleaned as `unavailable`'s are), and the router's walk ends there: no other provider is handed the write |
| `secrets` | page hosts, and an Account's panel as `orivonPanel.secrets` | `available`, `encrypt`, `decrypt` of `orivon.secrets`, under the integration's own principal and `secrets` grant; a private window opens what the principal sealed in the profile and seals nothing |
| `net` | types that reach the network | `connect`, `connectSecure`, `lookup`, with the checks and errors of `orivon.net` |
| `native` | a declaration that names `capabilities.native` | `connect` to a program the person installed, and its lines (`OrivonNative` in `integration-host-native.ts`). |
| `provideTunnel(open, datagrams?)` | `tunnel` entries | Registers the openers the browser calls to carry its traffic; `datagrams` only where the entry's `kinds` hold `udp` |
| `agent.plan(steps)` | `ai-agent` entries | Declares the calls the agent intends before one that asks the person; resolves once the person has said Go ahead |
| `agent.mode()` | `ai-agent` entries | The mode the person has put the agent in now (`manual`, `edits`, `plan` or `auto`), read-only: it can change between calls, and nothing in the page sets it |

**Providing a code.** `provide` takes the code and an object of functions, named as the standard's module names
them. It is called once per declared code: a code in the entry's `codes` or, for a type without `codes` (a
`name-resolution` that lists none included), the code its type answers (`NAMES_0_1` for `name-resolution`, keyed by its
`namespaces`, and likewise for the others the module registry maps). A `tunnel` entry provides no code and uses `provideTunnel`. It throws `'invalid'` for a code the entry does not declare, for
a second call on a code, for a name the module does not define and for a group the module marks `coreAnswered`: the core answers those itself, so an
integration implements only the groups it provides. An object may leave out whole groups of a declared code, and a call of a function of a group it left out is answered `'unavailable'` without being sent, so the router goes on to the next provider, a write included. An object that gives some functions of a group and not all of them provides nothing of the code: the browser refuses the code whole and says which functions are missing. A call arriving before `provide` has run for its
code is answered `'unavailable'`, and the router goes on to the next provider in the person's order.

**How many calls it is handed at once.** Eight, over all its codes, unless a `provide` says another number: `{ atOnce }`, a whole number from 1 to 48 (anything
else throws `'invalid'`), the largest given when several do. The browser keeps the other calls, oldest first, while their deadlines run on. A call that serves a page the
person opened is never kept back, so an integration that answers calls one after the other and claims more makes that page wait behind that many calls.

**What a function receives.** The context first, then the standard's positional arguments, already
checked against the module's shape:

```ts
(context: { depth: number; deadlineAt: number; signal: AbortSignal; use: OrivonUse; progress: (detail: string, fraction?: number) => void; prove: (block?: number) => void; proof?: 'with' | 'only' }, ...args) => result
```

`depth` is 1 for a call a site or the browser made and one more for each call made inside it. `deadlineAt` is `Infinity` when the function declares no deadline, as a function of an Account may: the call then has no time limit, and `deadlineAt` is never passed to a timer. Apart from `progress` and `prove`, which carry words and a mark out and nothing in, and `proof`, which says what the caller asked of the proof and is there only when it asked, this is everything the router hands any provider (`ProviderContext`). The integration is told neither
the site, nor whom the chain serves, nor the code as the asker wrote it, so it learns what its own call
carries and nothing of what the person browses. The browser checks the result against the shape the
module defines before the asker sees it. A function that throws is answered `'unavailable'`, and so is a failure a component returns, of any kind, but for a function that writes (one of a group its standard's module places in a write section), which is answered `'timeout'` for every failure, since the write may have left and the next provider must not be handed the same bytes, and `'timeout'` ends the router's walk, unless the function threw the error `unsent` made, which says its write sent and kept nothing: that one is answered `'unavailable'` with its words and the walk ends there (below). `'invalid'`, `'timeout'` and `'limit'` otherwise come only from the browser's own checks, `'invalid'` from a refusal and `'limit'` from `limit` (below). Each of the three ends the router's walk; it walks on to the next provider after `'unavailable'` alone. A provider can never pass a `'denied'` off as the asker's revoked grant. The adapters that host a provider collapse its errors this way before they reach the router. Beneath the adapter the channel carries the code the function threw (the kind a component returned, for a component), as one of `OrivonError`'s spellings and `'unavailable'` for anything else, so the vectors the browser runs at install read a function's `'invalid'` or `'limit'` as it reported it, while an asker reads the browser's own words for each code unless the function gave words for the asker (`unavailable(words)`, and the second argument of `refusal` and `limit`, below). The message of the error a function threw, and the `reason` of a `refusal` or a `limit`, travel beside the code, as a bounded text, to the browser's debugging log, where a developer reads why a call failed; the same line names a `use` that came back null and says whether the grant is not held or nothing answers the code. They are never part of what the asker is answered.

**Functions that stream.** A function whose standard declares a stream returns an async iterable instead of a value, such as an
async generator: each value it yields is an item and the value it returns is the final value. The browser reads it one item at a
time and checks each item and the final value against the shapes the standard declares. `context.signal` fires when the asker
cancels, when the stream waits too long for an item or runs too long in all, or when an item or the final value is refused, and
the browser then calls the iterator's `return()` and drops what it sends after. A function that throws before its first item, with any code, is
answered `'unavailable'`, so the router walks to the next provider; one that throws after an item has gone ends the stream
`'unavailable'`, because no other provider takes over a stream already begun. An item or a final value that breaks the shape
the standard declares, or the bytes a stream may carry, is answered the same way and counts as a strike against the integration, so it
never ends the router's walk with `'invalid'` or `'limit'`. A function of a write section is answered
`'timeout'` in all these cases, since the write may have left, and that ends the router's walk. A plain value for a stream function, or an iterable
for any other, is an answer of the wrong shape. A component cannot answer a function that streams.

**Reading why a call failed.** An asker is told `'unavailable'` and nothing more, so the reasons are in the browser's debugging log, which `orivon://report` sends: the log lines below are `WARN` lines (but for the install's check)
and, apart from the page's own console lines, one for each failed call, within a budget of twenty lines a minute for each host (a looping function cannot flood the log: one line says the rest are
left out until the minute ends).

| Line | When |
|---|---|
| `[integration-host] <principal> <code>.<function> failed (<kind>)` and, when there are words, `: <words>` | A function of the integration threw or refused. `<code>` is the code the document provided and `<kind>` the code the function gave (`invalid`, `limit`, `unavailable`, ...). `<words>` is the message it threw or passed to `refuse(...)`, on one line and cut at 2,048 characters, **only for a folder loaded through Integrations > Unpacked**: for any other integration the line ends at the kind, because that text is the integration's own and a name resolver's message can hold the name the person looked up. The browser's own words are written for every integration, for a call it ended: `the integration did not answer before the call's deadline` (`timeout`), `the call's deadline came while the integration's host was still starting` and `the call's deadline came before the integration's document called provide for this code` (`timeout`: the host's start, or the document's `provide`, took the call's time, which is what the asker is told), `the integration has not provided this code: its document did not call provide for it` (`unavailable`: the document let the three seconds after its host connected pass without providing the code), `too many calls in flight on this host` (`limit`). A call whose asker left writes nothing |
| `[integration-host] <principal> (install check) <code>.<function> refused (<kind>)` and, when there are words, `: <words>` | The host an install tests the integration with (its checks and vectors, before the integration is added) was refused by a function. A vector that expects a refusal makes it, so the line is written as ordinary news (`log`, not `warn`), in a budget of twenty lines a minute of its own, and says it is the install's check. `<words>` follow the same rule as the line above: only for a folder loaded through Integrations > Unpacked. The check host ending with code 0 once the check is done writes no line, while one that crashes still writes `[integration-host] <principal>: <reason>` as a `WARN` |
| `[integration-host] <principal> tunnel connection to <kind> failed (<code>): <reason>` | A connection a tunnel integration was asked to open was refused by its code or not answered in time. `<kind>` is the kind of what the browser was asked to reach (`a name`, `a public address`, `a local network`, `this computer`, `a reserved address`), never the host; `<code>` the code the open ended with (`unreachable`, `timeout`); `<reason>` the browser's own words from the [tunnel failure table](#the-page-hosted-api), without any text the tunnel's code gave (`the tunnel's code refused a connection (<code>)`, `the tunnel's code failed`, `the tunnel's code did not answer in time`, the reason for an address kind). **For a folder loaded through Integrations > Unpacked only**, `<reason>` is the one the person's pages show, with the code's words quoted, followed by `; the code said: "<words>"` when the code gave words that those do not already quote (up to 2,048 characters): the code's text is the integration's own and may quote a name the person looked up. A minute writes the same line once and five lines at most for each tunnel; the others are counted in the line below |
| `[integration-host] <principal> tunnel connections that failed as well in that minute: <n> to <kind> (<code>): <reason>; ...` | Written when a minute ends in which connections failed that no line of their own says, with how many for each reason, in the browser's own words for every tunnel |
| `[integration-host] <principal>: a condition was dropped: <rule>` | A report of `condition` broke a rule: its id is not a lower-case letter then lower-case letters, digits and hyphens of at most 32 characters, its words are not plain text of one to 80 characters, or 4 ids hold reports already. Nothing else comes of it, and no strike |
| `[integration-host] <principal> use(<CODE>) -> null: not granted` | The integration asked for a handle on a code that a provider answers, and the person has not granted it (or denied it) |
| `[integration-host] <principal> use(<CODE>) -> null: unavailable, nothing answers this code` | The integration asked for a handle on a code that nothing installed answers |
| `[integration-host] <principal> use(<codes>) failed (<kind>)` and `... call of <CODE>.<function> failed (<kind>)` | The browser failed while answering a `use`, or a call the integration made through another code |
| `[orivon][integration-host <label>] <text>` | A line the document wrote to its console as a `warn` or an `error`, at the level it was written at, up to twenty a minute and five hundred characters each. The warnings the browser itself prints at the start of every host (Electron's security warning, which comes from its own script, and the warning about the sandbox every host document has) are left out, so they use none of the twenty. The SDK page runtime's summary of lines it left out (`... N more lines dropped this minute`) is always written, once a minute |

`<principal>` is `integration:<origin>#<id>`. The report cuts every address in a line to its scheme and the kind of its site, with one exception: the host a folder loaded through Integrations > Unpacked is
served at (`<folder name>-<eight digits>.unpacked.invalid`) is kept whole, with the `#<id>` of the integration after it, because it names a folder on this computer and is the host the Unpacked card
shows, so a line is matched to the card it is about.

**Saying what a call is doing.** `progress(detail, fraction?)` tells the loading screen of the page load the call serves what the
call is doing now, and what is taking the time. It is always present. A call that serves no page load (a site's own `orivon.use`, a
background task, a check the person does not watch) gets one that does nothing, and the integration is never told which it has, so it
cannot behave differently for a screen that is watched. It never throws and returns nothing: a line that breaks a rule below, a line
after the call ended and a flood of lines are dropped without a word. The line is plain text, shown under the integration's own row or
resolver name and never as the browser's own words; markup is shown as the characters it is written in and never rendered, and control characters and direction overrides are removed. It is
cut to 100 characters with an ellipsis. Each line replaces the last, so only the latest is kept, and `fraction` is how far along the
call is, between 0 and 1 (any other number is ignored). The screen takes the latest line a few times a second, so a line replaced
before it was shown is never shown. [`ADR-0221`](../decisions/ADR-0221-the-core-owns-a-loads-steps-and-a-provider-says-one-line.md) holds why the core owns the steps and the integration says only this line.

**Saying how the integration stands.** `condition(id, words?)` tells the person, in the integration's own words, that something it depends on has gone wrong, or that it is well again. It can be called at any time, inside a call or outside one. It never throws and returns nothing: a report that breaks a rule below is dropped, and the debugging log says so, which `orivon://report` sends. `id` names the matter, a lower-case letter then lower-case letters, digits and hyphens, at most 32 characters in all. With `words` it is one report under `id`: plain text of at most 80 characters, cut with an ellipsis when longer, shown under the integration's own name and never as the browser's own words, with markup shown as the characters it is written in, and control characters and direction overrides removed. Without `words` it clears `id`, and the reports under it are forgotten at once. Reports under one id that come close together (three inside ten minutes, *provisional*, the rule for any integration's failures) make the integration read as failing in the pages that show how each integration stands, with these words; an older report is forgotten. A third argument, `{ standing: true }`, makes the report a statement of what is wrong now: the integration reads as failing at once, with no count, until `condition(id)` clears it; a standing report belongs to the document that made it, so it is kept while the browser starts a host again after a crash and is forgotten once the new document is up, when the host is ended or sleeps, or when the integration is removed. It changes what the person reads and nothing else: the integration stays in the person's order of providers, is asked as before, and what it answers is used as any answer is. At most 4 ids hold reports at once for the whole integration, and a report under a fifth is dropped until one is cleared or forgotten. No site and no asker learns of a report.

**Saying what a bug report states.** `report(facts, detail?)` gives the facts a developer needs when the person reports a problem: at most 128 counts, switches and single words (a key is a lower-case letter, then lower-case letters, digits, `.` and `-`, at most 48 characters; a word is at most 48 letters, digits, `.`, `_` and `-`), and `detail`, plain text of at most 4096 bytes. Each call replaces the one before. The browser keeps the last statement while it runs, also while the host sleeps, and forgets it when the integration is removed. The facts stand in the report's technical details under the integration's name; `detail` joins the report only when the person ticks that integration's box, which is off for each report, and is quoted between two marked lines in what the person wrote. An AI agent holds the person's words and pages, so its facts are numbers and switches alone, under names of short words and numbers of at most three digits: an address, a site or a prompt is none, and belongs in `detail`. A statement that breaks a rule is dropped whole, the one before stays, and the debugging log says so. It never throws, returns nothing and tells no site anything.

**Refusing a call.** A function that declines a call on purpose, as when the service it stands for will not take what was asked, throws `orivonIntegration.refusal(reason, words?)`, which returns the error for it. The asker is answered `'invalid'`, and the router's walk ends there with no other provider asked, for a read as for a write; any other failure walks on, or ends the walk for a write, as above. `reason` is plain text for the developer, written to the debugging log under the rule that governs the words of any error a function throws (the table above) and never part of what the asker is answered. `words`, when given, are what the asker reads: cleaned as the words of `condition` are (one line of plain text, at most 80 characters) and told `<the integration's name>: <words>`, so they are read as the integration's; with none, or text that is empty once cleaned, the asker reads the browser's own wording. A `reason` that is not text is read as empty, and `refusal` never throws. A stream that has yielded an item ends as any other failure does, and no other provider takes it over.

**Reaching a limit.** A function whose call reaches a bound the integration keeps for its asker, as a space that is full or a turn that is taken, throws `orivonIntegration.limit(reason, words?)`, which returns the error for it. The asker is answered `'limit'`, and the router's walk ends there with no other provider asked, for a read as for a write. `reason` is plain text for the developer, written to the debugging log under the rule that governs the words of any error a function throws, and never part of what the asker is answered. `words`, when given, are what the asker reads, under the rule of `refusal`'s; a `reason` that is not text is read as empty, and `limit` never throws. An error that only carries the code `'limit'`, as the failure of a nested call does, is no such answer and walks on as any other failure. A stream that has yielded an item ends as any other failure does. A component has no such error: what it returns reads as `'unavailable'`.

**Saying an answer is proven.** `context.prove(block?)` says that the answer this call is giving is proven: the integration checked it against a chain it follows, as a light client does, and did not take it on a server's word. It is said beside the answer and never inside it, so no standard's shape changes for it, and a standard that already carries a `provenance` of its own (the names codes) is unaffected. `block` is the block the answer was proven at, a whole number from 0 to 9007199254740991. `prove` is always present, never throws and returns nothing. A call with a `block` that is no such number, one made after the call ended and one made for a function that streams its result are dropped without a word, and the answer stays unproven: an answer is proven only by a call that was heard. Each call starts unproven, so `prove` for one call says nothing for the next, and a nested call is proven by the integration that answers it. Calling it again replaces the block, and no call takes the mark back. A caller that did not ask for proof is answered as it would be without any: the router unwraps the mark before the answer reaches it, and a site learns nothing of whether a provider proves. A caller that asked (`UseOptions.proof`, below) reads `proven` and `block` with the value. The browser believes the word of the integration, and shows the integration's level beside what it served. In a component, the same mark is `orivon:integration/answer.prove`.

**Failing in its own words.** A function that cannot answer, and wants the asker told why, throws `orivonIntegration.unavailable(words)`, which returns the error for it. The call ends as any failure of a function does: `'unavailable'`, and `'timeout'` for a function that writes, with the walk going on or ending accordingly. What `words` adds is what the asker reads when no other provider answers, and for a function that writes, the words come with its `'timeout'`: the browser cleans it as it does the words of `condition` (one line of plain text, at most 80 characters) and tells the asker `<the integration's name>: <words>`, so it is read as the integration's and never as the browser's (`src/main/standards/integration-provider.ts`). A few sentences the browser itself puts to a page (the range of a log query, the reason a server refused a send: `src/main/standards/page-words.ts`) are told as they are, when the words are exactly one of them, because a page acts on them. Text that is empty once cleaned, and any value that is not text, makes a bare `'unavailable'` (a bare `'timeout'` for a write), as if the function had thrown an error of its own. `unavailable` never throws. In a component, the words are `orivon:integration/answer.unavailable`, called before the component returns its failure.

**Ending a write that sent and kept nothing.** A function that writes, and can say that its write sent nothing and kept nothing, throws `orivonIntegration.unsent(words)`, which returns the error for it: a node that was not running, a feature it lacks, a space it could not list, a refusal before the first byte left. The call ends `'unavailable'`, which tells the asker the write did not happen, and the router's walk ends there: no other provider is handed the write, since what a write names (a staged upload, an import, a feed's label, a key) is often held by the provider that was asked and by none other, and a second provider could only refuse it in words that hide why the first could not. Use it only when nothing left and nothing was kept. A function that has begun to send, or cannot tell whether anything was kept, throws `unavailable(words)` or any other error, and the write ends `'timeout'` as before, with the words when it gave any. `words` are cleaned and told as `unavailable`'s are (`<the integration's name>: <words>`, one line of at most 80 characters), and what is empty once cleaned or not text makes a bare `'unavailable'`. The browser cannot check the claim: an integration that throws `unsent` for a write that did leave tells the asker it did not. For a function that reads, `unsent(words)` is `unavailable(words)` and the walk goes on; a function that streams its result (thrown before its first item or not), a stream that has yielded an item and a component end as any other failure does. `unsent` never throws.

**Using codes.** `use` has the rules of `orivon.use` (capability-api.md, section `orivon.use`) and one
difference: the grants are the integration's own, the codes of its entry's `uses` as the person
granted them at install. It holds nothing of the site it works for. The caller's grants never flow
down, so a site with Name resolution gets no Ethereum reads through the resolver. `use` never prompts. A code
the entry does not declare in `uses` rejects `'denied'`; a declared code the person declined at install resolves
`null`, as an ungranted code does for a site.

Two `use`s exist. `OrivonIntegrationHost.use` is for calls on the integration's own behalf: a fresh request, depth 1. The
`use` in a function's context is bound to the call that function serves: what it asks carries that
request, what is left of its deadline and a depth one greater. Attribution is explicit because a function may
be async with many calls in flight, and JavaScript has no context that tells which one a nested call belongs to.
The depth limit (provisional: 4; a measured chain that needs more settles it) stops a chain the install-time graph missed.

**Asking for proof.** `UseOptions.proof` is honoured for both `use`s of an integration, and for no other: a site's `orivon.use` ignores it and resolves as if it were left out, so no page learns whether a provider proves its answers, or whether the person runs a light client (*provisional*: the first site that needs to read proof settles whether this widens). With `'with'`, every function of the handles the call returns resolves to `{ value, proven, block? }`, where `value` is what it would have resolved to and `proven` and `block` are what the provider that answered said with `prove`, or `proven: false` when it said nothing. With `'only'` the shape is the same and `proven` is always true: a provider whose answer is not proven is passed over for that call as one that could not answer, which counts as no failure of it, and the router asks the next provider in the person's order; when none answers proven the call ends `'unavailable'`. A function that streams its result is refused `'invalid'` for a call that asked for proof, since a stream has no single answer to prove. A provider is told what a call asked: its context carries `proof` (`'with'` or `'only'`) when the call asked and no member otherwise, the same for the browser's own providers and for an installed integration's, in a page host and in a component's `call-context` alike. Only an integration's own call can ask, so a site's call carries none and a site learns nothing from it. A function that can answer more than it can prove may give that more to a caller that asked `'with'` without calling `prove`, so the answer reaches the caller unproven; to a caller that asked `'only'` it is passed over, and a caller that asked nothing is not given it.

**A space, and its forgetting.** A function that keeps something for each space (a cache of what it read, a key, a folder) is told which space a call is kept in: the context carries `partition`, an opaque stamp of the space the browser keeps for the call's reads and keeps, in a page host and in a component's `call-context` (`partition`, an option of text) alike. A call that serves a site's own request carries the site's own space. A call an integration makes inside it carries a space of its own for the pair of that site and that integration: it is never the site's space, so the integration cannot list, let go of or fill what the site kept, and two integrations of one site never share one. An integration's own call carries the integration's own space. The stamp names the space on the route the call travels and cannot be turned back into an origin; a call the browser made for itself carries none. A call whose site the browser cannot name a space for (code storage stopped, or a tab barred from its tunnel) is refused `'unavailable'` before the host is asked, and the debugging log says why. When the person clears a site's data or deletes it, the browser tells every host that asked (`orivonIntegration.onForget(handler)` in a page, the `forgetting` export of a component) the stamps it retired, at most 64 at a time and only ones the host was given, so the integration drops what it kept under each; when the person clears cached data every stamp named before the salt was replaced is retired at once (a stamp named after it, while the browser's verifier host is still exiting, is not), and each host the browser holds a record of is told so (`cleared`, with no stamps, in a page; the `clear` function of the `clearing` export, in a component): an integration it still holds a stamp of, a host that runs or is owed something, and an integration's instances on a tunnel's route, but not one it evicted from its record, failed to write down, or trimmed down to stamps that were all retired, which may hold data under stamps the browser let go of. A host told so drops everything it kept for any site, whatever its stamp, and keeps what it holds on its own account. A component without the `clearing` export is told, through `forgetting`, every stamp it was handed that the browser still holds a record of, and every one its host document was handed since it started; the row of a component that works carries no note of it, and the debugging log (`orivon://report`) holds one line of counts for the Deletes or the Clear it was told together, however many messages that took, when they could not be told in full (no `forgetting` export, no `clearing` export, or no stamp handed since the host started), and one line, with the same counts, when the component did not finish an erasure of them (it ran out of time, trapped, threw or could not start): those stamps stay owed and are told again at the host's next start. A stamp the browser lost or trimmed is not named, and a host that sleeps through a Clear with more stamps than the browser keeps owed for one host hears the clear alone and drops nothing. An export of `forgetting` or `clearing` that was not transpiled as asynchronous (`--async-exports`) is read as missing at load, with one log line, and the component still loads and serves its calls. The browser never wipes a component's own files, and a running background instance is stopped for the erasure and started again after it, since it shares those files: that is no ending of the component's own, so it is reported to nobody and counts against the host as nothing, and no instance starts while an erasure runs or waits. The browser waits for the component's handler without the minute a page's handler is given, since the component host ends each erasure itself (at most 50 s each, and one that waits only when nothing before it settles for that long), so the 64 batches of a Clear of a slow component are all acknowledged. A call that carries a stamp the browser retires while the call waits in main (behind the calls the integration is handed at once, or for a host that is still starting) is ended `'unavailable'` and never posted, whether the stamp was retired alone or by a clear; the channel keeps up to 4,096 retired stamps for this, and past that it refuses any stamped call routed before the stamp it dropped. A call that waits for a host that is asleep is named its stamp once the host runs, after the host was told what it was owed, so a Delete or a Clear that came while the host started is already behind the stamp it carries. A host that sleeps is told when it next starts, before any call. What a handler throws is dropped.

**A row passed over.** The context carries `passedOver: true` when a row above the one asked, in the person's order and switched on, could not be asked for the call: it was set aside for failing, its host stopped or could not be started, its route refused the call, it gave no answer in time, or it never said what it offers. A row whose function ran and answered, with a value or an error, is not one, and neither is a row that says it does not offer what was asked; a row that means to keep a call from those below it ends it with `limit`. The mark names no row and no reason. A provider that bills for each call may end such a call with `limit`, as the AI models package does for a connection paid per request while the person has not allowed it.

**An AI agent's plan.** `agent.plan(steps)` takes up to 16 steps, each a code the entry declares in `uses`, one of its functions and a
reason of up to 160 characters in the agent's own words. The browser draws a card listing them in each group's own words and resolves the
call on Go ahead; Not now, closing the card and Stop reject `'denied'`. A call to a function that writes or spends, or that reaches an Account,
is made only inside an accepted plan: a call outside it, or with no plan, first draws a card for the changed plan. A plan ends when the
agent declares another, when the person stops the agent, and after ten minutes (provisional). Every call that writes or spends is then
confirmed by the person, each time and never for the session, in a question that shows the facts of the call with the plan's reason beside
them under a label saying the agent wrote it. A call the person does not allow rejects `'denied'`, the same code whatever the reason. The
floors are the core's (`src/standards/floors.ts`); no module, provider or agent changes them.

**An AI agent's mode.** The person picks how much of that the agent may do without asking: Manual (above), Edit automatically (a call that stays on this computer goes ahead), Plan (every call that would change something is refused `'denied'` with no question, and an accepted plan ends it) or Auto. `agent.mode()` tells an agent the mode as it is at the call, to the agent's own host only: a request from any other host is refused `'denied'` and counts against it. It reads and never sets, and the mode can change between two calls, so an agent reads it again at the start of each piece of work.

**Reach.** `net` is present only on a host whose declaration declares a socket kind in `capabilities.net` (see `integrations.md`), whatever its type but an Account and a
Crypto, which may declare none; it is typed to the operations that open traffic. It is a way to ask: each connection and each name lookup is the broker's check of the
patterns the principal was granted, as a site's is, so a declaration that declares no socket kind has no `net` and reaches nothing. A type that declares none (a logic type such as
account, crypto, address list, payment, name resolution, library, standard or AI agent, unless it declares one) has no way out but
codes, and its session refuses every request that is not its own bundle. An AI agent that is not the one in use has no host at all. The agent Orivon pre-installs is held to the same seal, as any package is. The person's route for the
integration's origin lies beneath `net`, so the integration can add a layer and never remove it.

The page's own `fetch`, `XMLHttpRequest`, `EventSource` and `WebSocket` in that host are the routed ones
([`src/preload/routed/`](../../src/preload/routed/)), dialling through `net`, so a node that is a page speaks
HTTP the way any page does while every byte leaves on a broker socket. The sockets are not carried on the host's channel: a
request arrives on a channel of the host's web contents of its own and is answered
([`src/main/integration-host/net-bridge.ts`](../../src/main/integration-host/net-bridge.ts)) for the principal the pool bound
to the host, only from its main frame; each socket's bytes travel on a port that only that frame receives. A host is given
`net` only when it is started, from the socket kinds the declaration names; the broker reads what the principal holds at every call, and
a change that takes a grant away ends the sockets it carried. A change that makes a declaration declare a socket kind it did not (or none) also ends its host, since
its `net` was fixed at the start. The host of a tunnel whose declaration declares a socket kind is also given `provideTunnel`, and a change that takes the grant away stops that tunnel's server.

A listening server (`net.listen`, `net.listenSecure`) and a datagram socket (`net.udpBind`, and the sends on it) are the broker's to grant, as for a site:
the host's request is answered under its principal by the grants the integration holds (`tcp.listen.local` or `tcp.listen.network`,
`udp.bind.local` or `udp.bind.network`, `udp.send`), by their ports and scope, and without one it is refused in the words a site is refused with.
The two bind scopes, the fail-closed rule under a system proxy and the count of sockets for each principal are the broker's own, and the host
has no budget, table or limit beside them. A listener's accepted connections and a datagram socket's packets travel on the port the host's main
frame was handed for it, and the delivery stops and releases the socket if that frame is no longer the host's.

**A program on this computer.** A page host of a network node whose declaration names `capabilities.native` carries `native` (`OrivonNative`, `integration-host-native.ts`). The declaration states each program whole (its file name, the folders looked in before the search path, the command lines (each a fixed list of arguments), the environment names beside the browser's short list, and what refuses a start), and the grant `native.run` is what the person allows, one name per program. The browser checks every connect against the declaration and the grant, judges the file at each start (a native executable by its first bytes, the person's or root's, writable by no other user), starts it with no shell in a fresh, empty, private folder, and reads only as fast as the integration does. The whole process tree ends when the connection is closed, the host ends, the grant or the declaration no longer covers it, or the browser quits. A program leaves by no route of the browser, so a declaration that names one has one route and answers no call that serves a tunnel. Only a node whose codes are all Orivon's own and of the node kind `model` may name one (what a third party's code is for is its definer's word, so one that calls itself a model's does not count), and no site may. A build never adds such a declaration by itself: the person does. A folder named by `refuseWhile` refuses only when it holds something, and `{user}` in an entry is the account's name. Folder `src/main/native/`.

**A port on the person's router.** A host that holds `net` also carries `router`, the member that asks the person's router to forward one port to this
computer (`router.open(port)`, `router.close(port)`: `OrivonRouterPort` in `integration-host.ts`). It is bounded by one grant, `tcp.router`, whose patterns are
port ranges and whose wording is "Open port N on your router to the internet": a port no held pattern covers is refused `denied`, the router's own answer is
returned as it is (`mapped`, `none`, `not-public`, or `off` when the integration follows a tunnel), and a port stays open, its lease renewed, until the integration closes it,
the grant is withdrawn or the host ends. It opens no socket: the holder listens on the port under `listen.network`. An integration that
asks for none opens none. To dial from a port of its choosing (`ConnectOptions.localPort`), as a hole punched through a router needs, takes no grant. The grant is an integration's alone: a site's manifest that declares `net.tcp.router` is refused when it is read, and a grant of it is made to no other principal.

**Running a program.** A declaration names each program whole in `capabilities.native`: its file name, the folders looked in, every command line, and what refuses the start. It is bounded by one grant, `native.run`, whose patterns are the programs' names; it is severe, and it is an integration's alone (see `integrations.md`).

**Tunnels.** Every tunnel integration that is on can be picked, each under a key of its own, beside the person's own SOCKS5 address; one of them is the default. An integration whose type is `tunnel` calls `provideTunnel(open, datagrams?)` once. The browser calls
`open({ host, port, isolation })` for each connection routed through it and takes back the stream: `readable` and
`writable` carrying plaintext bytes, as a `TcpSocket`'s do. The target and its isolation token are all the integration is told
of a connection. The token is the same for every connection of one identity the browser keeps apart (a site, a profile, a temporary
session, a node) and differs between identities, and it names no origin: a tunnel that isolates its circuits by it, as Tor does by a
SOCKS sign-in, gives each identity circuits of its own. The browser cannot check that a tunnel does; a Web3 Score judges that. `open` carries the `tcp` kind, so an entry whose `kinds` lack `tcp` is not installed. An opener rejects with `notFound` when the tunnel's far end says the name does not exist, and with `reset` when the destination refused or never answered.

`datagrams({ isolation })` carries the `udp` kind: it opens a channel of `TunnelDatagrams`, whose `readable` and `writable` carry `{ data, address, port }`, the far end as the asker gave it and never resolved on this computer. A datagram may be lost and is never split, and closing either side ends the channel. A second argument on an entry whose `kinds` lack `udp`, or one that is not a function, throws `'invalid'`. A tunnel that registers no second opener has its datagrams refused `'denied'`, except a DNS question to a public address, port 53, which the broker asks of that address over one of the tunnel's streams (DNS over TCP).

The browser serves a tunnel integration on a SOCKS5 server of its own
([`src/main/route/integration-tunnel-server.ts`](../../src/main/route/integration-tunnel-server.ts)), one per integration, so the
route providers and fronts that carry a tunnel carry this one. It listens on loopback only and takes one password, a secret made for
each start, so another program on this computer is never carried. The user name a stream signs in with is the isolation name the
route made for its identity; the server keys it again under a secret of the profile with the integration's principal, which is the
token `open` receives. Two identities get different tokens, one identity the same token on every stream, and two tunnel integrations
never see the same one. The server takes 512 signed-in connections at once, the one bound on streams. A relay reaches public addresses unless its granted patterns name another: its sockets are the integration's `orivonIntegration.net`, which the broker holds to those patterns, so a relay whose code
connects to this computer (a local Tor or SOCKS entry at `127.0.0.1`, or `0.0.0.0`) or to a local network address that no granted pattern names is refused as a site is, and the connection through the tunnel
fails. A program on this computer that carries traffic, such as a local Tor, is the person's own proxy in Settings > Tunnels (a SOCKS5 address), not a tunnel integration.

**What the person sees when connections through a tunnel fail.** The tab shows `ERR_TUNNEL_CONNECTION_FAILED` and sends the person to Settings > Tunnels. The tunnel's row in Integrations > Tunnel and
its details page read `Failing: <reason>`, and Settings > Tunnels says `<name> is failing: <reason>.` under the default tunnel, from the same record. A tunnel is failing when three connections it was asked to open
were refused by its code, or not answered before the browser's deadline, with none carried between them, inside ten minutes (the strikes of every other integration, `src/integrations/strikes.ts`);
one connection that is carried clears them, so a tunnel that fails one connection in three is never marked failing. An opener that rejects with `notFound` or `reset` says the far end said no, which counts for nothing, as does a connection that ended for another reason (the client left, too many streams, the host
went away). The reason is the latest refusal's:

| What the relay's code did | The reason |
|---|---|
| Connected to this computer, a local network address or a reserved address, and the broker refused it | `the tunnel's code tried to connect to this computer, and a tunnel reaches public addresses only` (`a local network`, `a reserved address`) |
| Threw an error with a code, or passed one to `refuse(...)` | `the tunnel's code refused a connection (<code>): "<words>"`, the words cleaned to one line and cut at 120 characters, quoted as the tunnel's own |
| Threw an error with no code | `the tunnel's code failed`. For a folder loaded for testing only, and never in a private window, the thrown words follow, cleaned to one line and cut at 120 characters: `the tunnel's code failed; the code said: "<words>"` |
| Did not answer before the deadline | `the tunnel's code did not answer in time` |

A refusal for an address kind is read only when the host's own `net` refused a literal address (or a `localhost` name) during the connection that then failed: a name that resolves to a private address
is refused as an unresolved name, whose words and code are those of a name that does not exist, so nothing here says which names the person's own network answers. The relay is told what it always was, `denied`
or `unreachable`; the kind is for the person's pages and the log.

A stream does not travel on the host's channel. The browser asks for one with `tunnel-open { id, host, port, isolation }` and the
document answers `tunnel-opened { id, ok }`; the stream's bytes travel on a port made for it, which only the host's main frame
receives, behind the credit windows a socket has (256 KiB each way, frames of at most 64 KiB). The page's `readable` and `writable`
cannot cross the bridge between the host's two worlds, so the main world pipes them to the socket the isolated world built over that
port, with the stream code `net` uses; only bytes cross. A chunk the page writes that is not bytes is refused, and the rest is copied
and cut to frames before it is sent. The browser trusts nothing the document sends on that port
([`src/main/integration-host/tunnel-bridge.ts`](../../src/main/integration-host/tunnel-bridge.ts)): it counts each stream's bytes
against the credit it gave and errors the stream on an overrun, an oversize frame or a frame that is not one a stream may send, and it
gives credit back only once the client of the loopback server has taken what the document sent. An open the document does not answer ends after 100 s, under the server's 105 s, the client's 107 s and the broker's 110 s; a stream with bytes owed to it that the
document does not take ends after 120 s; a quiet stream with nothing owed never ends. When the host exits, is replaced or is removed,
every stream ends and the client socket of each is destroyed in the same turn, and a stream the document opens after its client left is
closed at once.

## The channel

The browser and the document of a hosted declaration speak over one `MessageChannelMain` port, made when the pool forks the host
and bound to the declaration's principal. The messages are plain structured clones with no transferable: one that carries a port
is dropped and its ports are closed. The types and their validators are in
[`src/integrations/host-protocol.ts`](../../src/integrations/host-protocol.ts); the browser's end is
[`src/main/integration-host/channel.ts`](../../src/main/integration-host/channel.ts).

| Message | Direction | What it says |
|---|---|---|
| `call { id, code, fn, args, depth, deadlineAt, proof?, row? }` | to the document | Answer this call. It carries what `context` carries and nothing about the asker, and nothing that says whether anyone is looking at the call's progress lines. |
| `cancel { id }` | to the document | The answer is no longer wanted: the deadline passed or the asker left. |
| `reply { id, ok, value \| code, refused? }` | from the document | The answer to a `call`, or the code the function threw. With `stream: true` and no value, the function returned an async iterable and the document holds it. `refused` marks a failure of `invalid` that the function declined the call with (`refusal`): the router's walk ends there. |
| `condition { id, words? }` | from the document | What the integration says of how it stands: a report under `id` with `words`, or without them the clearing of `id`. A report counts for the integration as the rules of `condition` say, and the browser answers nothing. |
| `report { facts?, detail? }` | from the document | What a bug report states of the integration, as the rules of `report` say; with neither, the page gave a statement that breaks a rule, which the browser drops and logs. |
| `pull { id }`, `step { id, ok, done, value \| code, refused? }` | to the document, from the document | The read of a stream the document answered a `call` with: the next item (`done` false), or with `done` the final value, or the code the stream failed with (`refused` as in `reply`, before the first item). One read at a time. |
| `ready { provides, tunnel?, datagrams? }` | from the document | The codes `provide` has run for. It narrows the declaration's codes and never widens them. `tunnel` says `provideTunnel` has run, and `datagrams` that it was given a datagram opener. |
| `progress { id, detail, fraction? }` | from the document | What the call `id` is doing now: plain text of at most 100 characters and how far along it is, 0 to 1. The document sends it for every call in flight, and the browser drops a line nobody listens to. |
| `use { id, codes, groups? }`, `call-code { id, code, fn, args, serving?, stream? }` | from the document | The integration's `use` and the calls of its handles. With `stream`, a call of a function that streams its result: no `answer` comes back, and the document reads the stream with `pull`. |
| `answer { id, ok, value \| code }` | to the document | The answer to a `use` or a `call-code`. |
| `pull { id }`, `cancel { id }`, `step { id, ok, done, value \| code }` | from the document, to the document | A stream the document opened with a `call-code` with `stream`: each `pull` is one read and its `step` the answer (a refusal of the call is the answer to the first `pull`); `cancel` ends the stream. |
| `row-fetch { id, serving, path, method?, headers? }`, `row-fetched { id, ok, status, statusText, headers, body \| code }` | from the document, to the document | A read of the server of the "Load sites from" row the call `serving` carries, when another integration brought that row with an `endpoint` (the call's `row` then names that integration and its origin as data). The document says a path, a read and a few headers and never an address; the browser makes the request as the integration that declared the server, on the call's route, counted to it, and answers with the status, the headers that name the bytes and the body read to its end within `ROW_FETCH.bodyBytes`, or with a code. Answered only while that call is in flight. |
| `tunnel-open { id, host, port, isolation }`, `tunnel-opened { id, ok, failure?, detail? }` | to the document, from the document | A connection routed through a tunnel integration, and whether the document opened it. When it did not, the code its opener refused with (one of the codes of `OrivonErrorCode`) and its words (cleaned, cut at 2,048 characters) may follow; neither is ever given to the client of the connection. The stream's bytes are on a port of their own. A datagram channel is asked for as `tunnel-open { id, kind: 'udp', isolation }`, which a document with no datagram opener answers `denied`. |

- **Who speaks is the port.** A message that names a caller, an origin, a declaration, a depth, a deadline or a party is refused
  `'invalid'` and struck. The integration is sent its call's id, code, function, arguments, depth and deadline, what its caller asked of the proof when it asked, and no party.
- **A nested call is made inside the call it serves, or it is not nested.** `serving` is honoured only for a call this channel is
  answering now; any other value, one that ended, one never sent or one another host is answering, is refused `'closed'` (and
  struck when the id was never issued to this host), never made on the integration's own behalf, whose route is the instance's and
  not the route of the call it meant to serve. A request with no `serving` is on the integration's own behalf: depth 1, a fresh
  deadline, no party; a host of a type in `ANSWERS_ON_CALL_ROUTE` that makes one while it answers a call in a tunnel it is not an instance on is refused
  `'closed'` and the log says so (an instance on that tunnel makes it as any host does, with its route as the call's tunnel; the own host of a row that can send anything is never handed a call in a tunnel, so the refusal
  backs up a wrong handing out). A nested call takes depth plus one (refused `'limit'` past 4) and the deadline less
  one hop, never more than its own function allows, and serves the root of the chain: whom the asker's call served, or the asker.
  Inside a call that has no deadline it has the deadline of its own function, and none when its function declares none.
- **The broker's check wraps every call.** The code must be one the entry declares in `uses`; the integration's own grant is
  checked, its in-flight slot is held until the call ends, and the grant is checked again when the answer arrives. A slot of a
  nested call belongs to the integration and the root of the chain, as the router's meter does, so one site's flood of requests
  through a resolver leaves the slots and the calls another site's need.
- **Every reply is checked before the router sees it.** A value that is not plain data within the size a result may have, breaks the
  shape the module defines or sets other than exactly one field of the answer of `ETH_NET_0_1.call` or `GNOSIS_NET_0_1.call` becomes `'unavailable'` and a
  strike, so a provider that answers wrongly cannot end the router's walk.
- **A call to the `call` of `ETH_NET_0_1`, `SEPOLIA_NET_0_1` or `HOODI_NET_0_1` never asks for an off-chain lookup.** The channel sets `options.ccipRead` to `false` whatever the
  integration wrote: a lookup is an address the contract chose, and reading the chain is free for any consumer only while a node reaches
  nothing but the chain. The router also hands `ccipRead: false` to every node that
  answers such a `call` made in a chain whose root is an AI agent or a protocol integration, the Helios package's node and an installed one alike.
- **A stream is read one item at a time, by the side that wants it.** An async iterable a provided function returns is held by the document
  and read by the browser's `pull`, one at a time; the router's iterator giving it back, the asker leaving or the host going is a `cancel`,
  which fires the function's `signal` and gives the iterable back. A stream the integration asks for is opened by the browser through its own
  router, read by the integration's `pull`s, and ended by its `cancel`, the host going, the call it is made inside ending, its grant being taken
  back (the next read is `'denied'`) or the longest time a stream may run. A stream holds one of the 32 places of its direction until it ends, and a
  step that is not plain data within the size a stream may carry is struck and ends it. The deadline of a call does not end a stream; the router's
  idle time and its longest time do.
- **A line reaches the loading screen through five checks, and the integration learns nothing from any of them.** The document does the same
  work for every call in flight, and the `call` message has no field that says whether anyone is looking, so a call cannot learn, from what
  it is told or from how long its own lines take, whether a screen shows them. The browser asks for lines only for a mount a page may show,
  a resolver or a source the verifier host asks for a name kept in a partition, whose steps a page load may claim; it asks for none of a
  re-prove (which an update check of a kept site is), a cross-check, a mount kept in no partition or a load of records the caller fixed,
  none of which lists steps, and a line sent for such a call is dropped in main.
  (1) In a page, `progress` hands its text and number to the document's bridge; in a component, `orivon:integration/progress.report` is a
  message from the Worker to the document, taken only for the call the Worker is serving now. (2) The bridge cleans the text and cuts it
  to 100 characters (`lineOf` of `src/protocols/resolution/progress.ts`), leaves out a fraction that is not a number from 0 to 1, and
  sends at most four lines a second for one call: a line held back for that rate is replaced by the next, so the latest is the one sent.
  (3) The channel takes a `progress` only for a call it is answering whose asker gave it a sink: a line of more than 100 characters or
  with a control or direction character, a fraction outside 0 to 1, a field that is not its own and an id never issued are refused and
  struck; a line for a call that ended, for a call nobody listens to and the ninth line in a second are dropped quietly. (4) Main's
  answerers give the router a sink only for a call the verifier host asked the lines of, and tell the host (`call-progress { kind, id,
  detail, fraction? }`) only while that call is open; a call the integration makes inside another has no sink, because its lines are not
  those of the step. (5) The verifier host hands the line to the `StepReport` of the step it opened for that call, which cleans it again
  and keeps only the latest. The step is the core's and is listed under the row's or resolver's own name, which is what attributes the
  line to the integration: a line can say what the integration is doing, and can never open, reorder, end or rename a step. When a
  content step ends, the core's own words (what was checked, or why it failed) replace the last line; a page step keeps the last line the
  source said. Where several resolvers answer one namespace, the core names the one it asks and heads each line with that resolver's name.
- **The page the person opens has room in every count that bounds a call to a resolver, and the integration is told nothing of it.** A name's
  lookup is made by the verifier host for a page, a frame or a file, and a page can name as many slow names as it likes. The host marks the
  lookup it makes for a tab's own document (or for the loader's first look at the tab's origin, which reaches the host first), and only that, with the lane `page` on its `code-call` message, and main keeps room for that lane
  in each of the three counts that refuse a lookup: the host's 64 open calls (others stop at 56), the router's calls in flight to one provider
  (16 for the others, 8 more for the lane, a call made inside a lane's call keeping it), and this channel's 64 places (others stop at 56). The
  provider hands the channel the lane through the context main hands out, which never leaves main; the `call` message to the document carries
  `type`, `id`, `code`, `fn`, `args`, `depth` and `deadlineAt` as before, and `proof` when the caller asked. The channel also hands the document at most eight of the calls that serve anything but such a page at once and keeps the rest in
  main, oldest first, so a resolver that answers one call at a time serves the page the person opened after at most eight calls and never after every call a site
  made. An integration that answers more side by side says how many when it provides a code (`provide`'s `atOnce`, 1 to 48), and is handed that many. A call held
  in main still takes one of the channel's places, ends at its deadline or when its asker leaves without being posted, and a stream holds its place in
  the window until it ends. What is left is that a resolver which counts its own open calls can infer that a call sent while as many others as it is handed at once are open is the
  person's, under saturation and only then. A flag on the call, which would tell it on every call, is not given:
  it would hand the integration a history of what the person opens, and the split view the context's rule against naming the request exists to prevent. The
  figures are provisional.
- **Every wait ends.** A call to the document has a timer at its deadline, and none when its function declares no deadline: such a call
  ends when the document answers, when its asker leaves (the document is sent `cancel`) or when the host exits; a request of the
  integration is withdrawn when the call it serves ends; at most 32 calls are in flight each way, and a call to the document that serves a page the person asked to open may take any
  of them, where every other call to it stops at 24; the integration's requests are metered with a burst of 128 and 64 a second;
  and when the host exits every call in either direction ends. A reply to a call that has ended is dropped, and one to an id never
  issued is struck. Strikes are logged; the integration's health record is what they are meant to feed (provisional).

## The component

A component exports the reactor `orivon:integration/provider`: `call(code, function, args, context)`
returns a `value` or a `failure`, which the browser reads as `'unavailable'` whatever its kind. The context carries an `id` the component
passes back as `serving` on `uses.call` to attribute a nested call, and on `progress.report` to say what the call is doing, with the
rules of `progress` above (the id of a call that has ended, or never was, is dropped without a word). It carries `proof`, an option of the enum `proof-ask` (`with`, `only`), when the caller asked of the proof. Values are the module's bounded type language as a table of nodes, because WIT has no
recursive types. Every node except `root` is listed exactly once, by a container at a lower index. Any other table is refused
`'invalid'` before it is expanded. The imports are `orivon:integration/uses`, the component's `use`, on the integration's own
grants, `orivon:integration/progress`, its `progress`, which returns at once and never fails, and `orivon:integration/answer`, its `prove` and `unavailable`, which return at once and never fail and take the `id` of the call as `serving`. The world imports no `wasi:sockets`: a component that declares no socket kind has no way out but codes. A component
whose declaration names a socket kind and whose integration holds a socket grant is given sockets
that run through the browser's socket path, as `net` does for a page, and never ones of its own.

**Where the files sit.** A component's `module` is a `.wasm` file of the offering site's bundle, and the jco output that runs it sits
beside it: for `logic/calc.wasm`, the glue is `logic/calc.p2/calc.js` and the core modules it compiles are in `logic/calc.p2/`. The
output is made as `reactorTranspileCommand` in `wasi-p2/jco-output.ts` of `orivon-shim` says (`jco transpile logic/calc.wasm --name calc -o calc.p2`, with the
asynchronous imports and exports of the world named); a component that exports `background.run` names that export asynchronous too.
`hash` is the SHA-256 of the module alone, so the output is held to the bundle's own tree: an install refuses a component whose
module is not the file its declaration names, whose glue is not jco's output, lowers an import the host answers asynchronously as
a synchronous one, names a core module the site does not publish, or names `wasi:sockets` or `wasi:http` (a socket only for a
declaration that names a socket kind), and a refusal leaves no row, no record and no file.

**How it starts.** The host of a component is a document of the browser's own, `/.orivon-integration/component.html`, that runs no
script of the site. When it starts, the browser reads the module and every file of the output folder once, checks each against its
leaf in the pin and the module against the declared hash, and serves exactly those bytes for that run: a file changed on disk
afterwards never runs, and one changed before it is refused. The document's preload (`integration-component-host.ts`; a page host's, `integration-host.ts`, does not carry the component Worker's runtime) provides each function of each declared code and
makes the Worker at the first call, from the glue by its own address, so the page policy stays the loader's baseline: no `data:` or
`blob:` module is ever imported. It stands the same `provide` and `use` a page host gets in its main world, on an object only the preload's isolated world holds, so a function is handed the same context and a failure carries its kind the same way. The Worker's files are the host session's, over its private file system.

**Libraries.** A component may link libraries its site declares (`type: library`, whose `module` is a component and whose jco output sits
beside it, as a component's does). Its world imports `orivon:lib/<name>@<version>`, a WIT interface, and the browser links it to the
library declared as `lib.<name>@<version>`: the library is instantiated from its own output, in the component's Worker, and what it exports
is handed to the component as that import. The library has its own memory and no grants of its own: it is given the clocks, the random
numbers and the stream types of the component's host and nothing else, never its files, command line or sockets, and it cannot call a
code. Its output is held and checked at the host's start as the component's is (each file against its leaf in the pin, the module against its
declared hash), and an install refuses a library whose glue names a socket, a file, the command line, http or a code. A library is
transpiled with nothing asynchronous (`jco transpile lib.wasm --name lib -o lib.p2 --instantiation async --async-mode sync --no-nodejs-compat`),
because it answers where it is called; a function it exports that would answer later is refused when the component starts. A site that
declares no library for an import leaves the component unstarted, with the id it lacks in the log.

**Who asks.** The rows of a component are providers of the router, as the rows of a page are: the provider is made from the codes the pinned declaration provides, spelt as the declaration spells them (`CALC_0_1@component-logic.eth` with its definer, or a bare code), and answers a caller only after the broker has checked that caller's grant for the code (for an integration, its declared `uses`). A site's `orivon.use` of the code, and a call the browser makes for itself, reach the component through the host's channel. The host starts at the first call when none runs, and a failure of any kind reaches the asker as `'unavailable'`. The question that asks what a site may use and the site's Uses page name the answerer by its row's name and where it runs: a hidden page of the site's host for a page row, and a hidden program of the site's host for a component row.

**What crosses.** A `value` becomes the browser's own: an integer is a safe integer (a number outside that range, or an integer
beyond it, is `'invalid'`), a number is finite, bytes are a `Uint8Array`, an object is built without a prototype with each name once,
and a table is walked to a depth of eight and at most 65,536 nodes. The provider's failure kind reaches the host document as the
code of the rejection, unchanged.

**One call at a time.** A component has one instance, and a call that waits on `uses.call` leaves memory mid-call, so the host
document queues calls and sends the next only when the last has answered. A call that passes its deadline cannot be stopped from
inside (a loop in WebAssembly never yields), so the Worker is terminated, the call is `'timeout'`, and the next call starts a
fresh Worker; a queued call whose deadline passes is dropped unsent. A call that has no deadline is told that the largest whole number of
milliseconds JavaScript holds exactly remains, has no timer, and ends `'unavailable'` when its asker leaves, the Worker terminated as for a
call past its deadline; one still queued when its asker leaves is dropped unsent. `serving` on `uses.call` names the call being served: it is
answered through the `use` bound to that call, and any other value is `'invalid'`.

**Sockets.** A component whose declaration names a socket kind is
given `wasi:sockets` only while its integration holds a grant of a socket kind, and the answer is read from the broker's grants at each Worker start, never from the
bundle, the declaration or the host document: a Worker started after the grant was taken back has no sockets, and glue that names
them is refused. The sockets are the integration's own broker sockets, filed under `integration:<origin>#<declarationId>` with its
own route identity and held to its granted patterns (an address no pattern names must be public unicast), reached through
the host document by one request and answer for each connect, lookup, read and write, and for each of a socket's other calls. A
read asks for at most 64 KiB and a write sends at most 64 KiB, so a long transfer is many round trips; the cost is measured in
the practice tests. A component listens and binds a datagram socket only as far as a grant its integration holds says: `listen` and `udp-bind`
are asked of the browser under the integration's name and answered as for a site, by the ports and scope of the grant, so a `network` bind
no grant covers is refused `denied`, and the retry on loopback that a program's `network` bind gets (ADR-0034) asks again at `local`, which a grant covers or
does not. A listener hands over a connection for each accept the Worker waits on, a connection that arrives with no room is closed, and
each connection and datagram socket counts against the session's sockets. A component is not offered `listenSecure`. A taken-back grant ends every socket `'revoked'`, which stops the component where
it is rather than letting it retry, and the Worker's end closes every socket it held. The background instance is given sockets
the same way, so a node can sync there. What a declaration lists under `capabilities` (`net`, for one) is read at install, so the glue check lets a socket import through,
and grants nothing: each socket's reach is the grant of its kind, over the patterns the person accepted.
An install tests a component node in a host of its own before the person is asked, started like the host of an installed component
but with no network and no grant to read: its Worker is started `offline`, so glue that names `wasi:sockets` runs (a node that
reaches the network always does) and the host document refuses every socket the component opens as `denied`, which a component
reads as `PermissionDenied`. Glue that names `wasi:http` is refused there as everywhere. The vectors of the node's codes go through
the host's channel, so a vector that expects an answer from the network fails the node unless the author marked it `live`, which an
install skips. The host is ended and its storage cleared before the install goes on, and a component that fails a vector is never
added.

A component may also export `orivon:integration/background`, `run`, which keeps it working between calls. The browser starts it once, only
under the integration's Background execution grant, in a second instance that shares the host's files with the instance serving
`provider.call` and nothing else: no memory, no handle and no message crosses between them. A component without the export runs only inside calls,
and its world is `integration`; one that has it is built against `integration-with-background`.

The host's document starts the second instance when the host is up and the launch argument main sets says the switch is on, and starts it
again each time it ends, after a wait of one second that doubles up to a minute and starts over after a run that lasted a minute. It
tells the browser of every ending over the host's channel (`background-ended`, with the failure the run ended in or none), and the
browser counts each as the host having stopped: the third in ten minutes makes the integration failing and puts its host to sleep, which
ends both instances. The two instances are Workers of one document, so they are one host to the pool's cap.

## Errors

The errors are `OrivonError`'s: `'invalid'` for a malformed `provide` or `use`, `'denied'` for a code
the integration did not declare in `uses`, `'unavailable'` for a call
before `provide`, a function that throws or a failure a component returns, `'timeout'` past the deadline in the context when it has one, `'limit'` for
the in-flight bounds of `USE_LIMITS`.
