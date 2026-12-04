# `src/packages/nodes/`: the network nodes package

**What it is.** The Bitcoin node and the prices node that come with the browser, as one packet: the files of the site `nodes.orivon.eth`, which the build makes from this folder and the browser adds at a profile's first start, with no question, as the rows
an Add of the same files writes (`../../main/preinstalled/`). The site declares two `network-node` integrations: `bitcoin` (`BTC_NET_0_1`, the reads of an address, a transaction and the fees, and the broadcast, from mempool.space and
blockstream.info) and `prices` (`ETH_PRICE_0_1` and `BTC_PRICE_0_1`, the dollars of a Chainlink feed read through the person's Ethereum node, stored as one row for each code). Each hosts a hidden page that provides its codes, declared as any installed
network node declares itself, so the rows are `https://nodes.orivon.eth#bitcoin` and `#prices`, removable and off in a private window until the person allows them, and each host starts from the copy the profile pinned. The package is named
`orivon.nodes` (its manifest's `id`), and Gnosis Chain's light client, a row core still describes under that name, is on the same card ([`../README.md`](../README.md) says what a package is).

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The two declarations, the two pages, the rows they provide and the check of a transaction's form: the Bitcoin node over the Esplora client, the prices node over the Chainlink decoding ([`README.md`](integration/README.md)) | No: plain TypeScript for a Chromium page |
| `integration/esplora/` | The Esplora client and the order of its servers ([`README.md`](integration/esplora/README.md)) | No: pure functions over an injected `fetch` |
| `icons/` | The two pictures the declarations name, the mempool.space and Chainlink marks the build imports into the packet (sources in [`../../renderer/assets/integrations/README.md`](../../renderer/assets/integrations/README.md)) | No |
| `packet.ts` | The files of the site as `PacketContent`: the pages, the sources of the page scripts, the icons and the manifest | No: the build reads it |
| `main/index.ts` | The door: `NODES_PACKET`, the listing the build and the first start read (the address, the two declaration ids, the publisher) ([`main/README.md`](main/README.md)) | No |

**What it may import.** Core's generic machinery and, among its own folders, only what points the same way: `integration/` takes neither `main/` nor `electron`. The build bundles `integration/` into each page's script. **What it must never import.** Another package.
**What core must never import** of it: anything but `main/index.ts`, and only the list of the packets the build adds (`../../main/preinstalled/packets.ts`) does.

**Not here.** The first-start install every packet shares, and the host a page runs in, are core's ([`../../main/preinstalled/`](../../main/preinstalled/), [`../../main/integration-host/`](../../main/integration-host/)). The EthFS node is still core's
([`../../main/network-nodes/`](../../main/network-nodes/)); the THORChain and Boltz nodes are packages of their own ([`../thorchain/`](../thorchain/), [`../boltz/`](../boltz/)).
