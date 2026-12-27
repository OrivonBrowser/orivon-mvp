# Design notes: sessions

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**[`worker-settle.ts`](worker-settle.ts): the bounds, the retry and the held worker script (`ADR-0113`).** Each wait is bounded (`website-workers-subsystem.ts`'s `LIMITS`, *provisional*): a bound that runs out leaves the origin unsettled, its worker's answers without grants and a report note (`origin-unsettled`), and the next attempt follows after a delay doubling from 3 s to a minute. A worker script the shell served is held by `../verifier/partition-stamp.ts`'s `installWorkerScriptGuard` until the origin settles (`app-workers.ts`'s `holdsWorkerScript`) and cancelled after 20 s, so a registration never races the removal. In a partition of its own, the session's pages are the earlier build's until dealt with: one at an `https:` address of the app loads again, any other (`about:blank`, `blob:`) is closed, as is one that turns to one before step 3. A first visit loads its tab as the app without waiting for the removal, and the settling waits for that tab until it shows the shell's document or is gone: closed, or left the origin (a tab that takes the app's own view keeps the page it was sent in from on a blank page). A page opened and closed wholly between two looks of the settling (when the serving begins, and when the host has been heard) is not seen.

**[`local-node-port-gate.ts`](local-node-port-gate.ts) refuses a page the loopback ports the broker's own-port check holds, so a page's `fetch` is refused where an app's `orivon.net` is.** [`own-port-question.ts`](own-port-question.ts) holds the question: a node's ports, the ports the verifier listens on (once chosen; asking chooses none, since the question is put on every request), the ports of the integrations' listeners that listen, and a route front's port, which is asked of the route controller for the one port a request names (the controller's own challenge, the question the broker's check puts) and never listed. A range a declaration holds against a dial for a page's listener with nothing listening is the broker's check alone: it may be wide, and a request there reaches whatever the person runs. A load through a front names the site, never the front's port, so the front's port is no request URL. The host is decided in [`local-node-ports.ts`](local-node-ports.ts): every spelling of an address of the loopback and unspecified classes (all of 127.0.0.0/8, `::1`, `0.0.0.0` and `::`, since an integration's listener may be on any of them), `localhost` and every name under it, and the names the hosts files of Fedora, RHEL, CentOS and Debian give to loopback (`localhost4`, `localhost6`, `localhost.localdomain`, `localhost4.localdomain4`, `localhost6.localdomain6`, `ip6-localhost`, `ip6-loopback`), which a system answers with no DNS; resolving a name only for a held port would add a lookup delay that only held ports show. A port an integration listens on is also refused at every address of this computer's interfaces, read at the request, because such a listener may be open to the network. A name that leads to loopback through a DNS answer or an entry someone added to the hosts file is decided by no one here: a request's address is known after it connects (security model, T12). The fronts are asked only about a request to this computer, so a site's request costs the route controller nothing, and a question that cannot be answered refuses. The gate is a handler of the web-request owner, which never runs a handler on an event a session reserved: the embedded-page session reserves `onBeforeRequest`, so its own listener asks `refusesOwnPort` first, before it waits for anything or looks a host up. The internal-pages session refuses every request to the network, and an isolated `WebContext` refuses http and ws and sends https through the broker's own-port check.

**A handler that fails is a pass, so a handler that refuses answers its own failure.** [`web-request-compose.ts`](web-request-compose.ts) takes a handler whose `run` throws or rejects for "no opinion" and goes on from what the handler before it left, and a handler whose URL predicate throws for a match, so its `run` decides and the handlers after it still run; an answer whose test of "ends the chain" throws is no opinion too, and composing never rejects, whatever its error report does. Nothing in the composer can tell a handler that only adjusts or protects a request from one that exists to refuse it, and a pass is what a refusing handler must never answer for a request it could not judge. So each handler that refuses on a setting or a boundary catches its own failure inside its `run`, says so in the log, and answers its refusal: a cancel from the local-node port gate, the own-node gate, the own-listener media gate, the found-domain fence, the name hold guard, the main-frame guard of a session (`../route/site-routes.ts`), the local-file fence, the block list gate, the image block of the content settings, the verifier's request stamp and its worker-script guard (`../verifier/partition-stamp.ts`), and the integration host's seal, the guard for names the verifier serves and the shell scheme's guard, which are written so; and, where the refusal is a policy on the response, the strictest policy there is for a granted origin's document or worker script (`../install/granted-origin-csp.ts`), and the script block for a page whose rule cannot be read (`../site-settings/install-content-settings.ts`). A gate whose failure comes from a source it reads at every request (the ports of the local-node gate) cancels what its answer depends on while the source fails and passes the rest as it would have: the ports decide only requests to a name of this computer, so a request to any other host is not taken offline by them. A handler that waits (a hold) or redirects, and the handlers that answer for an extension's own rules, do not refuse on the browser's own account and keep "no opinion". The lines a refusing handler writes when it fails (`../diagnostics/cancel-log.ts`) are few a minute, then one count, and name the failure by a closed word, since a gate that fails does so on every request and the report reads only the newest lines of the log.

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
up, and asking here would tell this computer's resolver. The gate for the node the person named (`own-node-gate.ts`) and the
session of shown pages, whose own listener replaces both gates, ask the same way (`own-port-question.ts`). A route front is
refused at every spelling of this computer's address and not by a name: the fronts are looked up by port, never listed, and
answer nobody without this run's proxy credentials.

## Requests a session cancels whatever the page's policy says

`local-node-port-gate.ts` cancels, in every session the web-request owner covers, a request from any page to a port the
broker's own-port check holds: a local node's, the verifier's, a route front's, an integration's listener. No page can then
time a node that keeps what it fetched. It drops the URLs that name no held port, then decides the host (`local-node-ports.ts`
is the pure decision).

`app-socket-gate.ts` cancels, on each session an app is served from and each that websites run in, a WebSocket that a page of a served app's origin
opens outside its own host and its `tcp.connect` grant, whether or not the page carries the served CSP: a document a
service worker made carries none. The decision is
[`../../broker/policy/app-socket.ts`](../../broker/policy/app-socket.ts), and it admits what `connect-src` admits.
A dedicated worker's socket names its page's frame and is judged with it; an extension's frame is left to its own policy.
Electron (44, measured) shows a session no WebSocket of a shared or service worker, so only the policy of the worker's
script, or of the page that made a `blob:` one, bounds those.

## A place the engine never hands a page

The home folder, the system's folders and other programs' settings are never given to a page, and Electron asks about them on
an event of the session, `file-system-access-restricted`, not through the permission handlers. With no listener the page's
call never settles: a drop of the home folder leaves the page waiting for ever. So `permission-gate.ts` answers `deny` for
every one, and the call rejects with an `AbortError`, as in Chromium. Offering "allow" or another try would need a question of
Orivon's own, which nothing asks for yet.
