# ADR-TBD: An integration is hosted in a sealed host of its own, one for each declaration

- **Status:** accepted; amends the scope of [ADR-0046](ADR-0046-an-app-s-children-live-until-its-last-page-closes.md) (a hidden host of an origin) for integrations, and adds a third tunnel to [ADR-0089](ADR-0089-each-website-and-app-picks-its-own-tunnel-and-an-installed-apps-tunnel-is-set-as-a-websites-is.md) and [ADR-0084](ADR-0084-the-tunnel-can-carry-the-whole-browser-and-a-website-with-an-entry-lives-in-one-of-two-shared-profiles.md). Superseded in part by [ADR-TBD](ADR-TBD-an-integration-holds-the-grants-a-site-holds.md): its egress bullet and "Components are socketless"
- **Date:** 2026-10-28
- **Type:** architecture / security
- **Decided by:** AI recommendation, from the rule that the type that sees secrets has no network and the type that has the network sees no secrets, and from a site installing a resolver and a node as two integrations in one prompt; the *provisional* parts are named below
- **Builds on:** [ADR-TBD](ADR-TBD-integration-grant-and-per-profile-registry.md) (an integration's grant is its own record, and it acts as `integration:<origin>#<declarationId>`), [ADR-TBD](ADR-TBD-integrations-use-each-other-through-codes.md) (an integration reaches another only through a code)

## Decision

An integration's logic runs in a sealed hidden host, and each hosted declaration (an origin and a declaration id) has one of its own.

- **One host and one session for each declaration.** The session is `persist:integration-<32 hex>`, the first 128 bits of the SHA-256 of
  `<origin>#<declarationId>` (`integration-<32 hex>`, in memory, for a loopback or plain-http origin, which lives until the browser
  quits). Two declarations of one origin, a resolver and a node or an Account and a node, share no IndexedDB, local storage,
  Cache Storage, service worker, BroadcastChannel or renderer process. This replaces "one host for each offering origin". The
  bundle stays one for each origin, pinned when the integration is added and read-only for every host of the origin.
- **Page logic is sealed.** The host serves only the integration's own pinned bundle, at the hash the person accepted, through
  the loader's handler with no reach, no grant and no policy of its own. It is never the site's own pin and never falls through to a
  session of the site's. A request for any other origin is refused by that handler, cancelled by one listener at the session
  (registered through the web-request owner ahead of the route guard), and, for whatever neither sees, stopped by a proxy rule that
  points at a port nothing listens on with the loopback bypass taken away. WebSockets are cancelled whatever the host. Navigation,
  popups, dialogs, downloads, permissions, devices are refused, WebRTC is limited to proxied UDP (so with the discard proxy it reaches nothing), the spellchecker is off and its dictionary address is on the
  dead port, and a service worker's script is refused.
- **An install tests a page node in a host of its own, before the question.** The host is of kind install-check: it has no network and no
  grant, runs over the bundle the install pinned for the purpose, and is ended with its session cleared before the install goes on.
  The bundle is pinned before the person is asked, so the node's tests run against the files that would be added; a refusal or a
  cancel releases it unless another integration of the origin holds it, and leaves no row, record or code grant. A node that runs as a
  component is tested the same way, in a host of its own with the host's document and a Worker started offline (its glue may name sockets, and the document refuses every socket it opens, so nothing is reached), and the standards
  the site defines in the same install are read as the browser's own for the test, so a node is tested against the code its site defines.
- **A host is told what its page may provide.** Its launch carries each code its declaration provides with the functions the official
  module defines for the groups a page answers (never a group the browser answers itself), and `provide` refuses `invalid` for
  anything else, before anything is recorded.
- **A component's world imports no sockets of its own.** A WebAssembly component runs in a Worker of the host and its world imports no `wasi:sockets`.
  A component of a type that reaches the network is given the browser's broker sockets while its integration holds that grant, and any other
  has no way out but the codes it uses (`integration-hosting.md`, section Sockets). *Superseded in part by [ADR-TBD](ADR-TBD-an-integration-holds-the-grants-a-site-holds.md):
  "socketless" was never the whole rule, and a component holding a network kind is given sockets whatever its type, except an Account and a Crypto.*
- **A component may keep running between calls.** Its world may also export `background.run`. The browser starts that once, only under
  the integration's Background execution grant, in a second instance that shares only the host's files with the instance serving
  calls; nothing else crosses between them. A component without the export runs only inside calls.
- **Egress is on broker sockets.** *(Superseded in part by [ADR-TBD](ADR-TBD-an-integration-holds-the-grants-a-site-holds.md): the reach is the integration's granted patterns, checked as a site's are, and the egress path goes.)* A type that has the network (network node, data gathering, tunnel) reaches it only through the
  browser's socket path, under the integration's own route identity, never from the host's session. A host's session never carries a
  proxy that reaches anything. Only the host of a declaration of such a type that holds its network grant is started with a way to ask:
  `orivonIntegration.net` (`connect`, `connectSecure`, `lookup`) and the routed `fetch`, `XMLHttpRequest`, `EventSource` and `WebSocket`
  over it, which the host's page gets in place of its own. A request arrives on the host's own channel and is answered for the
  principal the pool bound to that host, never one a message names, and only from the host's main frame; each socket is filed
  under that principal in the broker, so the route, the allowance and the reach rule (public unicast addresses only) apply to it as to
  a site's own, and its bytes travel on a port of its own that only that frame receives. A datagram socket and a listening server are
  refused. The broker reads the grant at every call, and a change that takes it away ends the sockets already open.
- **A tunnel integration is a third tunnel.** The tunnel integration the person made the active one is a kind of tunnel beside Nym
  and the person's proxy (`integration`). A website or an installed app picks it as it picks either of them
  ([ADR-0089](ADR-0089-each-website-and-app-picks-its-own-tunnel-and-an-installed-apps-tunnel-is-set-as-a-websites-is.md)), the whole
  browser can be on it, and `network.route.kind` takes the value only while one is active. A website that picked it lives in a
  profile of its own (`persist:third-party-tunnel-profile`), with a front and a sign-in of its own for the profile and for each app,
  and it leaves through the integration's loopback server. While none is active, what picked it goes through the built-in tunnel
  (the person's proxy when that is the default and has an address, else Nym), with its pick and its profile where they were: never
  direct, never without a route. With the whole browser on it
  ([ADR-0084](ADR-0084-the-tunnel-can-carry-the-whole-browser-and-a-website-with-an-entry-lives-in-one-of-two-shared-profiles.md)),
  everything the browser-wide tunnel carries goes through it and through nothing else: websites with no pick, the self-update check
  and the revocation fetch, the verifier host's fetches, and the local nodes that follow the tunnel. When it cannot carry them they
  fail as a stopped tunnel fails; there is no fallback to a built-in tunnel and nothing goes direct. A private window sees the
  tunnel only when its copy is allowed there, and a window held to Nym never. **Residual risk:** a tunnel integration that is
  malicious can withhold its own revocation and the update that carries it, since both reach the network through it.
- **Never attributed.** A host session is recognised only by its exact name (`^persist:integration-[0-9a-f]{32}$`, or the in-memory
  form), never by a prefix, and is never attributed to a site the person browses.
- **Starts empty.** The session outlives an uninstall, a reinstall and an update within a run and the partition is keyed by
  declaration alone, so `clearHostStorage` clears every kind of storage and data its session holds (provisional: the removal of the integration must call it, and nothing does yet), and a handler is built at
  every host start.
- **The seal is measured, not assumed.** A page that tries every way out toward a loopback probe runs in a session with none of these
  belts and then in the host; the control must be reached by a kind before the host's stopping it counts, and a kind the control cannot
  be shown to reach is recorded as unmeasured in [`egress.md`](../architecture/egress.md).

## Context

[ADR-0046](ADR-0046-an-app-s-children-live-until-its-last-page-closes.md)'s child host is the nearest precedent, and it cannot be
copied: its handler falls through to the session the app's own tabs use and sets the app's live policy, both of which carry the site's
grants. A host that runs a third party's logic for the person must hold none of that. Spec section 8.5 gives the split of jobs:
the type that sees secrets has no network, and the type that has the network sees no secrets. Spec section 8.4 has a site install a
resolver and a node as two integrations in one prompt, each with its own row, grants and Remove. A host that pooled them would put a
logic type beside a network type in one storage.

## Alternatives considered

- **One host for each offering origin.** Rejected: it pools a resolver and a node in one IndexedDB, Cache Storage and
  BroadcastChannel, so the split of jobs in section 8.5 is asked for and not kept, and it breaks the per-integration row and
  grants of section 8.4.
- **One host for each reach class.** Rejected: it still pools the grants of every integration in a class, and an Account holding keys on
  this computer would share storage with a logic type that consumes codes, which section 8.5 counts as reach.
- **Refuse a site that offers both a logic type and a network type.** Rejected: it refuses the resolver-plus-node site of section 8.4
  and the facilitator-plus-node pairing the owner chose.
- **Reuse the child host.** Rejected for the reasons in Context.
- **Rely on the page's policy header alone.** Rejected: it does not cover navigation, a popup, WebRTC, a preconnect, a lookup or a
  dictionary download, and a policy is only as strong as the document that carries it.
- **Cancel plain http.** Rejected for an integration offered from a plain-http origin, whose own document is plain http: the same
  handler answers it and refuses every other address.

## Reasoning

Each belt covers what the one before cannot: the handler refuses every address that reaches it, the seal cancels what the handler is
never asked (a WebSocket) and what a service worker might fetch, and the dead proxy stops what neither sees. Keying the session by
declaration is the only unit that gives each integration its own storage without refusing a site for what it offers, and it is the unit
the grant, the principal and the route identity already use.

## Consequences

- A site with n hosted declarations has up to n hosts; the pool and its cap count hosts, not origins.
- A host starts only after its session is confirmed to answer the dead port for a loopback address and a name, so a start can fail
  where a browser-wide tunnel's stop lands late; it retries the rule before giving up.
- Removing an integration, and an accepted update that changes a declaration's type, clear that declaration's session.
- The host's proxy is a dead port, never a tunnel: an integration's traffic that is allowed to leave goes through the browser's
  socket path, which this decision does not change.
- With the whole browser on a tunnel, an egress integration's connections sign in with a user name of its own, different from its
  site's tabs and from its sibling declarations of the same site, so a tunnel that isolates by credentials keeps them apart.
- A tunnel integration that is removed, turned off or revoked while sites use it moves those sites, at once and with their picks and
  profiles unchanged, to the built-in tunnel, and the person is told once which tunnel went and where the sites go now. A tunnel
  that is still the active one but cannot carry a connection does not move anything: the connection fails.
- A routed `fetch` hands a dial the broker refused to the page's native `fetch` (the app behaviour), which in a host is the dead
  port; the refusal that counts is the broker's, which `test/integrations/e2e-egress-integration.test.ts` measures on `net` directly.
- The measurement is part of the build: a kind that cannot be observed stays named as unmeasured, so a later reader does not take
  silence for a pass. On Electron 44 the control session is reached by every attempt but one: the page's DNS prefetch hint is not
  acted on even there, so a lookup that escaped could not be told from none, and a lookup the network context makes on its own is
  not stopped by a proxy rule. The seal does not claim that kind. A preconnect is measured through the session's own call, because
  the page's hint opens no connection in the control either.

## Reversibility

- **Cost to reverse:** moderate. The session key is written into the name of every host's storage; changing it moves or loses that
  storage, and the integrations built on a host's isolation assume it.
- **What would make us revisit:** a measured kind that the seal cannot stop, or an Electron release that changes what a session's
  proxy, request hooks or protocol handler cover.
