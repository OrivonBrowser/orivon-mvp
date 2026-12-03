# ADR-TBD: Every built-in service is an integration, and core holds none

- **Status:** proposed; how an answer's trust is judged, the wallet's scope, programs on the computer and where a
  package's code is kept are *provisional* (section Open points)
- **Date:** 2026-12-03
- **Type:** architecture / security
- **Decided by:** owner (every service the browser ships leaves core; core keeps only the logic that makes integrations
  work together browser-wide, and no code specific to one integration); AI recommendation accepted by default for the
  shape below
- **Builds on:** [ADR-TBD](ADR-TBD-integrations-come-in-packages.md) (packages),
  [ADR-TBD](ADR-TBD-integration-hosting-and-reach-classes.md) (the integration host and reach classes)

## Decision

Core holds the machinery that makes integrations work together, and no service. Every service Orivon ships is a
built-in package that runs as an integration of an existing type, through the integration host, as an installed
integration of that type runs.

- **Core** is the registry, packages and the person's order; standards, the code router, the broker, grants and risk;
  the integration host; the name router and the load walk; the generic layers of the Wallet System and of the payment
  route planner; trust and the Web3 Score machinery; the pages that draw what integrations declare; and the browser
  itself. No core file knows a protocol, a chain, a node, a server, a provider, a facilitator, a tunnel, a model
  service, a link grammar or an engine list.
- **A built-in package** is the code in `src/packages/<name>/`, built with a manifest into a bundle when the browser is
  built, pinned by its hash, carried by the browser, served from an origin no site can hold, and registered as the
  built-in rows of its package. It holds no privilege an installed integration of its type lacks, and a test fails when
  core names one of its rows or branches on it, as the `web3://` protocol's does today.
- **A capability a built-in needs is the host's, for every integration of the type.** It is given behind a grant with a
  risk, or the built-in gives it up. Core never branches on a built-in row.
- **What core reads of a service comes from its declaration:** the schemes and top-level domains it serves, its rows in
  "Load sites from" and their words, the servers it reaches, its cards and marks. A service's settings are on its
  package's page.
- **A guard keeps core from regrowing:** a core file may not name a service beyond a committed baseline, and the
  baseline only shrinks.

## Context

The browser ships sixteen built-in packages. Two built-ins run as integrations today, the `web3://` protocol and the AI
agent; the IPFS and Swarm packages keep their pages in `src/packages/`; everything else is core code, in the main
process, the verifier host and the node host. Some of it was built in before the integration type that fits it existed
(the light client, the Nym tunnel, the Bitcoin node, the facilitators' nodes, the built-in Account). The rest uses
something no integration can have: answers counted as proven because the light client gave them, groups of a code only
core answers, a utility process with listeners and UDP, files sealed by the OS keyring, addresses on this computer and
the local network, a fixed place in "Load sites from", and server lists in core.

A service in core is a service a third party cannot build: whatever the built-in uses, an integration of its type
cannot, and every new service means editing core.

## Alternatives considered

- **Package folders behind an import boundary, running in core's processes with core's privileges**, as the IPFS and
  Swarm pages do today. Rejected: a third party still cannot build what a built-in is, core still branches on built-in
  rows, and a fault in a service runs with the browser's privileges.
- **Interfaces in core with the built-ins implementing them.** Rejected: that is the shape today. The interface takes
  the shape of its one implementation, and the next service needs core changed.
- **A proof checker for each chain in core**, so answers stay proven by core code. Rejected *provisionally*: it is code
  specific to one chain in core; section Open points.
- **Each package in a repository of its own, fetched by its hash at first start.** Deferred *provisionally*: a package
  served from its own pinned bundle can leave this repository later with nothing in core changing.

## Reasoning

One path for the browser's services and for a third party's means the integration model is proven by every service
Orivon ships. A gap a built-in meets is a gap every third party meets, closed once for all of them. A service sealed in
its own host reaches only what its grants allow, so a fault in it stays there.

## Consequences

- The integration host grows: a budget by measured cost instead of four live hosts; a process host for components that
  need listeners, UDP or port mapping; binary files in a shipped bundle; and grants for the local network, storage
  sealed by the OS keyring, a sign-in page and, *provisionally*, a program on this computer.
- Contracts change: a protocol or data-gathering declaration brings its own row in "Load sites from"; `net` is
  declared by every type that reaches the network; a scheme's link grammar is data of its module; a search declaration
  carries a keyword and a mode; a code may be kept to the integrations of one package.
- The groups of the IPFS and Swarm codes that only core answers today are answered by their packages, which are handed
  a site's kept files after the browser's check and an opaque handle of the site in place of its name.
- This amends [ADR-0031](ADR-0031-helios-is-the-light-client.md) (the light client runs in its package's host, with the
  same pin and server fence), [ADR-0083](ADR-0083-nym-is-the-built-in-tunnel-and-runs-in-a-utility-process-of-its-own.md)
  (Nym is a tunnel integration, and the default tunnel is the first row of the order),
  [ADR-TBD](ADR-TBD-bitcoin-reads-go-through-a-built-in-esplora-node-labelled-connection-l1.md) (the Bitcoin node),
  [ADR-TBD](ADR-TBD-a-facilitator-reaches-its-own-service-through-a-network-node-shipped-beside-it.md) (a facilitator's
  node code is kept to its package instead of to the browser),
  [ADR-TBD](ADR-TBD-a-bitcoin-link-opens-the-built-in-payment-sheet.md) (the payment sheet is the wallet package's row),
  [ADR-TBD](ADR-TBD-search-providers-are-integrations.md) (the built-in engines are declarations) and
  [ADR-TBD](ADR-TBD-a-language-model-is-a-standard-code-the-persons-providers-answer.md) (the model services are
  providers of a package).
- More processes run. Each package's first start, page loads and memory are measured against the build before it,
  on Linux, Windows and macOS, before it replaces the core code.
- The move is long, and touches files every other feature edits; it goes one package at a time.

## Open points

- **The trust of an answer.** Today only the light client's answers count as proven, and an installed name resolver's
  records never do. *Provisional*: an answer is trusted by the rating of the integration that gave it, so a light
  client rated as one counts as one, whoever ships it. Settled by the owner, with the security model's rows.
- **The wallet.** Whether the built-in Account (its seed sealed by the OS keyring, its signer with no network), the
  Cryptos with their decoders and answer checks, the address lists and the payment runner's chain plumbing move, and how
  the person is told what they sign when a Crypto's own code says it. Settled by the owner.
- **A program on this computer.** The Claude Code connection starts a program and listens on loopback, which no
  integration may. *Provisional*: native messaging as Chrome has it, a program the person installs that an integration
  with the grant talks to.
- **Where a package's code is kept.** *Provisional*: in this repository, built and carried with the browser.

## Reversibility

- **Cost to reverse:** expensive. Every service moves, the host gains capabilities every integration can then ask for,
  and contracts gain fields apps rely on.
- **What would make us revisit:** a package that cannot match its load time or memory in core after the host's gaps are
  closed; or a capability that cannot be offered to every integration of a type at a risk the person can be asked to
  accept.
