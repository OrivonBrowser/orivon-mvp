# `src/packages/ethfs/`: the eth:// package

**What it is.** The EthFS package that comes with the browser (the package `orivon.ethfs`: a `protocol` integration for the scheme `eth`, and the network node of `ETHFS_0_1`, over files kept in EthFS's `FileStore` contract on Ethereum mainnet), and not core
([`../README.md`](../README.md) says what that means). It holds the two pages that read and store a file through the Ethereum reads the browser hands an integration and the wallet's plan group, and the packet the build makes of them. The browser adds the packet at the first start of a profile
through the install every added integration takes, as the rows `https://ethfs.orivon.eth#eth` (the protocol) and `https://ethfs.orivon.eth#ethfs` (the node), and the shelf shows it as a card of its own. The "Load sites from" row for an EthFS record (`ethfs`) is the one that declaration brings, placed
as any declared row is. The node answers `ETHFS_0_1`: it reads over `ETH_NET_0_1_READONLY` and stores by handing the wallet a plan through `ETH_0_1_PLAN`, which the person confirms once; it opens no connection and holds no key. The reading and the planning are the library [`../../protocols/ethfs/`](../../protocols/ethfs/), which stays core's: the library is shared by what is not a package.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The two pages the package runs: its declarations, `PROTOCOL_0_1` over `ETH_NET_0_1_READONLY`, the node's `ETHFS_0_1` over that code and the wallet's plan group, and the lines the loading screen says ([`README.md`](integration/README.md)) | No: plain TypeScript for a Chromium page |
| `packet.ts` | The package as the files of its site: the two pages, their scripts by source, the picture and the manifest, as `PacketContent` | No: the build reads it without Electron |
| `main/` | The door, `ETHFS_PACKET`, the listing that `../preinstalled.ts` adds to the build's list ([`README.md`](main/README.md)) | No |

**What it may import.** Core's generic machinery, the library [`../../protocols/ethfs/`](../../protocols/ethfs/) and, among its own folders, only what points the same way: `packet.ts` and `main/` take `integration/`. The build bundles
`integration/` into the page's script, so nothing in it may import `main/` or `electron`. **What it must never import.** Another package. **What core must never import** of it: anything but `main/index.ts`.

**Not here.** The packet store and the first-start install that every pre-installed package shares ([`../../main/shipped-bundle/`](../../main/shipped-bundle/), [`../../main/preinstalled/`](../../main/preinstalled/)) and the host an installed
integration runs in ([`../../main/integration-host/`](../../main/integration-host/)) are core's: core holds no row, principal or host of this package. The Ethereum node a person selects is not here, and neither is the wallet's plan group, which signs and sends what the node hands it ([`../../main/wallet/`](../../main/wallet/)).
