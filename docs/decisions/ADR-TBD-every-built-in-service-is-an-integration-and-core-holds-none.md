# ADR-TBD: Every built-in service is an integration, and core holds none

- **Status:** proposed, ready for the owner's acceptance
- **Date:** 2026-12-03, rewritten to what the build holds on 2026-12-08, and again on 2026-12-17
- **Type:** architecture / security
- **Decided by:** owner (every service the browser ships leaves core, and core keeps only the logic that makes
  integrations work together browser-wide, with no code specific to one integration; an integration says whether its
  answer is proven and core trusts it; one permission system for sites and integrations; a built-in takes the install an
  added integration takes; no limit on hosts and no budget; a package's own tests live with the package; the AI, Nym and
  payment services stay in core for now, planned); AI recommendation accepted by default for the rest
- **Builds on:** [ADR-TBD](ADR-TBD-integrations-come-in-packages.md) (packages),
  [ADR-TBD](ADR-TBD-integration-hosting-and-reach-classes.md) (the integration host),
  [ADR-TBD](ADR-TBD-an-integration-holds-the-grants-a-site-holds.md) (one permission system) and
  [ADR-TBD](ADR-TBD-preinstalled-sites.md) (a packet the build carries is installed at a profile's first start)

## Decision

Core holds the machinery that makes integrations work together, and no service. Every service Orivon ships, but the
ones named under "What core still holds", is a built-in package that runs as an integration of an existing type,
through the integration host, as an installed integration of that type runs.

- **Core** is the registry, packages and the person's order; standards, the code router, the broker, grants and risk;
  the integration host; the name router and the load walk; the verifier host as the process that serves a tab the bytes
  a row's integration answered, once they are checked; the generic layers of the Wallet System and of the payment
  route planner; trust and the Web3 Score machinery; the pages that draw what integrations declare; and the browser
  itself. No core code knows a protocol, a chain, a node, a server, a provider, a facilitator, a tunnel, a model
  service or an engine list, and none knows a link grammar: what a link of a scheme must look like before a program
  may be handed it is Orivon's standards data (`src/standards/link-schemes/`, one file per scheme), read by one
  matcher that names no scheme, no chain and no network. The folders under "What core still holds" are this build's
  exception, each held to a baseline that only shrinks.
- **A built-in package is an integration on the install path of an added one.** Its code is in
  `src/packages/<name>/`, built into a packet, listed once in `src/packages/preinstalled.ts` and added at a profile's
  first start through the install every added integration takes, the install question answered as pressing Add answers
  it. From then on it is an added integration: removable, judged, updated, switched in the person's order, off in a
  private window until the person allows it, and shown as one. It holds no privilege an installed integration of its
  type lacks. Core reaches a package through two doors (`main/index.ts`, `renderer/index.ts`) and a package never
  imports another; `src/packages/tests/` and the guard below fail when it does not hold.
- **One permission system.** An integration holds the grants a site holds, in the one grant ledger under the key of its
  principal, with the site's words and the one risk table, asked at install and again when an update widens one. Its
  sockets are checked as a site's are (patterns against resolved addresses; listening and datagram sockets on the same
  grant). The branch that gave an integration's sockets a rule of their own is gone. An Account and a Crypto, the two types that hold keys, may declare no network kind.
- **A capability a built-in needs is the host's, for every integration of the type.** It is given behind a grant with a
  risk, or the built-in gives it up. Core never branches on a built-in row.
- **What core reads of a service comes from its declaration:** the schemes and top-level domains it serves, its rows in
  "Load sites from" and their words, the servers it reaches, its gateways, its cards and marks. A service's settings are
  on its package's page.
- **An integration says whether its answer is proven, and core trusts what it says.** A light client that checked an
  answer against the chain says so with the answer; core marks what it serves from it as proven, whoever ships the
  integration. No answer is proven because of who gave it.
- **The wallet's built-ins are integrations too.** The Account keeps the recovery phrases in its own storage, sealed
  through the `secrets` any integration may hold, and signs in its own page; each Crypto carries the decoders that word
  what the person signs and the checks of every answer for its payload types; the address lists and the `bitcoin:`
  link row are declarations. Core keeps the Wallet System: the Account proxy, the signing sheet and its consent, key
  pins, the answer checks and the matching of lists to Accounts.
- **Hosts have no limit, and no budget stands in for one.** However many integrations are installed, a host starts
  when something needs it; under memory pressure the on-demand host used longest ago sleeps
  ([`integration-hosting.md`](../architecture/integration-hosting.md)). The nodes (Bitcoin, prices, THORNode, Boltz,
  the Ethereum and Gnosis Chain light clients, IPFS, Swarm) run as pages and components in these hosts, over the grants their declarations
  ask; core's node library runs a WebAssembly node in a page. No process host exists for a package.
