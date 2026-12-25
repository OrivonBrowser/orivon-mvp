# `src/preload/extension-apis/`: Orivon's own `chrome.*` namespaces

**What lives here.** The registry of namespaces Orivon adds to `chrome.*` in an extension's own
context (`apis.ts`), the type of what the library's renderer seam hands them (`crx.d.ts`), and
`register.ts`, which gives the list to the library's preload. Tied to Electron, entirely: every
entry runs in an extension page or service worker's main world.

**What it depends on.** The type `chrome` (`@types/chrome`) and
[`vendor/electron-chrome-extensions`](../../../vendor/electron-chrome-extensions/)'s
`src/renderer/extras.ts`, from `register.ts` only.

**What it must never import.** Anything from `src/main/`, `src/broker/` or `src/contracts/`, and
no module at all from an entry in `apis.ts` (see below).

## Design notes

**Each entry is one self-contained function.** The library runs an entry with
`contextBridge.executeInMainWorld({ func })`, which sends the function's source text and nothing
else: an import, a helper in the same file or any outer identifier is a `ReferenceError` in the
page. `tests/self-contained.test.ts` rebuilds every entry from `fn.toString()` against a fake
`__crx` and expects it to define at least one namespace without throwing.

**Constants live here too.** `declarative-net-request.ts` and `web-request.ts` add the constants and
enums the library's namespace of the same name lacks, because an extension reads them while its
service worker loads (a blocker builds its listener filter from `webRequest.ResourceType` and sizes
its regex rules from `MAX_NUMBER_OF_REGEX_RULES`). Their values come from the engine
(`vendor/firefox-dnr/src/dnr-limits.mjs` and `src/main/extensions/dnr/types.ts`), and their tests
compare them, so a changed limit fails here.

**`web-request.ts`** is the other entry that does more than add constants: it makes the nine
`chrome.webRequest` events real. A listener gets a number from this context and is registered with
main (`webRequest.addListener`); main sends each matching request over the one
`webRequest.dispatch` event, and a blocking listener's answer goes back through `webRequest.reply`,
cut down to `cancel`, `redirectUrl` and a complete header list. Main sends the event's name with every
dispatch, and a dispatch for a number this context does not hold, or holds under another event, is
answered at once with `{ gone: true }`: a request never waits on a listener that is gone, and main
forgets the registration. The dispatch event is subscribed as the namespace is built, so a page
that reloaded answers for its older document before it adds a listener, and numbers start at a
random offset so a new document never reuses an older one's. `onActionIgnored` stays inert, and `handlerBehaviorChanged` is a
no-op because main reads every listener's answer fresh. Main's half is
[`../../main/extensions/web-request-dispatch.ts`](../../main/extensions/web-request-dispatch.ts).

**`runtime.ts`** is the one entry that also answers a question of main's. `getManifest` returns the
`declarative_net_request` the loaded copy keeps under `x_orivon_declarative_net_request`, and in a
service worker `onInstalled` fires from details main parked at install (`runtime-installed.ts`,
asked once through `runtime.takeInstalled`).

**`side-panel.ts`** defines `chrome.sidePanel` only when the manifest declares the permission, with strict
calls (a rejection carries main's own message) and the `onOpened` and `onClosed` events. It sends no claim of user
activation: this entry runs in the extension's own world, where such a claim can be forged, so main decides from the
input the browser itself saw (`src/main/extensions/side-panel-gesture.ts`). `permissions.ts` does send the claim,
and main requires that same input besides it before it raises the sheet.

**What an entry may use.** `globalThis.__crx` (`crx.d.ts`): `declares(permission)`, `call(name)`
for a main-side handler, `event(name)` for an event main routes, and `define(ns, build)`. Whether
a permission is granted is main's answer; `declares` only says the manifest asks for it.
`__crx` and the library's `electron` bridge are deleted, and `chrome` is locked, after the last
entry has run.
