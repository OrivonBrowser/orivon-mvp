# `src/preload/surface/`: `window.orivon`'s page surface

**What lives here.** `orivon.*` for every ordinary tab: `orivon.ts`
(`exposeOrivon()`, shared by `../app.ts` and `../newtab.ts`'s fallback), `control-call.ts` (`call` on `CONTROL_CHANNEL` and the timeout machinery; `callOn` on any channel, used by an integration host), `net.ts`, `fetch.ts` (`orivon.fetch`'s head and the read half of its body's port), `socket-bridge-result.ts` and `bind-bridge-result.ts` (the socket, listener and datagram descriptors as closures, shared with an integration host),
`web.ts`, `use.ts` and `pay.ts` (bridge closures), and the installers serialised into the main world, in the order
`main-world-install.ts` lists: `main-world-errors.ts`, `-sockets.ts` (with `creditedReadable`, the read stream a socket and a fetch body share), `-udp.ts`, `-files.ts`,
`-attribution.ts` (who is calling), `-values.ts` (safe reads of what a page passed), `-code-stream.ts`, `-use.ts`, `-identity.ts`, `-pay.ts`,
`-fetch-body.ts` and `-fetch.ts`, then `main-world-socket.ts` (`installOrivon`). Types: `main-world-bridges.ts`.
`webauthn-probe.ts` is a dev-only shim, compiled out of an ordinary build, that answers the page's `navigator.credentials` WebAuthn calls from a software authenticator in main (`../../main/dev/webauthn-probe-authenticator.ts`).

**What it depends on.** `electron` (via `require`), [`../../contracts/`](../../contracts/) for
types, [`../../main/channels.ts`](../../main/channels.ts) (the parent README's one exception),
[`../orivon-error.ts`](../orivon-error.ts) and [`../ports/`](../ports/).

**What it must never import.** [`../../broker/`](../../broker/), as the parent README says.
Nothing under [`../routed/`](../routed/): its installers are serialised alone and share nothing
with this folder's.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
