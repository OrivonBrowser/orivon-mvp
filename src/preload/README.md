# `src/preload/`: the privilege boundary

**What lives here.** Sixteen preload scripts at sixteen privilege levels (`app.ts`, `shell.ts`, `newtab.ts`,
`permissions.ts`, `site-info.ts`, `overlay.ts`, `split-frame.ts`, `drop-catcher.ts`, `storage-carry.ts`, `internal.ts`, `embed.ts`,
`child-host.ts`, `integration-host.ts`, `integration-panel.ts`, `agent-panel.ts` and `extension-api.ts`), the Account's panel focus move (`panel-focus.ts`), the
app-tab wiring they share (`manifest-hint.ts`, `expose-shim-globals.ts`, `expose-fetch-route.ts`,
`page-buffer.ts`, `embed-event-relay.ts`, `page-visibility.ts`, `no-drag-regions.ts`, `display-capture.ts`, `display-canary.ts`, `hid-announce.ts`, `permission-query.ts`, `webgpu-ask.ts`, `ordinary-tab.ts`, `navigation-source.ts`, `worker-control.ts`), the Web3 mark watcher (`mark-watch.ts`, `mark-face.ts`, `mark-guard.ts`), the sign-in form watcher (`form-watch.ts`, with
the decisions it makes in `login-fields.ts`), the app-tab key report (`page-keys.ts`, `find-chord.ts`), the integration host's surface (`integration-host-surface.ts`: which document it is declared to run in, and the isolated world's half of the host's channel; `integration-host-world.ts`: the one self-contained function that stands `window.orivonIntegration` in the main world, where a page's functions run and the code they throw is read; `integration-host-component.ts`: a component's document provides each code of its launch by handing every call to the component's Worker, through that same function; `integration-host-net.ts` and `integration-host-net-world.ts`, the same split for `orivonIntegration.net` in the host of an egress integration, given to a page host launched with the net argument, and to a component's Worker only; `integration-host-tunnel.ts` and the tunnel part of `integration-host-net-world.ts`, `orivonIntegration.provideTunnel` in the host of a tunnel integration, given only to a host launched with the tunnel argument: the isolated world receives the port of each stream and copies, bounds and sends what the page writes, and the main world pipes the page's streams to it), and
`orivon-error.ts`, the plain-object error shape [`surface/`](surface/) and [`ports/`](ports/)
share. The narrowest and most security-critical surface in the repository. Tied to Electron,
entirely.

| Folder | Holds |
|---|---|
| [`extension-apis/`](extension-apis/) | The namespaces Orivon adds to `chrome.*`, injected by `extension-api.ts` |
| [`surface/`](surface/) | `window.orivon`'s page surface and its main-world installer |
| [`ports/`](ports/) | The isolated-world per-socket state machines that installer wraps |
| [`routed/`](routed/) | ADR-0017's routed network path: the main-world `fetch`, `XMLHttpRequest`, `EventSource` and `WebSocket` |

**Breaking an app.** What a working app relies on is a row of
[`test/app-behaviours/catalogue.md`](../../test/app-behaviours/catalogue.md), proven by an end-to-end spec, so a
change here that breaks one fails a test that names it. A new or changed capability needs its rows and specs
([README](../../test/app-behaviours/README.md)); CI fails a capability kind that has no line in the catalogue's coverage table.

**What it depends on.** `electron` (via `require`: these are CommonJS),
[`src/contracts/`](../contracts/) for types, and, from `expose-shim-globals.ts` only,
[`src/shim/globals.ts`](../shim/globals.ts): the one shim file with no `electron` import and no
free identifier, so it can run in a preload and go to `contextBridge.executeInMainWorld`
unchanged (A151). `child-host.ts` imports [`src/shim/worker/host.ts`](../shim/worker/host.ts)
(ADR-0046): the one other shim file this directory reaches into, since the host runs that
logic itself rather than exposing anything to a main world. `extension-api.ts` also imports
[`../../vendor/electron-chrome-extensions/src/preload.js`](../../vendor/electron-chrome-extensions/src/preload.js)
unmodified, so [`vendor/`](../../vendor/) is a dependency of this directory too. A preload may also import one renderer file, as text: [`../renderer/pages/shared/web3-marks.css`](../renderer/pages/shared/web3-marks.css)`?raw`, to draw a Web3 mark in a document of its own. That sheet is plain CSS with no `@import` and no `url()` for this reason, its test serves the import through Vite, and `../renderer/pages/shared/css-text.d.ts` types it.