- **Tests are split by who owns the promise.** A core test (`test/**`) proves what core promises to any integration,
  with the fixture integrations of `test/apps/` and never a package by name. A package proves its own behaviour in its
  `e2e/` folder and its units beside its code ([`test/README.md`](../../test/README.md) section Layout).
- **A guard keeps core from regrowing:** `scripts/guards/integration-code.mjs` lists folders in which a core file may
  not name a service beyond a committed baseline, and the baseline only shrinks. The list holds the folders named
  below, a folder leaves it when its last core reader does, and the files it counts are named there too.

## What core still holds, and what moves it

These are core's in this build, each planned to leave in its own work. The guard's baseline lists eleven folders, each one
service that moves as a whole, and keeps them listed until the work that moves each is done:

| Still in core | Where | Moves with |
|---|---|---|
| The AI: model connections, the Claude Code connection, the agent | `src/builtin-agent/`, `src/main/builtin-agent/`, `src/main/standards/claude-code/`, `src/main/standards/model-providers/` | M1, M7, M8, M10, M11. The Claude Code connection waits for a way to reach a program on this computer (native messaging, not built) |
| The Nym tunnel | `src/protocols/nym-tunnel/` | S8a (Nym as a tunnel integration), S8b (the default tunnel as the first row of the order) |
| The payment facilitators and executors | `src/main/payments/executors/`, `src/payments/facilitators/`, `src/payments/clients/` | S11a to S11f. The THORChain and Boltz packages import their clients until then |
| The chains' payload codecs, decoders and screens of the Wallet System | `src/wallet/btc/`, `src/wallet/eth/`, `src/wallet/nostr/` | The payments step, which decides them: the folders stay listed until it does |

Outside those folders the guard counts the service names of every other core file, and a file may not name one more often than
its baseline says. The baseline holds 420 files in all. Eleven of them keep names that only a later step removes:

| Still named in core files | Where | Held for |
|---|---|---|
| Nym's route kind: the union of the kinds a route has and the tables built on it, in the verifier and its host (nine files) | `src/main/verifier/` (`host-config.ts`, `host-message-guards.ts`, `host-proxy.ts`, `load-steps-check.ts`, `node-route.ts`, `verifier-subsystem.ts`) and `src/protocols/verifier-host/` (`serve/route-of.ts`, `tunnel-routes.ts`, `tunnel-words.ts`) | S8 |
| The payments test network's seam (one file) | `src/main/verifier/test-seam.ts` | S11 |
| The name of the file that stores the partition salt (one file) | `src/main/verifier/verifier-store.ts` | Nothing moves it: the salt keys every partition and the route isolation secret, so renaming the file would lose the salt on every profile that has one and key both again. The file name still carries a service's name, which is why the count stays |

The other 409 files are held at their counts as well; the baseline names no step for them, and a count only goes down.

The marks the build bundles for its built-in rows are tables of ids and files (`src/main/integrations/builtins/mark-digests.ts`,
`src/renderer/pages/shared/service-icon.ts`), and the Available networks popup (`src/main/networks/`) still draws a card of its
own for Nym: shell pages that draw some built-ins by name, until S13a and S13b draw every row the same way, built in or added. The
health source (`src/main/integrations/builtin-health.ts`) holds no service name any more.

The pages of the IPFS and Swarm packages are drawn as an added package's page is, from the package's own bundle, and their services
are the packages' own code behind two doors of core (`src/packages/ipfs/main/`, `src/packages/swarm/main/`): core holds none of them.

No other service is core's, and a new service is a package from its first commit.

## Context

