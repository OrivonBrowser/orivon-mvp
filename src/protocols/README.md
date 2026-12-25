# `src/protocols/`: the ways a site is found and loaded besides DNS and HTTP

**What lives here.** Everything that turns a name or address Chromium cannot load by itself into a
page: `defineProtocol` ([`protocol.ts`](protocol.ts)), the one function every protocol registers
through; [`address.ts`](address.ts), between the address a person reads (`ipfs://<cid>/x`) and the
URL a page is served at (`https://<cid>.ipfs.orivon/x`); [`system-roots.ts`](system-roots.ts), the operating system's trusted roots for the connections Node makes; [`registry.ts`](registry.ts), the
fallback rule across providers; the provider interfaces ([`resolution/`](resolution/)); no protocol of its own: each is an integration of a package ([`../packages/`](../packages/)), added as "Adding a protocol" says; the
gateway scheduling the content-addressed readers share ([`gateways/`](gateways/)); [`verifier-host/`](verifier-host/), the process
that runs every provider and serves their pages; [`local-node/`](local-node/), the process
that runs a node of Orivon's own on this computer; [`car/`](car/), the one writer of a CAR; [`tar/`](tar/), the one writer of the ustar archive a folder is posted as; and [`servers/`](servers/): the rules for a server address the person types.

