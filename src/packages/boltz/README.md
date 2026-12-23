# `src/packages/boltz/`: the Boltz package

**What it is.** Boltz, as two integrations of one site: a `network-node` that answers `BOLTZ_NET_0_1` (a swap's fees and limits, the making of a swap and its status, from `api.boltz.exchange`), and a `payment` integration that Why the swap is built as it is: [`DESIGN.md`](DESIGN.md). Its payment specs are in `e2e/`.
pays a Lightning invoice from Bitcoin through such a swap, with the lock the coins sit in, its refund and the reading of the swaps an earlier version made. It is a packet: the build turns this folder into a site's files under the
name `boltz.orivon.eth`, carries them in the browser, and a profile's first start adds the integrations the listing names through the normal install, with the question answered as pressing Add answers it
([`../../main/preinstalled/`](../../main/preinstalled/README.md)). Each is an installed row, off in private windows until the person allows it there, removed by Remove, and holds no privilege a third party's lacks: the node
reaches the one server in its declaration's `net`, and the payment reaches nothing by itself, only the codes it `uses`. The listing names both, and the carry of the swaps of an earlier version.

**The lock.** A swap's coins are locked to a Taproot output of Boltz's key and a key of the person's made for the leg, spent by Boltz with the invoice's preimage or, from a block height on, by the person alone. The page
refuses at `prepare` whatever is not the output it rebuilds itself. What the leg keeps (`keep`, version 1, read for ever) holds everything a refund is built from and nothing that moves coins: public keys, the payment hash, the
height, the amounts and the address. The page follows the lock on the person's own Bitcoin nodes; Boltz's word only says when to look.

| Folder or file | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The declarations, the two pages and what they provide ([`README.md`](integration/README.md)) | No: plain TypeScript for a Chromium page |
| `packet.ts` | The files the build writes: the pages, their scripts and the manifest, with the icon | No: plain TypeScript, read by the build |
| `main/` | The listing the browser carries and the carry of an earlier version's swaps ([`README.md`](main/README.md)) | No: plain values and functions |

**What it may import.** Core's generic machinery, the Bitcoin library of `src/packages/coin-lib/btc/`, and among its own folders only what points the same way: `main/` and `packet.ts` take `integration/`, and `integration/` takes neither
`main/` nor `electron`. Of `src/payments/` it takes the invoice decoder and the bounded read; `../tests/boundary.test.ts` names exactly these files. The build bundles `integration/` into the pages' scripts. **What it must never
import.** Another package. **What core must never import** of it: anything but `main/index.ts`, and only the packet list names it.

**Not here.** The packet assembly and the first-start install that every packet shares ([`../../main/preinstalled/`](../../main/preinstalled/), [`../../../scripts/build/bundles/`](../../../scripts/build/bundles/)) and the host a bundle
runs in ([`../../main/integration-host/`](../../main/integration-host/)) are core's. So are asking the person, signing, sending, storing a leg and keeping its `keep` ([`../../main/payments/`](../../main/payments/)).
