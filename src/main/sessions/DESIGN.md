# `src/main/sessions/`: design notes

## An app is asked for a website's permissions

An app's permissions from its manifest are answered by its grants; every other name a per-site asker owns, and
notifications, are asked of it as of any website, with the same stored answer
([ADR-0133](../../../docs/decisions/ADR-0133-an-orivon-permission-takes-no-ordinary-web-function-away.md)). A website that
later becomes an app keeps the answers it was given: they are the person's about that origin, and the manifest adds
permissions without replacing them.

## A click on a notification, and `window.focus()`

The system tells the page of the click and main of nothing, and the page's `window.focus()` reaches nobody, so the
page's own world holds the first half of the rule (`../../preload/notification-focus.ts`: a trusted click on a
notification it constructed, within a second) and `notification-focus.ts` here the rest: a tab's top page, on a site the
person lets notify, once a second. A compromised renderer could ask without a click; it gets its own tab shown, on a
site already allowed to interrupt. A service worker's notification is not covered: Electron shows none.

**A tab capture is granted only while the captured tab shows a web page.** The request handler is given the captured
tab, never the requester, and a `desktop` request has the same shape, so a tab moved to the extension's own page would
pass every other test. `tab-capture-media.ts` reads the committed main frame, and a redeemed grant answers no other.

**The local node gate judges a name by what it resolves to.** A request to a held port on a name is cancelled when an
answer is this computer. It is asked only where `resolveProxy` answers `DIRECT`: behind a proxy the proxy looks the name
up, and asking here would tell this computer's resolver.

## Requests a session cancels whatever the page's policy says

`local-node-port-gate.ts` cancels, in every session, a request from any page to a loopback port a local node holds
(`local-node-ports.ts` is the pure decision), so no page can time a node that keeps what it fetched.

`app-socket-gate.ts` cancels, on each session an app is served from and each that websites run in, a WebSocket that a page of a served app's origin
opens outside its own host and its `tcp.connect` grant, whether or not the page carries the served CSP: a document a
service worker made carries none. The decision is
[`../../broker/policy/app-socket.ts`](../../broker/policy/app-socket.ts), and it admits what `connect-src` admits.
A dedicated worker's socket names its page's frame and is judged with it; an extension's frame is left to its own policy.
Electron (44, measured) shows a session no WebSocket of a shared or service worker, so only the policy of the worker's
script, or of the page that made a `blob:` one, bounds those.
