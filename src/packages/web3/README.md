# `src/packages/web3/`: the web3:// package

**What it is.** The `web3://` protocol integration that comes with the browser (the package `orivon.web3`: a `protocol` integration for the scheme `web3`, ERC-6860 on Ethereum mainnet), and not core
([`../README.md`](../README.md) says what that means). It holds the pure client that reads an address, the page that puts Ethereum and ENS under that client and runs in the integration host, and the packet
the build makes of that page. The browser adds the packet at the first start of a profile through the install every added integration takes, as the row `https://web3.orivon.eth#web3`, and the shelf shows it as a card
of its own; the Ethereum light client it reads through is the package `orivon.helios`.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `client/` | The web3:// client: the address, the three resolve modes, the chunks, the ABI codec, every limit, and the files a FlatDirectory keeps in EthStorage ([`README.md`](client/README.md)) | No: pure functions over two interfaces it is handed |
| `integration/` | The page the integration runs: its declaration, `PROTOCOL_0_1` over `ETH_NET_0_1_READONLY` and `NAMES_0_2_READONLY`, and the EthStorage reader ([`README.md`](integration/README.md)) | No: plain TypeScript for a Chromium page |
| `packet.ts` | The package as the files of its site: the page, its two scripts by source, the picture and the manifest, as `PacketContent` | No: the build reads it without Electron |
| `main/` | The door, `WEB3_PACKET`, the listing that `../preinstalled.ts` adds to the build's list ([`README.md`](main/README.md)) | No |

**What it may import.** Core's generic machinery and, among its own folders, only what points the same way: `packet.ts` and `main/` take `integration/`, `integration/` takes `client/`, and `client/` takes neither. The build
bundles `integration/` into the page's script and the worker's, so nothing in it or in `client/` may import `main/` or `electron`. **What it must never import.** Another package. **What core must never
import** of it: anything but `main/index.ts`.

**Not here.** The packet store and the first-start install that every pre-installed package shares ([`../../main/shipped-bundle/`](../../main/shipped-bundle/), [`../../main/preinstalled/`](../../main/preinstalled/)) and the host an installed
integration runs in ([`../../main/integration-host/`](../../main/integration-host/)) are core's: core holds no row, no principal and no host of this package.
