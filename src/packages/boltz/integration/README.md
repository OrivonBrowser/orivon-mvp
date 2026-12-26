# `src/packages/boltz/integration/`: the pages of the Boltz package

**What lives here.** The source of two hidden pages, a `network-node` and a `payment` integration with `hosting: 'page'`. The build bundles each page into one script and puts them in a packet with a manifest that declares the
integrations like any site would ([`../README.md`](../README.md)). The node's page runs exactly as an installed node's does: it provides the functions of its code (`provide`) and refuses a request that is not well formed or that Boltz refuses
(`refusal`, which the asker reads as `invalid` and which ends the router's walk, for a write too). Any other failure of a read reads `unavailable` and of a write `timeout`, so the router goes on to the next provider. It
makes its requests with its own `fetch`, which the broker holds to the one server it declares and which never follows a redirect.

The payment page answers the facilitator code: `quote`, `check`, `prepare`, `status` and `next`. It holds no key and sends nothing. `prepare` refuses a swap that is not exactly the one rebuilt from the invoice's hash, the leg's
key and Boltz's key, or whose height or amount is out of bounds, and answers one Bitcoin deposit with the time after which it is never sent. `status` reads the lock on the person's Bitcoin nodes: `sent` with the preimage once
a claim shows it, `step` when a block holds the lockup unspent at its height, `returned` when a refund the person signed is in a block, `failed` when a block holds a spend by the output's own key. A spend that neither shows the preimage nor carries a signature of the lockup's keys is not believed. `next` builds the refund as a PSBT for the address it is given.
Anything it cannot read leaves the leg waiting, never ended.

| File | Job |
|---|---|
| `declaration.ts` | The two declarations, the package names, the ids and codes, the server read from the client's endpoint, and the manifest the packet carries |
| `client.ts` | The client of Boltz's API, over an injected `fetch`, reading every answer strictly |
| `boltz-row.ts` | The functions of `BOLTZ_NET_0_1`: `pairs`, `createSubmarine` and `swapStatus`, over the Boltz client; a Boltz answer that refuses the request is a `refusal` |
| `swap-row.ts` | The facilitator functions of the payment: the price, the checks of an invoice, the swap and what it answers |
| `lock-tree.ts`, `keep.ts` | The lock's two scripts and output, the check of what Boltz made, and the text a leg keeps of it |
| `follow.ts`, `spend.ts`, `refund.ts` | Where the lock stands on the chain, which way it was spent, and the refund's PSBT |
| `pages.ts`, `boltz-host.ts`, `swap-host.ts` | The documents and the scripts they load, which hand each page's functions to the browser |
| `icon.ts` | The icon's SVG text, which the packet writes as a file |

**Tied to Electron?** No. Every file is plain TypeScript for a Chromium page and runs under plain vitest; `boltz-host.ts` and `swap-host.ts` are the only ones that touch `window`. Durable: nothing here would change with the engine.

**What it depends on.** [`../../../contracts/`](../../../contracts/) for the types of the host surface and of the declarations, the Bitcoin library of `../../../packages/coin-lib/btc/`, and the invoice decoder and bounded read of
`../../../payments/` named in [`../README.md`](../README.md).

**What it must never import.** `electron`, anything under `../main/` or core's `../../../main/`, or a module that reaches a network by itself. The node's script names one `globalThis.fetch`, the payment's none, and a unit test
(`../main/tests/packet.test.ts`) fails when it names another way out.

**Owner stream.** `integrations`.
