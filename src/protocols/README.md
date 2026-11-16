# `src/protocols/`: the ways a site is found and loaded besides DNS and HTTP

**What lives here.** Everything that turns a name or address Chromium cannot load by itself into a
page: `defineProtocol` ([`protocol.ts`](protocol.ts)), the one function every protocol registers
through; [`address.ts`](address.ts), between the address a person reads (`ipfs://<cid>/x`) and the
URL a page is served at (`https://<cid>.ipfs.orivon/x`); [`registry.ts`](registry.ts), the
fallback rule across providers; the provider interfaces ([`resolution/`](resolution/)); each
protocol ([`ens/`](ens/), [`ipfs/`](ipfs/), [`swarm/`](swarm/), [`ethfs/`](ethfs/): the files kept in EthFS, read through the Ethereum nodes the person chose, every byte checked against the pointer
that names it, and the transactions that store one planned), [`web3/`](web3/), a web3:// client that reads Ethereum only through the interfaces it is handed, [`esplora/`](esplora/), the client of the Esplora explorers behind the Bitcoin node, with the gateway scheduling the
content-addressed ones share ([`gateways/`](gateways/)); [`verifier-host/`](verifier-host/), the process
that runs every provider and serves their pages; [`local-node/`](local-node/), the process
that runs a node of Orivon's own on this computer; [`swarm-node/`](swarm-node/) and
[`ipfs-node/`](ipfs-node/), the Swarm light node and the IPFS node that run in it; and [`nym-tunnel/`](nym-tunnel/), the
process that runs Nym's mixnet client and offers it to the tunnel for apps as a SOCKS5 server. [`account-signer/`](account-signer/) loads no site: it is the process that holds the built-in Account's seeds and signs, with no network.