**What it must never import.** [`src/broker/`](../broker/): a preload runs in the renderer
process, where broker logic would fail or, worse, appear to work. Nothing under `src/main/`,
with one exception: [`../main/channels.ts`](../main/channels.ts), a zero-dependency leaf of
string constants, safe in either process and the one neutral home for a channel name shared
across this boundary; and [`../integrations/host-protocol.ts`](../integrations/host-protocol.ts), the messages of an integration
host's channel and their checks, which reads a code with the pure parser of
[`../broker/policy/standard-code.ts`](../broker/policy/standard-code.ts) and a name with the rule of
[`../standards/type-spec.ts`](../standards/type-spec.ts) (`isUsableName`), which imports only the contracts' limits, and holds no state and no Electron. The integration host's
surface also reads [`../protocols/resolution/progress.ts`](../protocols/resolution/progress.ts) for `lineOf` and `fractionOf`, the one cleaning rule for a
progress line, which is pure and imports nothing.

**Owner stream.** `broker` for `app.ts`, `orivon-error.ts`, `surface/`, `ports/` and `routed/`;
`shell` for `shell.ts` and `newtab.ts`.

| File | Loaded by | Exposes |
|---|---|---|
| `app.ts` | every ordinary tab | `./page-dialogs.ts`'s `prompt` wrapper; `./ordinary-tab.ts`'s `exposeOrdinaryTabSurface()` only from the top frame (`./frame.ts`'s `inMainFrame()`): `window.orivon` and what depends on it -- none of that on a `chrome-extension:` page, which still gets the `prompt` wrapper |
| `shell.ts` | only the chrome view, and only at the URL `--orivon-shell-url` names | Tab commands, typed by its `OrivonShell` |
| `wallet-popover.ts` | only the wallet popover (`src/main/wallet/wallet-popover.ts`), and only at its expected URL | `orivonWallet`: the view, a copy of a row's address, the account and the network shown, the buttons into the wallet page, and a push on every change; `src/main/wallet/wallet-popover-ipc.ts` re-verifies the sender on every call |
| `networks.ts` | only the Available networks popup (`src/main/networks/networks-panel.ts`), and only at its expected URL | `orivonNetworks`: the cards, a card's switch, a report of a card that failed (the card's name only), a push on every change; `src/main/ipc/networks-ipc.ts` re-verifies the sender on every call |
| `overlay.ts` | only an overlay view (`src/main/overlays/overlay-view.ts`), and only at the exact URL main built for it | `orivonOverlay`: which overlay this is, `ready`, `request`, `size`, `close` and `onEvent`; `src/main/overlays/overlay-ipc.ts` re-verifies the sender on every call, and the host runs only the handler of the overlay the view was built for |
| `integration-panel.ts` | only an Account's panel in a confirmation or its setup (`src/main/integration-host/confirm-panel.ts`), in its main frame at the address main opened it at (`--orivon-panel-url=`) | `orivonPanel`: `context()` (the code, the facts and the operation id, or null when the panel was opened with no request, an Account's setup), `reject(reason)`, `setHeight(px)` and `onClose(listener)`; each call waits at most five seconds for the browser's reply, and nothing in it can confirm. `src/main/integration-host/panel-channel.ts` re-verifies the sender by frame identity and address on every call |
| `agent-panel.ts` | only the panel of the agent that comes with the browser (`src/main/agent-panel/agent-panel.ts`), in its main frame at the address main opened it at (`--orivon-agent-panel-url=`); an installed agent's panel has none | `orivonAgentPanel`: `saveFolder(files)`, which hands the files the panel was sent to the browser and resolves to how the save ended. It reads whether the press that asked is still fresh (`navigator.userActivation`) and says so to the browser; it cannot choose the folder, and the reply waits for the person's choice, so its bound is ten minutes. `src/main/agent-panel/folder-export-channel.ts` re-verifies the sender by frame identity and address, plans the files again and asks the person for the folder |
| `split-frame.ts` | only the view behind a split (`src/main/shell/split-frame.ts`) | `orivonSplit`: what to draw, whether the window is a private one, and drag the divider to a place or reset it |
| `drop-catcher.ts` | only the transparent view over a window's page while a tab is dragged (`src/main/shell/drop-catcher.ts`), and only at its expected URL | nothing: it listens for the drag's events on its own document and reports where they were to main; only a drag carrying the tab type is touched |
| `storage-carry.ts` | only a hidden page of the storage carry (`src/main/storage-carry/carry-pages.ts`), in the top frame and at the exact URL main built for it | nothing: it hands the page the message port main sends it, in a message that names the carry's nonce, so the carry's script can take it; a page that is anywhere else gets nothing |
| `internal.ts` | only a tab the shell opened as one of its own pages (`src/main/pages/`: Settings, History, ...) | `orivonInternal`: one `request(domain, command)` and one `onEvent`, after checking the document's scheme and host against the page the shell named; `src/main/pages/internal-ipc.ts` decides on every call what the page may reach |
| `site-info.ts` | only the per-site popup (`src/main/permissions/site-info-panel.ts`) | `orivonSiteInfo`: this site's info, switches, picked paths and browser data, and where the site loads from (`setLoadFrom`, `setCrossCheck`, `openLoadOrder`) |
| `embed.ts` | only a page an app shows inside itself (`src/main/embed/embed-host.ts` sets it on every `<webview>` guest; ADR-0039) | Nothing on `window`: runs the script set with `orivon.web.setEmbedScript` before the page's own code, handing it `orivonEmbed`; also installs `./page-dialogs.ts`'s wrapper, so the shown page's `prompt` is asked in the app's tab |
| `child-host.ts` | only the hidden child host (`src/main/children/child-host.ts`; ADR-0046), and only at its own `/.well-known/orivon/child-host` document | Nothing on `window`: builds `orivon` in this isolated world alone and runs `src/shim/worker/host.ts`'s relay over the ports main connects |
| `page-dialogs.ts` | every tab preload (`app.ts`, `newtab.ts`, `internal.ts`), and the embed guest's top frame | Nothing new on `window`: a `Proxy` over the page's own `prompt` (Electron's renderer throws for it, and the dialog event main listens to is never raised for it; `alert` and `confirm` are answered from that event, `src/main/shell/page-dialogs.ts`) that blocks on `PAGE_DIALOG_CHANNEL` until main has the person's answer, so the page keeps its synchronous contract and `toString` and the property's descriptor are the platform's. A reply that is not a string reads as Cancel, and so does a call Chromium would have ignored: the page being left, read from `window.event` through the getter taken before page scripts run (a page can replace the property), or a top-level document with an opaque origin. It registers no listener on the window |
| `frame.ts` | every tab preload | `inMainFrame()`: a tab's preload runs in its top frame only (`nodeIntegrationInSubFrames` is off), and what it exposes asks here first, so a setting that ran it in a subframe would not hand that frame `window.orivon`. A preload that cannot tell which frame it is in counts as a subframe |
| `newtab.ts` | only a fresh tab (`src/main/shell/tabs.ts`'s `createTab()` with no `url`) | Read-only bookmarks, this profile's Featured choices, the picture behind the page (its bytes, and a ping when it changes), the newer release on offer for the update button (its two versions, a ping when that changes, and a press that takes no argument), and navigate-this-tab; otherwise the same `exposeOrdinaryTabSurface()` as `app.ts` |
| `worker-control.ts` | `./ordinary-tab.ts`, so every ordinary tab | Nothing on `window`: when a service worker controls the top frame's document, tells main its address (`WORKER_CONTROL_CHANNEL`), read from `navigator.serviceWorker.controller` in this isolated world where the page's scripts cannot change it; main uses it to attribute a page the site's own worker answered (`src/main/sessions/worker-control.ts`, ADR-0113). Sends nothing for a document no worker controls |
| `embed-event-relay.ts` | `./ordinary-tab.ts`, so every ordinary tab | Nothing on `window`: turns the shell's notice that a page shown in a `<webview>` asked for a window or started a download (`EMBED_EVENT_CHANNEL`, ADR-0047) into a bubbling `orivon-popup` or `orivon-download` event on the element, dispatched in the main world so the page can read `detail`; idle until main sends, and a page cannot send on that channel |
| `display-capture.ts` | `./ordinary-tab.ts`, so every ordinary tab and app tab, top frame only; never an extension's own page or an embed | Nothing new on `window`: a `Proxy` over the page's `MediaDevices.prototype.getDisplayMedia` (and over the `clone` of a stream or track it handed out) that asks main for the screen-share picker, then has the isolated world arm the ticket, make a canary call that main refuses and reports (`display-canary.ts`), and start the one real call, which a closure made at document start runs in the page's world (so the page's `CaptureController` binds), and takes the stream from a detached element the closure returns. `toString`, `name` and the descriptor stay the platform's. Keeps every track it handed out so Stop reaches them and reports when all ended (`DISPLAY_CAPTURE_*` channels, `src/main/display-capture/`); for a share chosen in the system's dialog it also holds one clone on the source for the share's life and resolves the page's call at the capture's first frame. A page that goes around it is refused in main |
| `permission-query.ts` | `./ordinary-tab.ts`, so every ordinary tab, top frame only; and `extension-api.ts`, for the top frame of an extension's own page (which the tab surface skips) | Nothing new on `window`: a `Proxy` over the page's `Permissions.prototype.query`, taken in the main world before any page script. When the engine's own answer is `denied` it asks main on `PERMISSION_QUERY_CHANNEL` what a request would do, and when main says the person would be asked it hands the page the engine's own `PermissionStatus` with an own `state` getter that reads `prompt` for as long as the engine reads `denied` (events, `onchange` and `instanceof` stay the platform's). It can only turn `denied` into `prompt`, and any failure leaves the engine's answer. Every native it uses is captured at install and none is read when a query runs, so a page that scuttles its globals (LavaMoat) still gets its answer. No service worker and no subframe is wrapped |
| `webgpu-ask.ts` | `./ordinary-tab.ts`, so every ordinary tab, top frame only | Nothing new on `window`: a `Proxy` over the page's `GPU.prototype.requestAdapter`, taken in the main world before any page script, that makes the platform's own call first and then asks main on `WEBGPU_ASK_CHANNEL`, telling it only whether an adapter came back. The page's promise settles with that adapter when main answers exactly `true` and with `null` otherwise, and with `null` too when asking fails, so a site's own fallback runs. Nothing exists in an insecure context (`GPU` is undefined) and nothing is installed in a subframe. Every native it uses is captured at install and none is read when a call runs, and a failure to chain on the adapter gives `null` from a promise the page cannot reach. It is the question, not a boundary: Electron 44 reports no WebGPU request to the browser process, so this is the one place a request is seen (ADR-0106), and a page that changes its own globals (a `then` on `GPUAdapter.prototype` or `Object.prototype` takes the adapter as Chromium resolves it), a frame, a worker, a page shown in an embed (`<webview>`) and an extension's page all get the adapter unasked (*provisional*) |
| `hid-announce.ts` | `./ordinary-tab.ts`, so every ordinary tab, top frame only | Nothing on `window`: when main says (`HID_ANNOUNCE_CHANNEL`) that the person just allowed a USB HID device (ADR-0068), runs a closure in the page's world that finds it in the page's own `navigator.hid.getDevices()` and dispatches a `connect` event on `navigator.hid` with an own `device` property, because Electron 44 builds the event with a null `device`. A page cannot send on that channel, and a device the page's `getDevices()` does not list is never announced |
| `no-drag-regions.ts` | `./ordinary-tab.ts`, so every ordinary tab, top frame only; never an extension's own page | Nothing on `window`: inserts one user-origin `!important` sheet that makes every element `-webkit-app-region: no-drag`, so a page's drag region cannot take a real press from the controls in it. See Design notes |
| `page-visibility.ts` | `./ordinary-tab.ts`, so every ordinary tab, top frame only; never an extension's own page | Nothing new on `window`: replaces the page's `Document.prototype` getters for `visibilityState`, `hidden`, `webkitVisibilityState` and `webkitHidden`, installed in the main world before the page's scripts, so a tab out of sight reads hidden and sees one `visibilitychange` per change, as in Chrome; it also wraps `WakeLock.prototype.request` so the screen locks a hidden tab holds are released (Design notes). The state is a closure; the shell's message (`TAB_VISIBILITY_CHANNEL`) reaches it through a per-document event name no page script is told. A page that tampers with it only fools itself |
| `form-watch.ts`, `login-fields.ts` | `./ordinary-tab.ts`, so every ordinary tab, top frame only | Nothing on `window`: reports a page's password fields, the box a person focused and a submitted sign-in over `FORM_WATCH_CHANNEL`, and writes the account a person chose in Orivon's chooser into the page's own fields when main says so on `FORM_FILL_CHANNEL`; inert until main's config turns it on, and a page can neither ask it for a value nor trigger a fill |
| `mark-watch.ts`, `mark-face.ts`, `mark-guard.ts` | `./ordinary-tab.ts`, so every ordinary tab, top frame only at an http(s) address; never an extension's own page | Nothing on `window`: finds the page's `<orivon-mark>` elements, tells main (`MARK_WATCH_CHANNEL`) which subject each names and draws what main answers (`MARK_FEED_CHANNEL`) into a span it makes inside each element, with a closed shadow root on the span and a user-origin `!important` sheet that keeps the element visible and sets the span's inherited text properties to the browser's own, so a page's font, text fill or case never reaches the label; the drawing is as wide with a provider's warning as without. Fires the page's `orivon-mark-change` only when main sent a result (the page holds the grant). Inert until main's config; a page can neither ask it for anything nor send it a draw |
| `page-keys.ts`, `find-chord.ts` | `./ordinary-tab.ts`, top frame of an app tab only | Nothing on `window`: when a `Ctrl+F` (`Cmd+F` on macOS) reaches the end of the page's own handlers without `preventDefault`, sends `{ command: 'find.open' }` over `PAGE_KEY_CHANNEL`; `src/main/shortcuts/page-key-ipc.ts` accepts it only from the top frame of the tab in front, on a registered app's tab, at five a second |
| `expose-fetch-route.ts`, `expose-shim-globals.ts`, `expose-child-host-connect.ts` | `./ordinary-tab.ts`, shared by `app.ts` and `newtab.ts`'s fallback | On an app tab only: the routed network path, `process`/`global`/`setImmediate`/`clearImmediate`/`Buffer`, and (ADR-0046) a registered-symbol bridge (`start`/`send`/`kill` closures, never the raw port -- T17) letting the page reach its app's child host with no new global; each closure applies `window.orivon`'s own page-caller check (ADR-0045), so an extension's script in the page cannot start, message or kill the app's children |
| `expose-ethereum.ts`, `surface/ethereum.ts` | `./ordinary-tab.ts`, top frame of an ordinary tab only; never an extension's own page, never a subframe | `window.ethereum` and the EIP-6963 announce (`Orivon`, `org.orivon`): a serialised installer run in the main world between `exposeOrivon()` and `exposeFetchRoute()`, so the page-caller check it reads once from the internal slot is the one `window.orivon` uses. The isolated world hands it one closure that sends `compat.ethereum` and never rejects (an error crosses `contextBridge` as data); a request from an extension's script in the page's world is refused 4100, and so is a listener from one. A listener for `accountsChanged`, `chainChanged`, `connect` or `disconnect` starts a long poll (`compat.awaitEvent`, in the installer, asked again while a listener is left and never cancelled: main ends each wait) |
| `expose-nostr.ts`, `surface/nostr.ts` | `./ordinary-tab.ts`, top frame of an ordinary tab only; never an extension's own page, never a subframe | `window.nostr` (NIP-07 with `nip44`; `nip04` answers `unavailable`): the same kind of serialised installer, run after `exposeEthereum()` and before `exposeFetchRoute()`. The isolated world hands it one closure that sends `compat.nostr` and never rejects; a request from an extension's script in the page's world is refused `denied` |
| `expose-bitcoin.ts`, `surface/bitcoin-provider.ts` | `./ordinary-tab.ts`, top frame of an ordinary tab only; never an extension's own page, never a subframe | `window.OrivonProviders.BitcoinProvider` and its entry in `window.btc_providers` (`Orivon`; an existing list another script made is appended to, never replaced): a serialised installer run in the main world after `exposeOrivon()` and before `exposeFetchRoute()`, like the Ethereum one. A request answers as JSON-RPC data (`{ jsonrpc, id, result }` or `{ jsonrpc, id, error: { code, message } }`) and never rejects, because that is how sats-connect reads it; the isolated world hands it one closure that sends `compat.bitcoin` |
| `expose-webln.ts`, `surface/webln.ts` | `./ordinary-tab.ts`, top frame of an ordinary tab only, after the Bitcoin provider; never an extension's own page, never a subframe | `window.webln` (WebLN's `enable` and `sendPayment`; every other method rejects `not supported`): a serialised installer run in the main world between `exposeOrivon()` and `exposeFetchRoute()`, for the same reason as `window.ethereum`. The isolated world hands it one closure that reads the click in its own world (the page cannot rewrite `userActivation` there), starts the payment with one `compat.webln` call and follows it with status polls like `orivon.pay`'s, and never rejects (an error crosses `contextBridge` as data) |
| `expose-language-model.ts`, `surface/language-model.ts`, `surface/language-model-core.ts` | `./ordinary-tab.ts`, top frame of a tab whose page is a secure context, a website's or a Web3site's, after `window.webln`; never a page that is not a secure context, an extension's own page or a subframe | `window.LanguageModel`, the web's Prompt API (`availability`, `create`, and a session's `prompt`, `promptStreaming`, `append`, `clone`, `destroy`, `measureInputUsage`, `inputUsage`, `inputQuota`) over `LLM_0_1`'s `respond`. The page-facing class is a serialised installer run in the main world between `exposeOrivon()` and `exposeFetchRoute()`, and holds no state of its own beyond a closure's `WeakMap`; the sessions live in the isolated world (`language-model-core.ts`), which hands back plain data, never a thrown error, and reads the click there. Every round trip is one `orivon.use` makes (`use.request`, `use.call`, the stream), so the question, the deadlines, the daily budget and the words of a refusal are the browser's (the question a website's call raises says more than a Web3site's, `src/main/consent/website-warning.ts`); `use.request` is sent with `ask: false` to learn whether the grant is held without raising a question. `surface/language-model-usage.ts` counts the tokens of a conversation, `surface/language-model-errors.ts` maps a refusal to the `DOMException` a page reads, and `surface/language-model-wire.ts` types what crosses between the two halves. What it tells main is one word at a time on `PROMPT_API_COUNT_CHANNEL`, for the report's counts |
| `extension-api.ts` | registered as both a `'frame'` and a `'service-worker'` preload on the default session (`src/main/extensions/extension-host.ts`'s `createExtensionHost`, wired from `extensions-subsystem.ts`); injects `chrome.*` only on a `chrome-extension:` page or a `chrome-extension:`-scoped service worker (its URL read from the worker's main world: a worker's preload realm has no `location`), nothing elsewhere; on the top frame of an extension's page it also installs `./permission-query.ts`'s wrapper | `chrome.*` (`vendor/electron-chrome-extensions`'s `injectExtensionAPIs`), plus a health check that reloads a worker whose first `chrome.*` injection missed (`extension-sw-preload-recovery.ts`, A289) |
| `vendor/electron-chrome-web-store/src/renderer/chrome-web-store.preload.ts` (not under this directory) | registered as a `'frame'` preload on the default session (`src/main/extensions/store-runner.ts`'s `startWebStore`); runs only on the top frame at exactly `https://chromewebstore.google.com` | `chrome.webstorePrivate` and `chrome.management`, defined so the renderer's own `chrome.*` rebuild cannot restore the native objects, and the `chrome.runtime` extras the store page's own script expects (`store-overrides.ts`); started in every window, a private one with installs refused |

`shell.ts`, `permissions.ts`, `site-info.ts`, `overlay.ts`, `split-frame.ts` and `newtab.ts` each check
`location.href` against the URL main passed them (`--orivon-shell-url` and its siblings) before exposing
anything. The chrome view, the popups and the split view are also locked to that document
(`src/main/shell/lock-navigation.ts`); a fresh tab is not, since it navigates. Main re-verifies the sender on
every call: `ipc.ts`'s `isFromChrome` by frame identity and URL, `newtab-ipc.ts` by URL, `networks-ipc.ts`, `wallet-popover-ipc.ts`,
`overlay-ipc.ts` and `site-info-ipc.ts` by identity and URL (A269), and site-info fixes the origin itself.

## The rule that governs this directory

**The raw `MessagePortMain` never crosses into the main world.** [`ports/`](ports/) holds it in
the isolated world behind plain closures, and `surface/main-world-socket.ts` builds the page's
streams over those closures. The threat and the measurement: [`ports/README.md`](ports/README.md).

## Design notes

**Whether a tab is an app tab is fixed when its view is built.** `src/main/shell/tab-view.ts`'s
`appTabArgsFor` asks `Broker.app.isRegisteredSync` once, at `WebContentsView` construction, and
passes `--orivon-app-tab` in `additionalArguments`; `expose-fetch-route.ts` and
`expose-shim-globals.ts` read it synchronously off `process.argv`. `window.orivon` reaches every
ordinary tab, so routing whenever `orivon.net` exists would break every cross-origin `fetch()` on
the open web, and awaiting `orivon.app.manifest()` in the main world would race the page's first
script. The known, permanent limitation: an origin registered after its tab's view was built
keeps the old answer until a navigation swaps in a fresh view, so an app installed during its
own first visit gets routing and shimmed globals from its next navigation.

**`mark-face.ts` draws into a span of its own, never into the element.** A page can register `orivon-mark` as a custom element
before the preload runs and read a closed root attached to the element through `ElementInternals.shadowRoot`, and a
declarative closed root the page seeded is adopted by `attachShadow` without an error. The watcher makes a `<span>` inside the
element, attaches the closed root to it, and checks on every scan that the span is still the element's child and carries the
attribute the guard sheet names, drawing a fresh one when the page moved or removed it. Nothing in the root's `:host` rule varies
with the result: `getComputedStyle` of the host returns every `:host` declaration, and the result is the grant's to give. The
guard sheet is user-origin `!important` and lists properties, never a `:has()` rule, because a `:has()` on ancestors would rewrite
the page's own layout. A page can still hide, cover or distort a mark through an ancestor, which is why a real mark is the one a
trusted press opens a card for.

**A method the broker cannot serve is left off `window.orivon`, never wired to fail:** a method
that always threw `'invalid'` would be worse than a method that is not there.
[`surface/README.md`](surface/README.md) names what this leaves off today.

**Every global installed on an app's window keeps the platform's own property descriptor,
`orivon` excepted:**
[ADR-0021](../../docs/decisions/ADR-0021-page-globals-carry-the-platform-descriptor.md).
`npm run check:page-globals` fails the build on a locked one.

**Why `Buffer` reaches the page inlined into [`page-buffer.ts`](page-buffer.ts)'s installer.**
`executeInMainWorld` serialises a function alone, so the installer cannot import `buffer`;
`electron.vite.config.ts`'s `pageBufferPackage` writes the package (resolved from
[`../shim/polyfills/buffer.ts`](../shim/polyfills/buffer.ts)) into its body at build time.
Measured in a headless Electron 44 tab under five page CSPs (none; the served bundle's own;
`script-src 'self' 'unsafe-inline'`; nonce-only; nonce plus Trusted Types), this defines `Buffer`
before the page's first inline `<head>` script, and the page can still assign over, shadow and
delete it. Two other routes were measured and rejected:

- **The `Function` constructor in the main world** fails silently without `'unsafe-eval'`, which
  an app tab can lack: developer mode appends Orivon's policy to the dev server's own, so the
  stricter applies.
- **`webFrame.executeJavaScript`** passed all five, but that it runs before the page's scripts is
  observed behaviour of a promise-returning call, not a contract. `executeInMainWorld` is
  synchronous by contract, and a failure throws where it can be logged.

**The routed path's shared slot, its numbers and its divergences from a browser** (which
ADR-0017 requires be written down) are in [`routed/README.md`](routed/README.md)'s Design notes.

**[`child-host.ts`](child-host.ts) is the one preload whose build needs
`wrapSandboxedPreloadBody`** (`electron.vite.config.ts`, applied to the child host's preload, the one that bundles shim code; every other preload's output is left as built). It
alone pulls in `../shim/child-process/child.ts`, whose `stream` import brings in a bundled
`readable-stream`, whose own `require('buffer')`/`require('util')` resolve through
`shimNodeSpecifiers` to the shim's polyfills -- landing a real, unwrapped top-level `Buffer`
declaration in the bundle, which collides with Electron's own sandboxed preload environment
(measured: it binds `Buffer` as one of the function parameters the preload's own body runs
inside). `wrapSandboxedPreloadBody`'s own doc comment has the fix.

**[`child-host.ts`](child-host.ts) patches `process.nextTick` before ever calling into `host.js`.**
Electron's sandboxed preload gives a real, but partial, `process` (measured: `versions`,
`platform`, `env`; no `nextTick`), unlike a page or a Worker, where this repository's own shim
installs a complete one. ES imports are hoisted, so `host.js`'s own module graph has already
evaluated by the time this file's patch line runs -- harmless here, since nothing in that graph
calls `process.nextTick` at module-evaluation time, only later, deep inside `readable-stream`'s
`Readable`/`Writable` internals, reached once a spawnSync's own stdout/stderr piping or close
path actually runs. The patch only has to land before THAT, which every line below the import
already satisfies. Unpatched, that call throws `TypeError: process.nextTick is not a function`,
wire-carried back to spawnSync's own caller as an unexplained spawn failure.

