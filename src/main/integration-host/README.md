# `src/main/integration-host/`: the sealed host an integration runs in

**What lives here.** The session and the view of one sealed host: the hidden, offscreen page an integration's logic runs in.
Each hosted declaration (an origin and a declaration id) has a host of its own, in a session of its own, and the origin's one
pinned bundle is served read-only to each. A host loads the integration's own files and nothing else, and nothing a page
running in it does can leave the session.

| File | What it is |
|---|---|
| `host-partition.ts` | `hostKey`, `hostPartition`, `isHostPartition`: the session name of a declaration (`persist:integration-<64 hex>`, or `integration-<64 hex>` in memory for a loopback or plain-http origin) and the one exact test for it |
| `host-handler.ts` | `createHostHandler` (the origin's pinned bundle at the hash the person accepted, with no reach, grant or header of its own, and no service worker script) and `sealVerdict` (which requests the session lets through). No Electron |
| `host-session.ts` | `openHostSession`: the session made, marked as one that sets its own proxy, denied every permission, sealed, confined to the discard port and answering the bundle; `clearHostStorage`, for when the integration goes |
| `host-view.ts` | `openHostView`: the offscreen `WebContentsView`, never attached to a window, locked against navigation and popups, loaded once the session is confirmed confined |
| `seal-test-seam.ts`, `install-seal-seam.ts` | Test builds only: opens the seal probe's page in a host or in a control session with none of its belts, for `test/integrations/e2e-host-seal.test.ts` |

**Tied to Electron?** Every file but `host-partition.ts` and `host-handler.ts`, which run under plain vitest. The host itself
is a page, a message channel and a session policy, which an engine without Electron can supply
([`integration-hosting.md`](../../../docs/architecture/integration-hosting.md)).

**What it depends on.** `electron`, [`../../loader/serve/`](../../loader/serve/) (`createAppRequestHandler`,
`resolveVerifiedBundle`), [`../../broker/policy/`](../../broker/policy/) (origins, principals),
[`../sessions/web-request-owner.ts`](../sessions/web-request-owner.ts), [`../route/own-proxy.ts`](../route/own-proxy.ts) and the
bypass rule in [`../route/route-controller.ts`](../route/route-controller.ts), and [`../shell/lock-navigation.ts`](../shell/lock-navigation.ts).

**What it must never import.** The broker, a grant, a reach or the app's own session: a host is handed nothing of the site
it works for. `liveCspHeaderFor`, `reachOnlyHandlerFor` and `appSession.fetch`, which
[`../children/child-host.ts`](../children/child-host.ts) uses, would give a host the site's grants, so a unit test fails on
them. No file here calls `session.webRequest`: a second listener on an event replaces the first, and the route guard and the
local-node port gate are registered on this session too. Nothing here reaches `partiesOf` or the standard router, so what a
hosted integration is told of a call stays what `ProviderContext` carries.

**Owner stream.** `shell`.

## Design notes

**The steps of `openHostSession` run in this order, and each one is there for a reason.**

1. The session is marked with `markOwnProxy` before anything awaits. Making a session fires `session-created`, which the route
   controller answers by adopting it; while the whole browser is on a tunnel it queues a stop of its own, and an unmarked
   session would then be pointed at the tunnel's front.
2. The permission, device and download refusals and the spellchecker settings follow. The dictionary download address is set
   before the language list, and the spellchecker is off: typing into a field would otherwise ask the dictionary's server for a
   file.
3. The seal is registered through `webRequestOwnerFor`, once per session, at an order below the route guard (-2), so it judges a
   request before anything else on the session does. A cancel ends the chain. It cancels every WebSocket, every request whose
   origin is not the integration's own, and plain http unless the integration's own origin is plain http; `data:` and `blob:` pass.
4. The proxy is set to the discard port with `<-loopback>` as the bypass rule, and `resolveProxy` is asked about a loopback address
   and about a name until it answers the discard port. Chromium bypasses loopback on its own unless the rule takes that away, and
   whatever neither the handler nor the seal sees (a preconnect, WebRTC over TCP) would then reach `127.0.0.1`: the verifier, a
   local node, any listener of the person's. The route controller's own stop can land after this call, so the rule is set again
   until the answer is right, and the check is made once more just before the first load (`assertHostConfined`).
   `tunnelOf` must read `held`, which is also what lets the route guard pass the host's own load.
5. The handler is built last, from the pin as it is on disk now, and replaces whatever an earlier start of this session left.

**One handler for `https` and `http`.** An integration offered from a plain-http origin (a loopback or plain-http origin is
session-only) is answered by the same handler, never cancelled, so its own document loads; every other address is refused by
the handler as well as by the seal, so either would be enough.

**A session outlives an uninstall, a reinstall and an update, and a partition is keyed by declaration alone.** A later install at the
same origin and declaration would inherit whatever the old host left, so `clearHostStorage` clears every kind of storage and data,
service workers and Cache Storage included, and the step that removes the integration must call it; nothing calls it yet (provisional until removal ends the host). The handler refuses a service worker's
script, because a worker answers a document from its cache and the document it serves never reaches the handler.

**The bundle is checked twice.** `resolveVerifiedBundle` hashes the pinned tree when the handler is built, and the pin's hash must
equal the one the person accepted (the grant record's `bundleHash`, or the root an on-the-fly host was asked for). A pin that
moved, a tampered file and a missing pin all deny every request. The same resolved pin is handed to the loader's handler, so the
tree that was hashed is the tree that is served.

**The page's policy is the loader's baseline for a bundle that holds nothing.** The handler is given no grant, so `connect-src`,
`img-src` and the rest name `'self'`, `data:` and `blob:` only. That is a belt: the seal and the discard proxy are what the
measurement in `test/integrations/e2e-host-seal.test.ts` proves with the policy header taken off.