The browser ships fourteen packets and one shelf-only package. Before the move, two built-ins ran as integrations
(the `web3://` protocol and the AI agent) and the rest was core code in the main process, the verifier host and the
node host. Some of it was built in before the integration type that fits it existed (the light client, the Bitcoin
node, the facilitators' nodes, the built-in Account). The rest used what no integration could have: answers counted as
proven because the light client gave them, groups of a code only core answered, a utility process with listeners and
UDP, files sealed by the OS keyring, addresses on this computer and the local network, a fixed place in "Load sites
from", and server lists in core.

A service in core is a service a third party cannot build: whatever the built-in uses, an integration of its type
cannot, and every new service means editing core.

## Alternatives considered

- **Package folders behind an import boundary, running in core's processes with core's privileges.** Rejected: a
  third party still cannot build what a built-in is, core still branches on built-in rows, and a fault in a service
  runs with the browser's privileges.
- **Interfaces in core with the built-ins implementing them.** Rejected: the interface takes the shape of its one
  implementation, and the next service needs core changed.
- **A proof checker for each chain in core**, so answers stay proven by core code. Rejected: it is code specific to one
  chain in core.
- **An answer proven by the rating of the integration that gave it.** Rejected: the integration that checked the
  answer is the one that knows whether it did; a rating judges the integration as a whole, and the person already sees
  it beside what the integration served.
- **A second permission system for a built-in's sockets, files and secrets** (a power of its own for each need).
  Rejected: an integration is one more holder of a grant a site can hold, and a need no site can state is a gap in
  the site grants, closed for both.
- **A process host with powers of its own for nodes that need listeners, UDP or port mapping.** Not built: a node runs
  in a page or a Worker under the grants a site could hold, and a process host returns only if a measured node cannot
  run there.
- **A budget by measured cost for hosts, and limits on a package's sockets.** Not built: no limit stands; memory
  pressure sleeps a host.
- **Starting a program, or listening on a port, as a grant of its own.** Rejected: a grant to run any program reaches
  everything the person can. A program the person installed for an integration, reached by native messaging as Chrome
  extensions reach one, is the planned way and is not built.
- **Each package in a repository of its own, fetched by its hash.** Rejected for now: one repository builds, tests and
  releases the browser and its packages together. A package served from its own pinned bundle can leave the repository
  later with nothing in core changing.

## Reasoning

One path for the browser's services and for a third party's means the integration model is proven by every service
Orivon ships. A gap a built-in meets is a gap every third party meets, closed once for all of them. A service sealed in
its own host reaches only what its grants allow, so a fault in it stays there.

## Consequences

- An integration that says its answers are proven is believed, an installed one as much as the browser's own. What it
  serves shows its level beside it, and the person chooses which integrations answer.
- The groups of the IPFS and Swarm codes that only core answered are answered by their packages, which are handed a
  site's kept files after the browser's check and an opaque handle of the site in place of its name.
- Contracts changed: an answer of a network code carries whether it is proven; a protocol or data-gathering
  declaration brings its own row in "Load sites from"; every integration may declare `capabilities`, and the per-type
  `net` list is gone; a search declaration carries a keyword and a mode; a name-resolution declaration lists its
  gateways; a code may be kept to the integrations of one package; a Crypto declares the payload types it decodes
  and checks.
- A built-in is judged and removable like any integration, so a profile can run without one, and what reads its
  codes names a missing provider in words, as for an added one.
- More processes run, and the first start does more: each packet is added before the first window. Each package's first
  start, page loads and memory are measured against the build before it, on Linux; Windows and macOS runs follow.
- This amends [ADR-0031](ADR-0031-helios-is-the-light-client.md) (the light client runs in its package's host, with
  the same pin and server fence),
  [ADR-TBD](ADR-TBD-bitcoin-reads-go-through-a-built-in-esplora-node-labelled-connection-l1.md) (the Bitcoin node),
  [ADR-TBD](ADR-TBD-a-facilitator-reaches-its-own-service-through-a-network-node-shipped-beside-it.md) (a facilitator's
  node code is kept to its package instead of to the browser),
  [ADR-TBD](ADR-TBD-a-bitcoin-link-opens-the-built-in-payment-sheet.md) (the payment sheet is the wallet package's row),
  [ADR-TBD](ADR-TBD-search-providers-are-integrations.md) (the built-in engines are declarations, and a declaration may
  carry a keyword and a mode: the person's own keyword is still theirs) and
  [ADR-TBD](ADR-TBD-the-built-in-account-is-created-at-first-launch-and-sealed-by-the-os-keyring.md) (the seed is kept
  by the Account integration, in storage the OS keyring seals). Two more follow when their services move:
  [ADR-0083](ADR-0083-nym-is-the-built-in-tunnel-and-runs-in-a-utility-process-of-its-own.md) (Nym as a tunnel
  integration) and
  [ADR-TBD](ADR-TBD-a-language-model-is-a-standard-code-the-persons-providers-answer.md) (the model services as
  providers of a package).
- The move touched files every other feature edits, and went one package at a time.

## Reversibility

- **Cost to reverse:** expensive. Every service moved, the host gained capabilities every integration can then ask
  for, and contracts gained fields apps rely on.
- **What would make us revisit:** a package that cannot match its load time or memory in core after the host's gaps
  are closed; or a capability that cannot be offered to every integration of a type at a risk the person can be asked
  to accept.
