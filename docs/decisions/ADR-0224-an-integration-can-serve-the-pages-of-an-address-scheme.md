# ADR-0224: An integration can serve the pages of an address scheme

- **Status:** proposed; amends [ADR-0038](ADR-0038-an-address-scheme-is-shown-as-itself-and-served-over-https.md) on which schemes the browser serves and when they are known
- **Date:** 2026-11-12
- **Type:** architecture / security
- **Decided by:** owner (any integration may add its own `<name>://`, which also makes `link-scheme` installable; `web3://` as built-in integrations, read through the person's Ethereum nodes; EthStorage files checked against their KZG commitments, off by default; a page shows Level 2 at most until a Web3 Score provider judges the integration that served it, and no cap once it is judged Web3; a built-in protocol row behaves exactly as an installed one and differs only in being pre-installed); AI recommendation, under the owner's delegation of the shape, for everything below, *provisional* where marked
- **Builds on:** [ADR-0173](ADR-0173-data-gathering-integrations-answer-a-gather-protocol.md) (data sources answer a gather protocol through main), [ADR-0161](ADR-0161-link-scheme-handlers-are-integrations.md) (an exclusive row per scheme), [ADR-0209](ADR-0209-a-web3-score-provider-judges-integrations-and-defines-marks.md) (integration verdicts), [ADR-0155](ADR-0155-a-site-holding-broad-grants-is-asked-again-before-it-loads-from-a-server-nothing-can-check.md) (the hold before an unchecked load)

## Decision

A new integration type, `protocol`, serves the pages of the address schemes it declares. Its declaration mirrors the
browser's own protocol descriptor: `schemes`, `followsNames?: true` and `loadingScreen?`. It is hosted as a page or a
component and is of the egress reach class. It provides the official, browser-only code `PROTOCOL_0_1`, implied by the
type, with three functions:

- `canonical(scheme, name)` gives the one spelling of a name;
- `mount(scheme, name, partition)` fixes what one page load reads and returns an identity;
- `read(mountId, path, query, offset, length)` returns a status, filtered headers and at most 1 MiB of body per call.

**One row per scheme.** Each scheme has one active row: the type is exclusive per scheme, like `link-scheme`. A scheme
is claimed while a row of it is on and not revoked. A claimed scheme loads exactly as a built-in protocol's does:

- typed, linked, `window.open`, at launch or by redirect, it opens at `https://<label>.<scheme>.orivon` and is shown as
  `<scheme>://<name>/<path>`;
- the verifier host serves it through the same mount-and-serve path, asking every row the same way, through main
  and the router with the provider named; the host never answers a claimed scheme itself;
- subresources and frames written with the scheme still do not load.

**What Orivon controls.** Orivon sets the security headers itself and takes only an allowed list of headers and
statuses from the answer. It checks every answer's shape, bounds and consistency, and never parses the bytes.

**Trust.** A Web3 Score provider judges the integration, and that judgement covers the whole flow before the page. A
page a protocol row serves is observed at Level 2 and judged at 3 or 4 by its address, as any website is. The serving
integration caps it: at Level 2 while no provider has judged the integration, at its judged level once one has, and
not at all once it is judged Web3. This is the existing source cap, applied with no built-in exemption. Whether the
reads were proven (a light client) is evidence on the page, never an input to the level.

**Parity.** A built-in protocol row has the same declaration, `PROTOCOL_0_1` contract, router path, answer checks,
header and status rules, trust rule, hold and Settings row as an installed one. It is shipped and pre-installed;
nothing in serving, trust or Settings branches on where a row came from.

**Reserved schemes.** These are refused at install:

- web and browser schemes, and every scheme starting `orivon`;
- Chromium's own schemes, and schemes the external-link gate never hands out;
- the link schemes read with a grammar of their own;
- IANA's permanent schemes and the schemes Orivon registers itself; IANA's provisional and historical schemes stay open, since the person is asked before a row takes the links an app opens now;
- the schemes a built-in descriptor serves, for as long as one does.

**Link schemes.** `link-scheme` declarations install, as their documentation says: one active row per scheme, Ask
each time until the person picks an app. While a scheme is claimed, its `link-scheme` rows receive no links.

**Taking schemes.** A protocol lists at most eight schemes, which the install, update and on-the-fly checks enforce, so
that the question that asks about them names every one. Each scheme is asked about alone: one another row serves asks the
replace question, and one whose links an app opens now (the program the system hands them to, an app the person chose, or the browser asking each time),
or whose holder the system cannot name, starts idle and asks before its links open in the browser through the integration instead. Nothing is claimed unseen. A row the build's own pre-install adds from a package it carries is the one exception, for the schemes the package's manifest lists: the program the system hands its scheme's links to does not hold it, because the browser's own packages serve their schemes inside the browser whatever the system does (what the person chose in the browser, the browser asking each time included, still holds it). A row a person adds, an update adds, or the manifest does not list is held as any integration's.

**On the fly.** A site's on-the-fly protocol serves its scheme only for the pages opened from that site, while the
site is open. Its Add to browser press is acted on only after the person's own click or key press in that tab, and only
while no installed or built-in row serves the scheme.

**First users.** `web3://` (ERC-6860, Ethereum mainnet) is the first built-in row, `builtin:web3`: a page-hosted
integration bundled with the browser, as the built-in AI agent is, reading Ethereum only through
`ETH_NET_0_1_READONLY` and following no offchain lookup, as any integration. In manual mode it shows an answer that is
not ABI `bytes` as the page as it came, because a Solidity `fallback` returns its data raw and ERC-4804 left it open.

## How a name is shown

This amends the 2026-10-12 text of [ADR-0038](ADR-0038-an-address-scheme-is-shown-as-itself-and-served-over-https.md), which showed a name under a
top-level domain by the scheme of the built-in protocol whose gatherer loaded it, and as its plain origin until then. A name an integration serves
(`web3://`) could not be shown that way, and a table in the core that named the schemes would have been one more place to edit for each new one.

A name under a top-level domain is shown by what served it, wherever an address or an origin is shown (the address bar, the loading screen, history,
the site sheet, a page that says "Nothing here"):

- **A row was tried for the name's records**, whether the page then loaded or failed, and its source names a scheme: `<scheme>://<name>/<path>`. The
  scheme belongs to the source and is set where the source is made: its protocol's first scheme (`ipfs`, `bzz`), the scheme of the claim the Web3 row
  asks (`web3`, whichever integration claims it), or the one an installed source declares. A source whose scheme names one thing and never a name (EthFS)
  names none.
- **A source that names none served it**, such as the web server rows or an installed source that declares none, or main's front dialled an address
  the chain gave or handed the name to the engine: `https://<name>/<path>`, the URL itself. The front records this when it decides, only on a change.
- **Nothing was found, or nothing is known yet**: `<name>/<path>` with no scheme, and `<name>` alone when the path is `/` and no query or hash follows.
  A load whose name has no records (not found, unavailable, no resolver on, the engine's end) makes the host forget what it reported, so the text
  does not keep a scheme the name was found under before. A load that finds records and then stops at a row that asks, at a hold, or at records
  nothing can load keeps what was reported before, as does a load its deadline or the person ended before the name was proved.

The core writes no scheme to do this. The host reports the scheme of each row when it is tried (the empty word forgets, the word `https` stands for "no scheme"),
main keeps it per name (4096 names, as before), and the address module reads it back and checks only that it is shaped as a scheme and is not one the
browser keeps.

**Typing back.** The bare text opens `https://<name>/`, as a host typed with no scheme always has. A shown `<scheme>://<name>/` is an address of that
scheme and is read as one. For `web3://<name>/` this means the typed address still opens the scheme's own host (`<label>.web3.orivon`), where the
integration reads the contract by itself, while the page the Web3 row serves lives at the name's own origin. The same shown text can therefore name
two origins of one contract, each with its own storage and grants. This is accepted: the origin a page was proved at stays the name's own, and the
scheme's host stays the integration's, so neither can answer for the other.

**What the text is no longer.** A bare name is no URL, so what hands an address to something else (share, QR code, shortcut) uses the tab's own URL
in that case, and what compares sites by the shown text compares the shown site (`shownSite`).

## Context

The owner asked that any integration be able to add its own `<name>://` and that `web3://` ship as built-in
integrations, with the shape left to the long term "for all future integrations, even unknown ones".

**How things stood.** Until now, an address loaded as a page only for the four protocols compiled into the browser:
ENS, IPFS, Swarm and EthFS (`src/protocols/builtin.ts`). Their schemes were fixed at construction of the address table.

**Why a site could not do it.** A Web3site that draws `web3://` pages inside its own frame works, but every contract
then shares that tab's history and origin, and none can hold permissions or show a score of its own.

**What the shared suffix allows.** ADR-0038 had kept one shared `.orivon` suffix routed to the verifier at launch so
that a protocol could later be added with no restart. This decision uses it.

## Alternatives considered

- **Widen `link-scheme` with serving fields.** Lost because it mixes two jobs: routing a link to an app, and serving an
  address space. `bitcoin:` and `mailto:` rows would carry fields they can never use, and the four built-in protocols
  could never become rows of it.
- **One function, `read(address, path, init)`, streaming.**
  - Lost because one page load could mix two versions of a mutable source (two blocks of a contract), with nothing to
    pin.
  - Two spellings of a name would give one site two origins.
  - A WebAssembly component cannot stream.
  - A stream is capped at 16 MiB in all.
  - Ranges would need the provider's cooperation.
- **A data-gathering integration with a scheme field.** Lost because data-gathering answers files of a record the
  browser already knows (`DATA_GATHERING_0_1` mounts `{type, value}` records under a namespace). A scheme has no
  record: the integration itself interprets the address.
- **An ordered list per scheme, with fallback.** Lost because when the first row fails, a second implementation would
  answer under the same origin: one origin, two contents, and storage and grants shared across both.
- **A new origin form (`<scheme>-<name>.orivon`, or a custom Chromium scheme).**
  - A custom scheme must be registered before the app is ready, so it rules out schemes added while the browser runs.
  - A flat form would break the certificate, partition, fence and extension rules that work by
    `.<scheme>.orivon`.
- **Let a provider set any header.** Lost because cookies, HSTS, service-worker scope and the browser's own
  `x-orivon-*` marks would be a provider's to forge.
- **Level 1 for an installed row's pages, Level 2 only for bytes Orivon proved.** Lost to the owner's rule: it would
  make a built-in row behave differently from an installed one, and it would keep every third-party protocol at Web2
  however well a provider judged it. A provider's judgement of the integration is what covers bytes Orivon cannot hash.
- **A host-local answerer for built-in rows, reading the host's own Ethereum nodes.** Lost to parity: a built-in row
  would have a path, bounds and failure modes an installed one lacks, and its parsers would run in the verifier host.

## Reasoning

**Same origin form as the built-ins.** The type mirrors the descriptor and serves at the descriptor's origin form, so
every path that already works for `ipfs://` works for a new scheme from one change: a live scheme set in the address
table. That covers the address bar, links, history, the loading screen, external links, the certificate, the
partition, the fence and the evidence. The serving path is the same one.

**Why three functions.** `canonical` and `mount` are the two decisions a protocol nobody knows yet must make, and the
browser cannot make them for it: which spelling is the site, and which version a load reads. `read` by offset fits:

- the router's bounds;
- components;
- ranges;
- media past 16 MiB.

**Why the integration's judgement sets the cap.** Orivon cannot hash a contract's answer or a peer's log, so its own
check stops at the answer's shape and rules. What vouches for the bytes is the code that fetched them, and the Web3
Score provider judges that code. The source cap already expresses this for data sources ("no more than the source").
Using it unchanged keeps one rule, in one place, for every protocol.

**Why exclusive.** One active row per scheme matches how a person thinks of an address: `web3://x` is one site.

## Consequences

**What changes in the code.**

- `src/contracts/integrations.ts` gains `ProtocolIntegration`, and the standard set gains `PROTOCOL_0_1` and a module
  kind `protocol`. Both cost every app and integration written against them (contracts surface, a Changed-for-apps
  line).
- The address table's scheme set becomes live.
  - Every reader of it already reads it per call, but a scheme can now appear or vanish while pages are open.
  - A tab on a scheme that is no longer claimed gets a page saying so on its next load.
- The verifier host serves bytes it cannot check from code it did not write, the browser's own `builtin:web3`
  included.
  - The header and status allow-list, the consistency checks and the service-worker rule are the whole defence.
  - Chromium's sandbox decodes `content-encoding`, never main.
- A protocol row sees every address opened through it: the scheme, names, paths and queries. The privacy notice and
  the outbound requests inventory say so.
- `link-scheme` and `protocol` interact: a claimed scheme's links stop reaching its link-scheme rows.
- A page served through a protocol row can reach Level 4 when its integration is judged Web3 and its address is judged
  4. The level then rests on the provider's judgement of the integration as much as on the page's own.
- A name kept offchain (CCIP-Read) does not open through `builtin:web3`, as through any integration.
- The reserved list grows with IANA's permanent schemes. It is a pinned snapshot, refreshed with the TLD list.
- On-the-fly protocols need a per-tab scope token stamped by the shell. This is one more header the shell owns.

**Owed by the release.**

- A Changed-for-apps line for `ProtocolIntegration`, `PROTOCOL_0_1`, the module kind and the `orivon-scheme/1` file
  format.
- An outbound-requests inventory row.

## Reversibility

- **Cost to reverse:** expensive. The declaration and `PROTOCOL_0_1` are contracts that integrations are written
  against, and the served origins hold people's storage and grants. The serving path and the reserved list are cheap.
- **What would make us revisit:**
  - a protocol that cannot fit a canonical name in one 63-character label and cannot shorten it (add a qualifier
    label);
  - a protocol that needs request headers or methods other than GET and HEAD (a `PROTOCOL_0_2`);
  - moving the four built-in descriptors into rows (the design keeps that open: one address table, one serving path,
    a reservation computed from the descriptors).
