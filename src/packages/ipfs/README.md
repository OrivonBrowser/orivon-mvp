# `src/packages/ipfs/`: the IPFS package

**What it is.** A built-in package, `orivon.ipfs`, and not core ([`../README.md`](../README.md) says what that means). It holds what the browser does for the person's pinning service, and the page
`orivon://integrations/GUI/orivon.ipfs` that sets one up.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `main/index.ts` | The door: `installIpfsPackage` starts the service when the standards install and keeps the node's rows in step with the person's node row (`main/node-follows-row.ts`: they are Off, an Ask row as well as an On one, while that row is Off, is not read (the package's `ipfs` row is off or idle beside another integration's) or is not in the registry, so the node's page never starts against the person's choice, and only a row it switched Off itself is put back, to the state it was in, from a record in the profile folder; a private window follows the row too, with a record held for the run), and `ipfsPackageDomains` gives the internal domain the page asks | Yes, through the service it starts |
| `listing.ts` | The packet's `PacketListing`, apart from the door so the build's list of packets reads it in plain Node | No |
| `node-settings-file.ts` | The name of the file the node's settings are kept in, which the listing names as a preference a private session starts with a copy of | No |
| `main/pinning/` | The service, its connection, its setup and its domain ([`README.md`](main/pinning/README.md)) | Only `install-pinning.ts` |
| `main/node-settings/` | The node's own settings (the lookup service it may ask, the relay a published site is reached through, whether published sites stay announced): kept in a file of the profile's `package-preferences/` folder (which a private session starts with a copy of: what it changes goes into its own copy, in its own directory, for a private session started from it, and never into the profile's file), shown on the package's page, and given to core's readers through `../../main/announce/node-settings-hook.ts`. What an earlier version kept for them in the browser's settings moves once, at the first start, and the browser forgets its copy only once the file holds it. Opening a port on the router is not here: it stays the person's choice in the browser | Only `install-node-settings.ts` |
| `main/pinning-slot.ts` | The slot the page's domain reads the connection through | Yes, through the context type |
| `node/` | The IPFS node's own page: it holds the node's API port, runs the node's component at the first connection, and keeps the node's files in its own storage ([`README.md`](node/README.md)). The browser runs it as any installed node: its declaration lists the loopback port, and core reads that port from the registry's row (`src/main/verifier/page-node.ts`) and starts or stops nothing | No: a hidden page, a Worker and Web platform calls |
| `reader/` | The addresses of `ipfs://` and `ipns://`, parsed (`address-resolver.ts`): the address names the content, so reading one looks nothing up | No |
| `integration/` | The package's protocol integration: the declaration of `ipfs` (rows `node` and `gateways`, `readsEndpoints`, the loopback and gateway patterns it may reach), `PROTOCOL_0_1` answered by `row.ts` over the verifying gatherer in `../../protocols/ipfs/`, and the page that registers it (`host.ts`). A DNS name's DNSLink is read by the browser and never by this folder | No: a hidden page over `fetch` |
| `main/move/` | The earlier version's node folder and key, lent to the node's page once when it starts, and removed only after the page holds them ([`previous-node.ts`](main/move/previous-node.ts)) | Only `install-move.ts` |
| `packet.ts` | The package as a packet (`IPFS_PACKET`, address `ipfs.orivon.eth`, listed in `src/packages/preinstalled.ts` before `web3`): the page, its scripts and the node's files, for the build to turn into a site | No: it runs in the build |
| `renderer/index.ts` | The door: the page's module, the node's settings and the pinning service sections and the parts that load them | No: DOM code over the bridge |

**What it may import.** Core's generic machinery: the credential vault, the hosted road, the internal domain type, the shared page kit and Settings' row kit. It takes what core asks of it from
[`../../main/announce/pin-port.ts`](../../main/announce/pin-port.ts) and [`../../main/announce/node-settings-hook.ts`](../../main/announce/node-settings-hook.ts) and fills `../../main/announce/release-hook.ts`, `../../main/announce/node-settings-hook.ts` and `../../main/registry-pinning.ts`.

**What it must never import.** Another package, and `../../main/announce/` beyond those four files. **What core must never import** of it: anything but `main/index.ts` and `renderer/index.ts`.
