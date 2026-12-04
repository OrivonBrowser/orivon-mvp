# `src/packages/ethfs/integration/`: the page of the eth:// integration that comes with the browser

**What lives here.** The source of the hidden page that answers `eth://` addresses (a file in EthFS's `FileStore`, Ethereum mainnet). It is a `protocol` integration that comes with the browser: the build bundles the page into one script and makes
the packet of it ([`../packet.ts`](../packet.ts)), with a manifest that declares the integration like any site would, and the browser adds that packet at the first start of a profile ([`../main/`](../main/)). It provides `PROTOCOL_0_1` for the scheme `eth`
and reads Ethereum only through `ETH_NET_0_1_READONLY`, each call over the code it was handed (`context.use`), as an installed protocol's page does. Reading and verifying a file is the library
[`../../../protocols/ethfs/`](../../../protocols/ethfs/); this folder puts the Ethereum reads under it.

| File | Job |
|---|---|
| `declaration.ts` | The integration's declaration (its `eth` scheme, the loading screen, the `ethfs` load row), the package's name and card, the origin of its site and the manifest the packet carries. Read by the build and by the browser |
| `row.ts` | The three functions of `PROTOCOL_0_1`: `canonical`, `mount` and `read`; the mounts the page holds under ids only it can read back; a failure that is the file's or the node's as a page that says so |
| `ethereum.ts` | The library's reader over `ETH_NET_0_1_READONLY`: the block a mount fixes, and whether every answer so far came with a proof |
| `lines.ts` | What the loading screen says: where the file is being read from and how much is checked |
| `icon.ts`, `pages.ts`, `protocol-host.ts` | The picture, the one document, and the script that hands `row.ts` to the browser |

**Tied to Electron?** No. Every file is plain TypeScript for a Chromium page and runs under plain vitest; `protocol-host.ts` is the only file that touches `window`. Durable: nothing here would change with the engine.

**What it depends on.** [`../../../contracts/`](../../../contracts/) for the types of the host surface and of the declaration, [`../../../protocols/ethfs/`](../../../protocols/ethfs/) for the library, and
[`../../../protocols/resolution/`](../../../protocols/resolution/) for the form of an `eth://` address, the record's address and the loading screen's tally. None is a native module.

**What it must never import.** `electron`, anything under `../main/` or core's `../../../main/`, `../../../trust/` or `../../../protocols/verifier-host/`, or a module that reaches a network.

**Owner stream.** `ens-ipfs`.

## Design notes

**Each call reads through its own `use`.** `row.ts` makes the reader of a call when the call arrives, so the reads a page load needs are filed under the call that asked and run on its deadline. What survives between calls is the mount (the
verified file, held under an id the page minted), never a way to read.

**A proof is asked for first, and insisted on only when it matters.** A file is read with the proof the Ethereum node can give. When the answers fail the address that names the file, and not every answer was proven, the page reads once more with a
proof required: a node that lied is passed over, and a call with no proving node refuses as `unavailable`. A failure under proof is the file's own and is said as one.

**An address is the whole file.** The pointer is the file's identity: the mount reports `ethfs:<the pointer's hex>`, and only the path `/` is served.
