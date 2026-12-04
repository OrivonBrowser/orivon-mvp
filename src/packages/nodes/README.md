# `src/packages/nodes/`: the network nodes package

**What it is.** The Bitcoin node and the prices node that come with the browser, as two `network-node` integrations of one bundle served at `https://nodes.<RESERVED_HOST>`: `builtin:esplora` (`BTC_NET_0_1`, the
reads of an address, a transaction and the fees, and the broadcast, from mempool.space and blockstream.info) and `builtin:chainlink-prices` (`ETH_PRICE_0_1` and `BTC_PRICE_0_1`, the dollars of a Chainlink feed read
through the person's Ethereum node). Each hosts a hidden page that provides its codes, declared as any installed network node declares itself, and not core ([`../README.md`](../README.md) says what that means).
Two principals, `integration:https://nodes.<RESERVED_HOST>#bitcoin` and `#prices`, are two records of one origin; the Web3 Score judges each under `integration:<bundle hash>#<declaration id>`.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The two declarations, the two pages and the rows they provide: the Bitcoin node over the Esplora client, the prices node over the Chainlink decoding ([`README.md`](integration/README.md)) | No: plain TypeScript for a Chromium page |
| `integration/esplora/` | The Esplora client and the order of its servers ([`README.md`](integration/esplora/README.md)) | No: pure functions over an injected `fetch` |
| `main/` | How the browser carries and starts the two hosts: the bundle's assembly and embedding, the host specs ([`README.md`](main/README.md)) | `host-spec.ts`, through the host service types |
| `main/index.ts` | The door: the declarations, the row ids and keys, `NODES_ORIGIN`, `embeddedNodesBundleHash`, `nodesRows` and `NODES_SHIPPED` | As `main/` |

**What it may import.** Core's generic machinery and, among its own folders, only what points the same way: `main/` takes `integration/`, and `integration/` takes neither `main/` nor `electron`. The build bundles
`integration/` into each page's script. **What it must never import.** Another package. **What core must never import** of it: anything but `main/index.ts`.

**Not here.** The shipped-bundle assembly, storage and grant that every shipped integration shares ([`../../main/shipped-bundle/`](../../main/shipped-bundle/)), the lists that carry these two ([`../../main/integrations/builtins/shipped.ts`](../../main/integrations/builtins/shipped.ts), [`../../main/integrations/builtins/nodes.ts`](../../main/integrations/builtins/nodes.ts)) and the host a bundle runs in
([`../../main/integration-host/`](../../main/integration-host/)) are core's. The EthFS node is still core's ([`../../main/network-nodes/`](../../main/network-nodes/)); the THORChain and Boltz nodes are packages of their own ([`../thorchain/`](../thorchain/), [`../boltz/`](../boltz/)).
