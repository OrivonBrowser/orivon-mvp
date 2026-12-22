# `src/packages/thorchain/`: the THORChain package

**What it is.** The THORChain node and swap that come with the browser, as a packet: the files of the site `thorchain.orivon.eth`, which the build makes from this folder. The site declares two integrations, each with a hidden page: Why the swap is built as it is: [`DESIGN.md`](DESIGN.md). Its payment specs are in `e2e/`.
`thornode`, a `network-node` (`THORNODE_NET_0_1`: a swap's quote, the vaults a deposit goes to and a deposit's status, from the THORNode operators Nine Realms and Liquify), which the browser adds at a profile's first start, with no question,
as the rows an Add of the same files writes ([`../../main/preinstalled/`](../../main/preinstalled/)); and `swap`, a `payment` (`FACILITATOR_0_2`: Bitcoin for Ether or USDC and back), which the first start adds beside the node. The rows are removable and
off in a private window until the person allows them, and each host starts from the copy the profile pinned. The package is named `orivon.thorchain` (its manifest's `id`), and the facilitator row that core still describes under that name is on
the same card ([`../README.md`](../README.md) says what a package is). The Web3 Score judges each under `integration:<bundle hash>#<id>`.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The declarations, the two pages and what they provide: the node over the THORNode client and the quorum of operators, and the swap with its checks, its memo and its reading of the chains ([`README.md`](integration/README.md)) | No: plain TypeScript for a Chromium page |
| `icon.png` | The picture the declaration and the card are drawn with: the THORChain icon, the same file core's own mark for the facilitator row is (source and terms in [`../../renderer/assets/integrations/README.md`](../../renderer/assets/integrations/README.md)), kept for this package because the build's list pairs its name with its origin | No |
| `packet.ts` | The files of the site as `PacketContent`: the page, the source of its script, the picture and the manifest | No: the build reads it |
| `main/` | The door: the listing the build and the first start read, and the reading of an earlier version's swaps ([`main/README.md`](main/README.md)) | No |

**What it may import.** Core's generic machinery, and among its own folders only what points the same way: `integration/` takes neither `main/` nor `electron`. From core's payments it takes only the bounded fetch its client is made with, the fee bounds, the type
of an asset and the test of an amount (`../tests/boundary.test.ts` names exactly these). The build bundles `integration/` into the pages' scripts. **What it must never import.** Another package.
**What core must never import** of it: anything but `main/index.ts`, which only the list of the packets the build adds (`../preinstalled.ts`) imports.

**Not here.** The first-start install every packet shares, and the host a page runs in, are core's ([`../../main/preinstalled/`](../../main/preinstalled/), [`../../main/integration-host/`](../../main/integration-host/)). The browser asks the person, signs,
sends and stores for every leg ([`../../main/payments/`](../../main/payments/)); the facilitator and executor core still runs for THORChain are core's there.