**[`page-visibility.ts`](page-visibility.ts) answers for the tab's top frame only.** A view taken off its
window is never told by Electron that it is hidden, so the shell sends the answer
([`tab-visibility.ts`](../main/shell/tab-visibility.ts)) and this file makes the page's own visibility
properties follow it; why the browser reports a background tab this way is in the
[decision log](../../docs/decisions/decision-log.md). Known limit: a subframe keeps the browser's own answer
(`visible`), because a tab's preload does not run in subframes, so an embedded player or widget that backs off
on `document.hidden` still runs at full rate in a background tab. The state is also unset until the first message
after a document loads, so a page's first scripts in a background tab can read `visible` for an instant.

**The same file releases a page's screen wake locks when the tab is hidden, because Chromium will not.** The Screen
Wake Lock API ends a lock when its document is hidden, but that works from Chromium's own state, which a tab behind
another never leaves (measured: the lock was still held eight seconds after another tab came to the front). So the
file wraps `WakeLock.prototype.request` to remember the sentinels it hands out, releases them with the browser's own
`release` when the shell says hidden, and refuses a request made while hidden with `NotAllowedError`. The gate grants
the lock only to a tab's top frame (`ADR-0090`) for this reason: a frame has no such wrapper. Taking the wrapper out
leaves the grant unsafe, and `test/app-behaviours/e2e-app-wake-lock.test.ts` is the check that fails.

