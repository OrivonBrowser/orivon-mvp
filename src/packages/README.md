# `src/packages/`: the code of the packages that come with the browser

**What lives here.** One folder for each built-in package, holding that package's own code and nothing of core's. A package is one offering origin under one reverse-DNS name (`orivon.ipfs`),
and its names under `orivon.` are the browser's alone. Core organises integrations (grouping, naming, the package page, the `orvint://` link) and holds none of what a package serves: a service is added here, never in `src/main/`. What core still holds of a payment is named at the end of this page.

| Folder | What it is |
|---|---|
| `extensions/` | The Default Extensions package, a packet: the extensions a new profile starts with, carried as a site carries one |
| `ipfs/` | The IPFS package: the node's page and its reader, the `ipfs://` protocol integration, the pinning service and its page |
| `helios/` | The Helios package: the Ethereum light client run as a page, a packet that answers the Ethereum read codes; the person's servers are set on its page, and an earlier version's servers and switch are carried into it once |
| `ens/` | The ENS package, a packet: the `.eth` resolver, which only reads, and the record page that changes where a name points |
| `og/` | The `.og` package, a packet: the Linagee `.og` resolver, reading Ethereum through the person's nodes |
| `wei/` | The `.wei` package, a packet: the Wei Name Service resolver, reading Ethereum through the person's nodes |
| `unstoppable/` | The Unstoppable Domains package, a packet: the resolver of the 146 endings its registries hold, reading Polygon, Base, Sonic and Solana from servers of its own and Ethereum through the person's nodes |
| `nodes/` | The network nodes package, a packet: the Bitcoin node (`BTC_NET_0_1`) and the prices node (`ETH_PRICE_0_1`, `BTC_PRICE_0_1`), two declarations of the site `nodes.orivon.eth`: the first with a hidden page, the second a Worker |
| `thorchain/` | The THORChain package, a packet: the THORNode node (`THORNODE_NET_0_1`), one declaration of the site `thorchain.orivon.eth` with a hidden page, added to a profile at its first start from the files the build carries |
| `boltz/` | The Boltz package, a packet: the Boltz node (`BOLTZ_NET_0_1`), one declaration with a hidden page, added to a profile at its first start from the files the build carries |
| `uniswap/` | The Uniswap package, a packet: the Uniswap V3 swaps as a `payment` integration |
| `models/` | The AI models package, a packet: the person's connections to AI models, which answer `LLM_0_1`, and their page |
| `claude-code/` | The Claude Code package, a packet the person adds: their own Claude Code as a provider of `LLM_0_1` |
| `search/` | The search package: the nine engines that come with the browser, as the declarations of a packet (`orivon.search`) added at a profile's first start |
| `swarm/` | The Swarm package: the node's page and its reader, the `bzz://` protocol integration, and the page for storage and the person's own node |
| `ethfs/` | The eth:// package: the integration's page and its packet, the `orivon.ethfs` package the browser adds at the first start |
| `web3/` | The web3:// package: the client, the integration's page and its packet, the `orivon.web3` package the browser adds at the first start |
| `wallet/` | The wallet package, a packet: the Account that keeps recovery phrases in its own storage and signs in its own page, the Cryptos of Ethereum, Bitcoin and Nostr, the address lists and the `bitcoin:` link row |
| `coin-lib/` | No package: the codecs of Bitcoin, Ethereum and Nostr, the key derivation and the payload signers, which several packages import. Core never does |
| `nym/` | The Nym package, a packet: the mixnet client run in the hidden page of a `tunnel` integration, and its page |
| `components/` | The components package: how the shelf lists the parts of Orivon's own that core still describes as rows |
| `attila/` | The Attila package: the Web3 Score provider that comes with the browser, built into a site and added at a profile's first start |
| `agent/` | The AI agent package, a packet: one AI agent, its page, panel and build worker, and the move of what an earlier version's agent kept |
| `preinstalled.ts` | `PREINSTALLED_PACKETS`: the packets the build pre-installs, one line for each, importing that package's door, and `PREINSTALLED_SITES`, the vendored sites it pre-installs. It is no package: core imports this list, so no file of core names a packet's package, and it is the one file here that imports other packages |
| `featured-apps.ts` | `FEATURED_APPS`: the apps Orivon Featured offers, as data (id, name, the address each opens at, one line). It is no package: core imports this list, and it imports nothing |
| `tests/boundary.test.ts` | Fails when core imports more of a package than its door, or a package imports another |

A package folder holds `main/` (the code that runs in the main process, tied to Electron) and `renderer/` (its page, durable DOM code over the bridge), as its pieces need, and a `README.md`. A package whose code also runs outside both keeps that in folders of its own, none of which imports `main/` (`web3/` has `client/` and `integration/`; `nodes/`, `thorchain/` and `boltz/` have `integration/`).

**A packet.** A package the build pre-installs has a `packet.ts` at its root, outside `main/`: the files of its site (pages, the sources of its page scripts, the files it names by repository path such as a `.crx`, its manifest) as `PacketContent`, which the build reads without Electron. Its door exports the `PacketListing` that names it, and one line of `preinstalled.ts` lists it. The build reads that list in plain Node, where no file may import a value of `electron`: a package whose door is tied to Electron keeps its listing in a `listing.ts` at its root, which the door passes on and the list imports (`ipfs/`) (`../main/preinstalled/README.md` says what the build checks).

**The door.** Core reaches a package through one file, `<name>/main/index.ts`, called once from where the standards install and where the internal pages start. A package's own page is not core's code at all: it is a file
of the package's bundle, drawn by the declaration its manifest names (`package.guiHost`) and asking that declaration's page, never the browser. Everything else under a package is its own: core imports none of it, and a test of core may. What a
package needs from core it takes from core's own directories, and what core asks of a package it states as types in core (the IPFS node's settings, its pinning client and its sections of the report are the package's),
so the dependency runs from the package to core and never the other way.

**What a package may import.** Core's generic machinery (`../main/`, `../renderer/pages/shared/`, `../protocols/`, `../contracts/`) and its own files. **What it must never import.** Another package. Of `../payments/` a package imports only the library `tests/boundary.test.ts` names (the invoice decoder, amounts and types, fee bounds, the bounded fetch).
**What core must never import.** Anything of a package but its two doors, and of `src/packages/` outside the packages, only `preinstalled.ts` and `featured-apps.ts`.

**Not here.** Core keeps what a transfer is to the browser and the executors that sign and send a payment's legs, as [`ADR-0252`](../../docs/decisions/ADR-0252-every-built-in-service-is-an-integration-and-core-holds-none.md) lists them. The verifier host, the node library (`../protocols/local-node/`), the registry and the load walk are core's generic machinery.
