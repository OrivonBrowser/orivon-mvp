# `src/packages/web3/`: the web3:// package

**What it is.** The `web3://` protocol integration that comes with the browser (`builtin:web3`: a `protocol` integration for the scheme `web3`, ERC-6860 on Ethereum mainnet), and not core
([`../README.md`](../README.md) says what that means). It holds the pure client that reads an address, the page that puts Ethereum and ENS under that client and runs in the integration host, and what the
browser does to carry that page and start its host. The shelf lists its row in the `orivon.ethereum` package.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `client/` | The web3:// client: the address, the three resolve modes, the chunks, the ABI codec, every limit, and the files a FlatDirectory keeps in EthStorage ([`README.md`](client/README.md)) | No: pure functions over two interfaces it is handed |
| `integration/` | The page the integration runs: its declaration, `PROTOCOL_0_1` over `ETH_NET_0_1_READONLY` and `NAMES_0_2_READONLY`, and the EthStorage reader ([`README.md`](integration/README.md)) | No: plain TypeScript for a Chromium page |
| `main/` | How the browser carries and starts it: the bundle's assembly and embedding, the host spec, the grant it records at each start ([`README.md`](main/README.md)) | `host-spec.ts`, through the host service types |
| `main/index.ts` | The door: the declaration, `embeddedWeb3BundleHash`, `seedWeb3Grant` and `builtinWeb3Spec` | As `main/` |

**What it may import.** Core's generic machinery and, among its own folders, only what points the same way: `main/` takes `integration/`, `integration/` takes `client/`, and `client/` takes neither. The build
bundles `integration/` into the page's script and the worker's, so nothing in it or in `client/` may import `main/` or `electron`. **What it must never import.** Another package. **What core must never
import** of it: anything but `main/index.ts`.

**Not here.** The shipped-bundle assembly and storage that every shipped integration shares ([`../../main/shipped-bundle/`](../../main/shipped-bundle/)), the host a bundle runs in
([`../../main/integration-host/`](../../main/integration-host/)) and the row that describes it ([`../../main/integrations/builtins/protocols.ts`](../../main/integrations/builtins/protocols.ts)) are core's.
