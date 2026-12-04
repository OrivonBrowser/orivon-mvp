# `src/packages/boltz/`: the Boltz package

**What it is.** The Boltz node that comes with the browser, as a `network-node` integration (`BOLTZ_NET_0_1`: a swap's pairs, the swap a Lightning payment is made through and its status, from Boltz at `api.boltz.exchange`). It
is a packet: the build turns this folder into a site's files under the name `boltz.orivon.eth`, carries them in the browser, and a profile's first start adds them through the normal install, with the question answered as
pressing Add answers it ([`../../main/preinstalled/`](../../main/preinstalled/README.md)). The row is then an installed row of id `https://boltz.orivon.eth#boltz-node`, off in private windows until the person allows it
there, and removed by Remove. It hosts a hidden page that provides its code, declared as any installed network node declares itself, and holds no privilege a third party's node lacks: the one server it reaches is in its
declaration's `net`, the grants are what an Add records (the type, the server and `browser-calls`, "Answers your browser's own payments"), and the Web3 Score judges it under `integration:<bundle hash>#boltz-node`.
Only the browser's own payments ask it: the code is `browserOnly`.

| Folder or file | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The declaration, the page and the row it provides: the pairs, the creation of a swap and its status over the Boltz client ([`README.md`](integration/README.md)) | No: plain TypeScript for a Chromium page |
| `packet.ts` | The files the build writes: the pages, the page's script and the manifest, with the icon | No: plain TypeScript, read by the build |
| `main/` | The listing the browser carries, `BOLTZ_PACKET` ([`README.md`](main/README.md)) | No: a plain value |

**What it may import.** Core's generic machinery, and among its own folders only what points the same way: `main/` and `packet.ts` take `integration/`, and `integration/` takes neither `main/` nor `electron`. It imports one
thing of core's that is not generic, the Boltz client (`src/payments/clients/boltz.ts`), which the facilitator that swaps through Boltz uses too and which stays core's; `../tests/boundary.test.ts` names exactly this
file. The build bundles `integration/` into the page's script. **What it must never import.** Another package. **What core must never import** of it: anything but `main/index.ts`, and only the packet list names it.

**Not here.** The packet assembly and the first-start install that every packet shares ([`../../main/preinstalled/`](../../main/preinstalled/), [`../../../scripts/build/bundles/`](../../../scripts/build/bundles/)) and the host a bundle
runs in ([`../../main/integration-host/`](../../main/integration-host/)) are core's. The facilitator and the executor that swap through Boltz ask this node through the router and are core's ([`../../main/payments/`](../../main/payments/)).
