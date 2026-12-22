# `src/packages/nodes/integration/`: the pages of the Bitcoin node and the prices node

**What lives here.** The source of two `network-node` integrations: `bitcoin`, a hidden page (`hosting: 'page'`), and `prices`, a Worker (`hosting: 'worker'`). The browser bundles each into one script, puts both in one bundle with a manifest that declares the two
integrations like any site would, and the browser adds that site at a profile's first start ([`../main/`](../main/)). A page runs exactly as an installed node's does: it provides the functions of
its codes (`provide`), refuses a call that is malformed (`refusal`, which the asker reads as `invalid` and which ends the walk) and holds no privilege a third party's node lacks. The Bitcoin page makes its requests
with its own `fetch`, which the broker holds to the two servers it declares; the prices page declares no server and reads through `context.use('ETH_NET_0_1_READONLY')`.

| File | Job |
|---|---|
| `declaration.ts` | The two declarations (`BITCOIN_DECLARATION`, `PRICES_DECLARATION`), the address of the site, the ids of the declarations and the manifest the packet carries. Read by the build and by the browser |
| `transaction.ts` | `isSerializedTransaction`: whether bytes are a Bitcoin transaction in form (inputs, outputs, witnesses, locktime and nothing after), which the Bitcoin page asks before it posts one to an explorer |
| `bitcoin-row.ts` | The functions of `BTC_NET_0_1`: reads of an address's coins and history, a transaction, an output's spender, the fees and the height, and the broadcast, over the Esplora client |
| `prices-row.ts` | The `price` function of `ETH_PRICE_0_1` and `BTC_PRICE_0_1`: one `latestRoundData()` of the coin's USD feed through the call being answered, in dollars only, as one source |
| `chainlink.ts` | The feeds, the encoding of the call and the decoding of the answer, and what makes an answer a price (not zero, not negative, not older than two hours) |
| `esplora/` | The Esplora client and the order of the servers ([`README.md`](esplora/README.md)) |
| `pages.ts`, `bitcoin-host.ts`, `prices-host.ts` | The document of the Bitcoin node and the two scripts, each of which hands its rows to the browser |

**Tied to Electron?** No. Every file is plain TypeScript for a Chromium page and runs under plain vitest; the two `*-host.ts` files are the only ones that touch `window` or `self`. Durable: nothing here would change with the engine.

**What it depends on.** [`../../../contracts/`](../../../contracts/) for the types of the host surface and of the declaration, [`../../../standards/`](../../../standards/) in its tests, and `viem` (the ABI of a feed's call), bundled into the prices script. It is no native module.

**What it must never import.** `electron`, anything under `../main/` or core's `../../../main/`, or a module that reaches a network by itself. The Bitcoin page script names one `globalThis.fetch` and the prices page script
none, and a unit test (`../tests/packet.test.ts`) fails when either names another way out.

**Owner stream.** `broker`.

## Design notes

**A failure reads as the walk expects.** A call that fails with the explorer's refusal (an address that is not one, a transaction the network rejects with a 400) ends as `refusal`, which the asker reads as `invalid`;
every other failure is thrown, which the router reads as `unavailable` for a read, so the next provider of the code is asked, and as `timeout` for a broadcast, so the router never sends a transaction twice. A broadcast
is one POST to the first server, whatever it answers, and bytes that are no transaction in form are refused by the page before any server is asked: a test of the install gives the page an argument no module forbids, and an explorer is no part of that test.

**The prices node has no network of its own.** It declares no network kind and the one code it uses, so the level it shows is what the Web3 Score settles for it, never above the level of the provider that answers `ETH_NET_0_1_READONLY` first, and
"Integration not rated" until the watch has judged it; the Ethereum node sees the call as part of the one it serves, so its route, its limits and its health are those of the party the price is read for. It answers `USD` and nothing else.

**The Bitcoin node is judged by the Web3 Score.** Nothing in this folder carries a level. The row reads "Integration not rated" until the watch judges `integration:<bundle hash>#bitcoin`, as it does for an installed
copy of the same files.