**[`no-drag-regions.ts`](no-drag-regions.ts) makes every element `no-drag`, on purpose, and that costs a little.** Electron's hit test answers "caption" for the rectangles a page reports, and it runs before the page sees a press, so only a press from the display shows the bug (a debugger click does not). No selector narrower than `*` is complete: a region carves out only boxes that say `no-drag` after it, so any control, custom click target or shadow-tree element inside a drag region would stay dead. Measured on a page that re-lays-out every frame, main-thread time per frame went from 8.4 to 10.1 ms at 3,000 nodes and from 50 to 63 ms at 30,000, with layout and style time unchanged; one fixed, viewport-sized `no-drag` box last in the document recovers none of it at 3,000 nodes, so the cost is a document having any region at all, not the per-element part. A page that does not re-lay-out each frame pays nothing per frame. Detecting a declared drag region first (stylesheets, inline styles) would avoid the cost, and would miss rules a script inserts later.

**[`integration-host-surface.ts`](integration-host-surface.ts)'s `progress` is paced and cleaned in the page's own world before a line
leaves it, for every call alike.** Per call it sends at most four lines in any second and keeps only the latest of those it had to hold
back, so a loop that reports a thousand times a second costs four messages. It does this work for every call in flight, because a call
that skipped it would take measurably less time and so tell its integration that no screen shows it; main drops what nobody listens to. It
forgets a call when its reply or its cancel is posted. The function the integration holds never throws and returns nothing whatever it is
given (`integration-host-world.ts`'s `progressFor` passes strings and numbers on and nothing else). A call from outside the page, in the
component seam, is given a function that does nothing: it serves no load.

**[`integration-host-world.ts`](integration-host-world.ts) carries a thrown function's words out beside its code.** A function of an integration that throws is answered with the code it
threw (`'unavailable'` for any other) and, when the thrown value is a text or an `Error`, its message, cut at 2,048 characters in the page's own world; `integration-host-surface.ts` cleans
it again (control characters and runs of white space become one space) and posts it as the `detail` of the failed reply. Main writes it to the debugging log and never hands it to the asker. A
message that is missing, is no text or cannot be read (a getter that throws) is left out, and the call is answered as it always was.