Three top-level files are small shared facts: [`reserved-names.ts`](reserved-names.ts), the top-level domains and the address schemes no protocol
or integration may claim (`RESERVED_SCHEMES`: the schemes the external-link gate never hands out, the link schemes with a grammar of their own, the schemes Orivon registers itself and a snapshot of IANA's permanent ones, [`iana-uri-schemes.json`](iana-uri-schemes.json), so a provisional one stays open) and `HOME_NETWORK_SUFFIXES`, the home-network suffixes the HTTPS-only upgrade ([`../main/privacy/https-only.ts`](../main/privacy/https-only.ts)) and the server address check (`servers/`) also read, and `rootZoneHolds`, over the snapshot [`iana-root-zone.json`](iana-root-zone.json); [`found-domains.ts`](found-domains.ts), the record of domains a proxy is found to resolve,
[`iso-3166-codes.ts`](iso-3166-codes.ts), the two-letter labels ISO 3166-1 assigns or reserves, which no resolver may claim, and
[`installed-names.ts`](installed-names.ts), `installedNamesDescriptor`, which drops each malformed or
reserved namespace of an installed name-resolution integration. [`row-says.ts`](row-says.ts), the words of an installed row, named and quoted as its integration's. `address.ts`'s `claimSchemes` takes, at each change of the registry, the schemes `protocol` integrations serve as `SchemeClaim`s (checked by [`scheme-claims.ts`](scheme-claims.ts), `acceptedClaims`, in main and in the verifier host), and every scheme-reading method reads both as one set; `onClaimsChanged` tells a listener after each claim that changes the set.

**Durable**, except `verifier-host/` and `local-node/`, which are tied to Electron.

**What it depends on.** The top-level files depend only on [`resolution/`](resolution/) and, for `registry.ts`'s check of what a source reports it loaded, on
[`../standards/record-identity.ts`](../standards/record-identity.ts) and [`record-reading.ts`](../standards/record-reading.ts), and `reserved-names.ts` on `../standards/`. Each folder's own `README.md` says what it depends on.

**What it must never import.** The top-level files: `electron`,
`node:*`, any package, and any protocol's code. The main process, the loader and the renderer
import [`address.ts`](address.ts), so an edge out of these would load a protocol's parser into
them. Nothing here imports [`src/main/`](../main/) beyond type-only imports;
[`src/main/verifier/`](../main/verifier/) is the shell's side, and talks to the verifier host only
over its message protocol.

**Owner stream.** `ens-ipfs`.

## Adding a protocol

A protocol is added as an integration of a package, never as a folder here: no protocol has code in `src/protocols/`, and the
scheme of each reaches `ADDRESSES` as a claim of that integration's row.

1. **The integration.** A package declares an integration of the type `protocol` in the manifest of its packet, as a site
   that offers one does: its `schemes`, its `loadingScreen` words, the rows it brings to "Load sites from" (`loadRows`), the
   `identity` a page it serves is judged under, and the web hosts that write a link for its addresses (`gateways`)
   ([`ProtocolIntegration`](../contracts/integration-protocols.ts); [`docs/architecture/integrations.md`](../../docs/architecture/integrations.md)
   section Protocols; `src/packages/ethfs/integration/declaration.ts` is one). It runs as a page or a component and answers over
   `PROTOCOL_0_1`; what it may reach is what its declaration asks, under the grants every integration holds. A top-level domain
   is served the same way, by an integration of the type `name-resolution`.
2. **The package.** The folder `src/packages/<name>/` holds the declaration and the page, and one line of
   [`../packages/preinstalled.ts`](../packages/preinstalled.ts) lists the packet, so the build adds the integration at a
   profile's first start through the install every added integration takes ([`../packages/README.md`](../packages/README.md)).
   Nothing here and nothing in `src/main/` names it.
3. **Its place in the address table.** `ADDRESSES` of [`address.ts`](address.ts), the one table the shell routes and shows
   addresses by, is built with no descriptor: a scheme reaches it only as the integration's claim, below.
4. **Its reads in the verifier host.** [`verifier-host/protocols.ts`](verifier-host/protocols.ts) wires the providers of every
   row through `defineProtocol`, with the one way each may reach the network ([`verifier-host/egress.ts`](verifier-host/egress.ts));
   a row of an integration is asked through `gatherRows` and `schemeRow`, and no scheme is named there.

A person adds the same integration from a site while the browser runs, with no change to the build, and nothing in the browser
tells a scheme a package carries from one a site offers. Once its row is active and not turned off or revoked:

1. **The scheme** is claimed from the registry's rows by `claimedSchemes` ([`src/integrations/claimed-schemes.ts`](../integrations/claimed-schemes.ts)),
   one active row per scheme, and `src/main/verifier/scheme-claims.ts` hands it to `ADDRESSES.claimSchemes`
   and to the verifier host (`protocol-schemes`). A scheme the browser or the internet keeps
   (`isFixedReservedScheme`) and one that cannot be a host label are never claimed.
2. **Its address** is then typed, linked, shown, recorded in history and worded on the loading screen alike for every scheme:
   `fixproto://<name>/<path>` loads from `https://fixproto.orivon/<name>/<path>`, the address bar
   shows what was written, and the loading screen names the integration ("by <name>") over the words it gave.
3. **A scheme claimed with no row answering** (the row is gone, or its host is not running) shows a page that says
   no integration serves the address, never a certificate error or a connection failure. The same page answers a host under
   the suffix that nothing claims.
4. **A link scheme is exclusive of it.** The scheme of a protocol's address opens in the browser, so a site that offers it to apps
   (`link-scheme`) is refused at install, and the Integrations page says so under the scheme's group.

## The name router

[`name-router.ts`](name-router.ts) is the one source of "which path does this host take": the **integration path** (the name
resolvers the person put above the built-in engine, asked in their order) or the **engine path** (the built-in engine, Chromium's own networking, by the site's route).
Nothing else decides it.

- **Input.** `setGroups` takes, for each namespace (`.orv`) and for `*` (every other name), the rows of the person's group in
  their order: an integration with a state (`on`, `off`, `stopped`, `revoked`), or the engine row. A group with no engine row
  has one, implicitly, last; a domain found for a proxy is a group of its own, the engine row alone. A row may carry `noAddress`: it cannot answer with an address, so an address answer is never attributed to it (`answeredBy`). [`../main/verifier/name-router-feed.ts`](../main/verifier/name-router-feed.ts) builds the groups
  from the registry of integrations; a built-in resolver is a row like any other, and no domain is special except `orivon`,
  which every address scheme is served under and which is always on the integration path.
- **Path of a group.** The integration path when an integration row of any state is above the engine row, or when the engine
  row is off, the engine path otherwise. A row that is off, stopped or revoked still holds the group on the integration path: a
  name never falls through to DNS behind a resolver the person has not taken out, and a group whose engine row is off keeps its
  names off DNS. A home or office network's own names (`LOCAL_NETWORK_TOP_LEVELS`: `.local`, `.lan`, `.corp` and the rest) stay on the
  engine path whatever the group of `*` holds, unless its engine row is off: no resolver of every other name is asked about one.
- **Questions.** `integrationDomains()`, `engineDomains()`, `otherPath()` and `pathOf(host)`. `pathOf` reads a host by its last
  label in any spelling: a trailing dot or an empty label (`a..orv`) is the domain it hides, so a front can refuse it; a single label and an address literal are always the engine's.
- **Per-host decision.** A front records what it answered for a host (`content`, `address` or `engine`) once its dial has resolved, before TLS, and the
  certificate check reads it. A decision is kept under the host and the route the front asked the chain on (its tunnel profile,
  or none for the name front, the relay and the whole-browser front), since fronts that asked different chains can be told
  different things for one host: a check reads the decision of its own session's route only. A decision expires after a time to live, and is forgotten on every route for each domain whose
  path changes or whose group had a row revoked since (a revoke moves no path while another row
  stays above the engine, yet a name the removed integration decided must be decided again). An `address` decision also keeps the rows that could have given the address (`answeredBy`): the
  host's group rows that were on above the engine row when the front decided, since an answer does not say which gave it. The site sheet names them and the page is held to the lowest rating among them. Provisional: exact where a group has one such
  row, until the chain's `address` outcome names the row that gave it. The table does not close a connection kept open under a decision it replaced: the opener that hands a connection out
  ends the host's connections of another kind itself (`../main/route/host-connections.ts`), since the partition stamp reads the decision for every request.
- **Report.** `snapshot()` holds the three sets and the count of decisions, never a host (`orivon://report`).
- **Host spelling.** [`integration-path-host.ts`](integration-path-host.ts) is the pure check a caller outside a front uses (`isIntegrationHost`, `refuseIntegrationHost`, `withoutIntegrationHosts`), over `pathInSets`, which reads the sets the verifier host holds.

The verifier host holds the same sets and found domains, replaced whole by the `name-paths` message and given in its config
([`verifier-host/live-name-paths.ts`](verifier-host/live-name-paths.ts)), and mirrors them into its own router (`setPaths`), so that process's readers (`url-fence.ts`, `server-address.ts`, the
server's check of a host) ask the browser's table.

`ProtocolAddresses.onIntegrationPath(host)` is the one check the rest of the code asks the router: "is this host, in any spelling, on the integration path". Nothing maps a top-level domain at launch, so the table is the whole answer. `servedByVerifier(host)` is that, unless the front
decided the host as an address or for the engine, which Orivon fetches as an ordinary site.

## Design notes

Why the shell reads only descriptors, why every scheme shares the `.orivon` suffix, and why a
written address is canonicalised by a redirect from the verifier:
[`ADR-0038`](../../docs/decisions/ADR-0038-an-address-scheme-is-shown-as-itself-and-served-over-https.md).
[`ADR-0030`](../../docs/decisions/ADR-0030-a-eth-name-is-an-origin-served-by-a-verifier.md) is the
verifier it builds on.
