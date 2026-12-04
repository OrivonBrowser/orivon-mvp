# `src/packages/thorchain/`: the THORChain package

**What it is.** The THORChain node that comes with the browser, as a packet: the files of the site `thorchain.orivon.eth`, which the build makes from this folder and the browser adds at a profile's first start, with no question, as the rows
an Add of the same files writes ([`../../main/preinstalled/`](../../main/preinstalled/)). The site declares one `network-node` integration, `thornode` (`THORNODE_NET_0_1`: a swap's quote, the vaults a deposit goes to and a deposit's status,
from the THORNode operators Nine Realms and Liquify). It hosts a hidden page that provides its code, declared as any installed network node declares itself, so the row is `https://thorchain.orivon.eth#thornode`, removable and off in a private
window until the person allows it, and its host starts from the copy the profile pinned. The package is named `orivon.thorchain` (its manifest's `id`), and the facilitator row that swaps through THORChain, which core still describes under that name, is on the
same card ([`../README.md`](../README.md) says what a package is). Only the browser's own payments ask the node: the code is `browserOnly`, and the grant `browser-calls` ("Answers your browser's own payments") is among what the install records, as it
is for any installed node that provides the code. The Web3 Score judges the node under `integration:<bundle hash>#thornode`.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The declaration, the page and the row it provides: the quotes, the vaults and the status of a deposit over the THORNode client and the quorum of operators ([`README.md`](integration/README.md)) | No: plain TypeScript for a Chromium page |
| `icon.png` | The picture the declaration and the card are drawn with: the THORChain icon, the same file core's own mark for the facilitator row is (source and terms in [`../../renderer/assets/integrations/README.md`](../../renderer/assets/integrations/README.md)), kept for this package because the build's list pairs its name with its origin | No |
| `packet.ts` | The files of the site as `PacketContent`: the page, the source of its script, the picture and the manifest | No: the build reads it |
| `main/index.ts` | The door: `THORCHAIN_PACKET`, the listing the build and the first start read (the address, the declaration id, the publisher) ([`main/README.md`](main/README.md)) | No |

**What it may import.** Core's generic machinery, and among its own folders only what points the same way: `integration/` takes neither `main/` nor `electron`. It imports one thing of core's that is not generic, the THORNode client and the
quorum of operators (`src/payments/clients/thornode*.ts`) and the THORChain asset table (`src/payments/facilitators/thorchain-assets.ts`), which the facilitator that swaps through THORChain uses too and which stay core's;
`../tests/boundary.test.ts` names exactly these. The build bundles `integration/` into the page's script. **What it must never import.** Another package.
**What core must never import** of it: anything but `main/index.ts`, which only the list of the packets the build adds (`../preinstalled.ts`) imports.

**Not here.** The first-start install every packet shares, and the host a page runs in, are core's ([`../../main/preinstalled/`](../../main/preinstalled/), [`../../main/integration-host/`](../../main/integration-host/)). The facilitator and the executor that
swap through THORChain ask this node through the router and are core's ([`../../main/payments/`](../../main/payments/)).