Three top-level files are small shared facts: [`reserved-names.ts`](reserved-names.ts), the top-level domains and the address schemes no protocol
or integration may claim (`RESERVED_SCHEMES`, the schemes the external-link gate never hands out, the link schemes read with a grammar of their own, the schemes Orivon registers itself and a pinned snapshot of IANA's permanent schemes, [`iana-uri-schemes.json`](iana-uri-schemes.json): a provisional scheme stays open to an integration; `isReservedScheme` in [`src/integrations/reserved.ts`](../integrations/reserved.ts) adds the schemes of the built-in descriptors) and `HOME_NETWORK_SUFFIXES`, the home-network suffixes that the HTTPS-only upgrade ([`../main/privacy/https-only.ts`](../main/privacy/https-only.ts)) and the light client's server check ([`verifier-host/light-client/server-address.ts`](verifier-host/light-client/server-address.ts)) also read, and `rootZoneHolds`, over [`iana-root-zone.json`](iana-root-zone.json), a snapshot of the root zone, [`found-domains.ts`](found-domains.ts), the top-level domains a proxy or a tunnel integration is found to resolve and the pure operations over that record (no domain the root zone, a reserved name, a protocol or a name resolver holds is ever found; `../main/route/found-domains-service.ts` keeps it),
[`iso-3166-codes.ts`](iso-3166-codes.ts), the two-letter labels ISO 3166-1 assigns or reserves, which no resolver may claim, and
[`installed-names.ts`](installed-names.ts), `installedNamesDescriptor`, which tests the namespaces of installed
name-resolution integrations against the grammar a protocol's top-level domains follow and drops each entry that is malformed or already declared (a namespace is routable when it survives it). `address.ts`'s `claimSchemes` takes, at every change of the registry, the schemes `protocol` integrations serve as a list of `SchemeClaim`s (checked by [`scheme-claims.ts`](scheme-claims.ts), `acceptedClaims`, in main and again in the verifier host), and every method that reads a scheme reads the descriptors' and the claimed ones as one set; `onClaimsChanged` tells a listener after each claim that changed the set (the verifier host is sent the schemes anew).

**Durable**, except `verifier-host/`, `local-node/`, `nym-tunnel/` and `account-signer/`, which are tied to Electron.

**What it depends on.** The top-level files (`route-pace.ts`, the wait every step of the load path derives from its route, among them) depend only on [`resolution/`](resolution/), on
each built-in protocol's `descriptor.ts` and, for `registry.ts`'s check of what a source reports it loaded, on
[`../standards/record-identity.ts`](../standards/record-identity.ts). Each folder's own `README.md` says what it depends on.

**What it must never import.** The top-level files and every `descriptor.ts`: `electron`,
`node:*`, any package, and any protocol's code. The main process, the loader and the renderer
import [`builtin.ts`](builtin.ts), so an edge out of these would load a protocol's parser into
them. Nothing here imports [`src/main/`](../main/) beyond type-only imports;
[`src/main/verifier/`](../main/verifier/) is the shell's side, and talks to the verifier host only
over its message protocol.

**Owner stream.** `ens-ipfs`.

## Adding a protocol

1. **A folder**, `src/protocols/<id>/`, with a `NameResolver` for each namespace it answers (a
   top-level domain, `.eth`, or an address scheme, `ipfs:`), and a `DataGatherer` if its records
   need a new way to load content (its rows, below). An address scheme's resolver defines `canonicalName` and
   refuses in `resolve` any other spelling: two spellings would be two origins for one site.
2. **Its descriptor**, `<id>/descriptor.ts`: `describeProtocol({ id, schemes, topLevelDomains })`,
   data only. A name under a top-level domain has no scheme of its own: it is shown under the scheme of the
   protocol whose row the verifier host chose for its records (`bzz` for the `swarm-node` row), learned through
   `ProtocolAddresses.learnSchemes`, and as its plain origin (`https://<name>.eth`) until then, so it is never
   shown under a network it may not live on. The origin stays unchanged. A descriptor may
   also give `loadingScreen` (a `title` and an optional `detail`): the words of the screen the shell
   shows over a tab while one of its pages loads. The shell draws the screen and a protocol only
   words it. A top-level-domain name shows the screen of the protocol serving the scheme learned for
   it, else its own protocol's; the screen words itself again when a scheme is learned while it shows.
   A name served by a protocol that words no screen (a namespace an installed integration brought) shows a plain "Loading".
3. **Its entry in [`builtin.ts`](builtin.ts).** From there the shell routes, shows and
   canonicalises it everywhere: address bar, omnibox, links, consent dialogs, the certificate
   check and the resolver rules.
4. **Its providers in [`verifier-host/protocols.ts`](verifier-host/protocols.ts)**, through
   `defineProtocol`, with the one way each may reach the network (`verifier-host/egress.ts`).
5. **Its rows**, which are how a protocol loads anything at all: `defineProtocol`'s
   `sources` pairs a row id with the gatherer that loads the records of that row's type. A row is a
   (record type, source) pair, so a protocol that loads a type some other already loads adds a row
   beside it, and the person drags it where they want it. `ProtocolRegistry.walk` tries the rows in
   that order, one record at a time, each with a share of the load's time, and stops at a row set to
   ask. `mountCandidate` mounts one (row, record) pair of a walk by itself, for a caller that compares a
   second source with the one that loaded the page. A row id belongs to one protocol, and it must be one of the built-in ids of
   [`resolution/load-order.ts`](resolution/load-order.ts): `defineProtocol` refuses any other, because
   the walk tries only those rows.
6. **Its progress**: a resolver gives itself a `title` (the name its step goes by, "ENS"), and a resolver or gatherer says what it
   is doing through the `StepReport` it is handed (`resolve`'s third argument, `MountHints.report`): one short line and, when
   it knows, how far along it is. The registry opens each step, names it and ends it, so a protocol never opens, orders or ends
   one ([`resolution/README.md`](resolution/README.md) section Design notes).

A scheme can also be added while the browser runs, with no change to the build: a site offers a `protocol` integration
for it ([`docs/architecture/integrations.md`](../../docs/architecture/integrations.md) section Protocols), the person adds it,
and its row is the one that serves the scheme once it is active and not turned off or revoked. Nothing below applies to
it, and nothing in the browser tells its scheme from a built-in one:

1. **The scheme** is claimed from the registry's rows by `claimedSchemes` ([`src/integrations/claimed-schemes.ts`](../integrations/claimed-schemes.ts)),
   one active row per scheme, and `src/main/verifier/scheme-claims.ts` hands it to `BUILTIN_ADDRESSES.claimSchemes`
   and to the verifier host (`protocol-schemes`). A scheme a descriptor serves, one the browser or the internet keeps
   (`isFixedReservedScheme`) and one that cannot be a host label are never claimed.
2. **Its address** is then typed, linked, shown, recorded in history and worded on the loading screen exactly as a
   descriptor scheme's: `fixproto://<name>/<path>` loads from `https://fixproto.orivon/<name>/<path>`, the address bar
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
  names off DNS.
- **Questions.** `integrationDomains()`, `engineDomains()`, `otherPath()` and `pathOf(host)`. `pathOf` reads a host by its last
  label in any spelling: a trailing dot or an empty label (`a..orv`) is the domain it hides, so that a front can refuse the
  spelling; a single label and an address literal are always the engine's.
- **Per-host decision.** A front records what it answered for a host (`content`, `address` or `engine`) once its dial has resolved, before TLS, and the
  certificate check reads it. A decision is kept under the host and the route the front asked the chain on (the tunnel profile
  the front travels in, or none for the name front, the relay and the front of the whole browser's tunnel), because two fronts
  that asked different chains can be told different things for one host: a check reads the decision of its own session's route
  and never another front's. A decision expires after a time to live and is forgotten, on every route, for every domain whose
  path changes and for every domain of a group in which a row has been revoked since (a revoke moves no path while another row
  stays above the engine, and a name decided by the integration the person took away must be decided again). An `address` decision also keeps the integration rows that could have given the address (`answeredBy`): the
  rows of the host's group that were on above the engine row when the front decided, because an answer does not say which of
  them gave it. The site sheet names them and the page is held to the lowest rating among them. Provisional: it is exact where a group has one such
  row, and it ends when the chain's `address` outcome names the row that gave it. The table does not close a connection kept open under a decision it replaced: the partition stamp reads
  the decision for every request, so the opener that hands a connection out ends the host's connections of another kind itself (`../main/route/host-connections.ts`).
- **Report.** `snapshot()` holds the three sets and the count of decisions, never a host (`orivon://report`).
- **Host spelling.** [`integration-path-host.ts`](integration-path-host.ts) is the pure check a caller outside a front uses (`isIntegrationHost`, `refuseIntegrationHost`, `withoutIntegrationHosts`), over `pathInSets`, which reads the sets the verifier host holds.

The verifier host holds the same sets, and the domains found for a proxy (`found`, the one thing it holds that is no path), replaced whole by the `name-paths` message and given in its config at start
([`verifier-host/live-name-paths.ts`](verifier-host/live-name-paths.ts)), and mirrors them into its own router (`setPaths`), so the readers of that process (`url-fence.ts`, `server-address.ts`, the
server's check of a host) ask the table the browser's readers ask.

`ProtocolAddresses.onIntegrationPath(host)` is the one check the rest of the code asks of the router: "this host, in any spelling, is on the integration path". Nothing maps a top-level domain at launch, so the table is the whole answer. `servedByVerifier(host)` is that, unless the front
decided the host as an address or for the engine, which Orivon fetches as an ordinary site.

## Design notes

Why the shell reads only descriptors, why every scheme shares the `.orivon` suffix, and why a
written address is canonicalised by a redirect from the verifier:
[`ADR-0038`](../../docs/decisions/ADR-0038-an-address-scheme-is-shown-as-itself-and-served-over-https.md).
[`ADR-0030`](../../docs/decisions/ADR-0030-a-eth-name-is-an-origin-served-by-a-verifier.md) is the
verifier it builds on.
