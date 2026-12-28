# ADR-0220: The namespaces Chromium maps are fixed at launch; which of them are served changes at once

- **Status:** superseded by [ADR-0225](ADR-0225-every-host-is-decided-by-the-orivon-name-resolver-while-the-browser-runs.md) (every host decided while the browser runs, nothing mapped at launch). Was accepted. The two sets, the one row check, the certificate check, the launch map (installed rows in any state, the known list), the restart offer asked only outside the map and the hold on a pending name (the tab guard, the tunnel's front and the host's URL fence) are built
- **Date:** 2026-11-07
- **Type:** architecture / security
- **Decided by:** owner (the curated launch list over a proxy auto-config script, after a measured comparison of the two); AI recommendation for the shape below
- **Builds on:** [ADR-0157](ADR-0157-integration-grant-and-per-profile-registry.md) (a name resolver is a row of the profile's registry), [ADR-0038](ADR-0038-an-address-scheme-is-shown-as-itself-and-served-over-https.md) (a name is served at its own origin)

## Decision

The address table (`ProtocolAddresses`, `src/protocols/address.ts`) holds two sets of namespaces, because "Chromium sends
this name to the verifier" and "a resolver serves this name" stopped being one fact.

- **Mapped** is fixed before Electron is ready (`mapNamespaces`; a second call throws). It is what
  `--host-resolver-rules` is composed from, and so the only names Chromium ever sends to the verifier in a run. It feeds the
  resolver rules, the proxy bypass, the partition stamp's filter, the listening gate and `HostConfig.namespaces`.
  `routesToVerifier(host)` answers from this set alone.
- **Claimed** is the live set (`claimNamespaces`, replacing the set at each call): the namespaces of the installed
  name-resolution rows that pass `routableResolverRow`, read again at every change of the registry. A claim never adds a
  scheme or a top-level domain a protocol already serves (`.eth`), and never changes what is mapped.
  `claimedByVerifier(host)` is true for a mapped host and for one under a claimed namespace.
- **Pending** is claimed and not mapped (`pendingNamespaces()`): a namespace whose resolver was installed
  after launch, and that the known list does not hold. It opens at the next start.
- **One row check.** `routableResolverRow` is the single test a row passes to be mapped at launch or claimed in the run,
  so that what the next launch would map is what this run claims. It passes a resolver row that is not built in, in any state
  (a row that is off is mapped; a row of a stopped integration reads as off in the running browser and is passed like any
  off row), has a publisher to check, is not revoked, whose name is not reserved (a special-use name, a delegated top-level
  domain, or any two-letter label, which ICANN keeps for country codes) and which Orivon can route.
- **The certificate check reads `claimedByVerifier`.** A host that is mapped or claimed is accepted only with the
  verifier's certificate of this run, never one the system trusts, whether or not Chromium sent it to the verifier. A
  process that answers for a pending name over DNS cannot present it. One trailing dot is ignored by this check alone
  (`vitalik.eth.` is judged as `vitalik.eth`): Chromium does not map that spelling, so it reaches DNS.
- **The list of known namespaces.** The launch maps, besides the installed rows in any state that are not revoked, the
  release's list of well-known Web3 namespaces (`src/protocols/known-namespaces.ts`). It has one entry in this build, `.orv`,
  the namespace of the Orivon ID site's resolver, an official Orivon site. A namespace is listed when an integration Orivon's
  own catalogue offers serves it, and each entry is neither reserved, nor a top-level domain ICANN delegates, and fits the
  namespace grammar (a unit test checks all three over every entry). A resolver for a mapped namespace is installed, reordered,
  switched and removed with no restart, and the install asks for none.
- **Off rows are mapped.** `routableResolverRow` does not refuse a row for being off: a row switched on after launch works at
  once only if its namespace was mapped while it was off. Revoked, reserved and unroutable rows are still refused, each on its
  own. A test build may name more namespaces to map (`ORIVON_TEST_KNOWN_NAMESPACES`), which `check:dev-grant-absent` proves
  absent from an ordinary build.
- **A pending name is held before the cache, the pool and the certificate check.** The tab guard cancels every http, https,
  ws and wss request for a host under a pending namespace, with or without the root dots, that Chromium's web-request events
  see, before any lookup (`src/main/route/pending-namespace-guard.ts`: on every session through its web-request owner, in the
  embed session and in an isolated web context by the same test; the internal-pages session cancels every request to the
  network but its dev server's already), and the sheet over the tab says to restart. The reach path of an app, which dials
  from main with Node and so knows nothing of Chromium's resolver rules, refuses a pending host in the dial itself
  (`src/loader/reach/reach.ts`, told which hosts by main), which covers a web context, a pinned or live app and every hop of
  a redirect. So a certificate verdict Chromium cached for the host before the claim, an HTTP cache entry for it and a pooled
  connection to it are never consulted for a new request the person or a page makes. A host under a mapped namespace has no
  such verdict: Chromium has sent it to the verifier since the start. A connection that was already open when the claim was
  made (a WebSocket, a stream), a request already past the guard, a page restored from the back-forward cache and a tab
  already open are not touched: the claim ends none. The loopback front answers
  `403` to a `CONNECT` or a forwarded request for a claimed host, so no tunnel carries one. The verifier host claims the
  namespaces of the resolvers main tells it of (the rows that are on), and its URL fence refuses a claimed host as a mapped one;
  a pending namespace whose rows are all off is known to main alone.

## Context

Chromium reads `--host-resolver-rules` once, at launch, into the network service, which `UtilityProcessHost` starts with the
browser's command line of that moment. Electron 44 has no call that maps a host later: `app.configureHostResolver` takes DNS
options only, and a switch appended after `ready` has no effect on any partition (measured on Electron 44.9.3). The table kept
one set, so a resolver installed while the browser ran was added to the rows (its order, its On and Off, even its removal
apply at once) but its namespace went to DNS, and in a tunnel session to the tunnel's exit, until the next start. A row that
was Off at launch and switched On later never routed. The first app to need a namespace of its own is the Orivon ID site's
`.orv` resolver.

## Alternatives considered

- **A catch-all `MAP *.*` with an `EXCLUDE` for every ICANN top-level domain.** Rejected: it takes `.consul`, `.k8s`, OpenNIC
  and every other private suffix from the people who use them, loses the port a mapping carries, and a splice back out makes the
  verifier host a relay for traffic that is none of its business.
- **A proxy auto-config script on every web session**, sending claimed names to a front on the verifier. It does change routing
  at once (measured with a `data:` script). Set aside for the launch list: the script has to reproduce the system's own proxy
  setting in a direct session and every route's own front in a routed one, a system script or WPAD cannot be wrapped and still
  needs a restart, and it adds a second proxy surface beside the route fronts for a gain the launch list gives for every
  namespace Orivon knows of.
- **`protocol.handle('https')` on a partition of its own.** Rejected: a namespace's pages would live in another cookie and storage
  jar than the sites they link to, and a handler answers a request with no TLS connection behind it.
- **Serving the names under `.orivon`.** Rejected: it changes the origin of every name, against ADR-0038.
- **Restarting the network service.** Rejected: it drops every session's certificate check and secure DNS setting, which are
  applied once from the main process, and a request made while it restarts hangs.

## Reasoning

A fact Chromium reads once and a fact a person edits at any time are two facts. Keeping both in one set made the edit look as
if it applied and the launch as if it had not been asked. Mapping wide at launch (every installed row, in any state, and the
list of known namespaces) moves the namespaces that matter off DNS for the whole run, and the claim lets everything that decides
by name (the certificate check now; the tab guard, the tunnel's front and the host's URL fence after it) treat a pending name as
the verifier's, so that, once those are built, waiting for a restart leaks nowhere.

## Consequences

- A resolver for a mapped namespace is installed, reordered, switched and removed with no restart. A name under a mapped
  namespace with no row On answers "Nothing here".
- A namespace outside the map still needs a restart. Until then the certificate check treats a name under it as the verifier's.
  The checks decided after it (the tab guard, the tunnel's front, the host's URL fence) are not built, so today such a name
  reaches whatever DNS answers for it, which cannot present the run's certificate.
- The known list is Orivon's decision about which top-level domains to take from DNS. Each leaves the list when ICANN delegates
  it. The cost is borne by the people who use one of them for something else.
- Off gives no namespace back to DNS, and neither does a stop; removing the last row does, from the next start. A stopped
  integration (its publisher changed, or none was recorded, and the person has yet to accept it) is mapped like an off row: it
  answers nothing, so a name under its namespace is answered "Nothing here" and never reaches DNS or a resolver nobody checked.
- The certificate check is wider: a host the system would have trusted is refused when it is under a namespace a resolver
  claims. Amends the verifier's README, which says so. It also amends the security model's row for the verifier socket (T35),
  which still reads "answers only `.eth` hosts": that row is owed to the change that builds the hold on a pending name, and is
  rewritten once, for what is then true.

## Reversibility

- **Cost to reverse:** moderate. The two sets are one class in one file; collapsing them back means every reader of the table
  decides again which of the two facts it wants.
- **What would make us revisit:** an Electron call that maps a host after launch (the claimed set could then be mapped at once
  and the pending state would end), or a known-list entry a person reports as taking a name they use from DNS.
