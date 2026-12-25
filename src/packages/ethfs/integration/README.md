# `src/packages/ethfs/integration/`: the pages of the EthFS package that comes with the browser

**What lives here.** The source of the two integrations of the package (the protocol, run as a Worker, and the node, a hidden page): the one that answers `eth://` addresses (a file in EthFS's `FileStore`, Ethereum mainnet) and the one that answers `ETHFS_0_1`, the files a site reads from and stores on Ethereum. The package declares a `protocol` integration and a `network-node` integration that come with the browser: the build bundles each into one script and makes
the packet of them ([`../packet.ts`](../packet.ts)), with a manifest that declares both like any site would, and the browser adds that packet at the first start of a profile ([`../main/`](../main/)). The protocol page provides `PROTOCOL_0_1` for the scheme `eth`
and reads Ethereum only through `ETH_NET_0_1_READONLY`, each call over the code it was handed (`context.use`), as an installed protocol's page does. The node page provides `ETHFS_0_1` over the same read-only code, and stores by handing the wallet a plan of transactions through `ETH_0_1_PLAN` (`sendPlan`, `planStatus`, `planCancel`): the person confirms the whole plan once, and the wallet signs and sends it. Reading and verifying a file, and planning a store, is the library
[`library/`](library/); this folder puts the Ethereum reads under it.

| File | Job |
|---|---|
| `declaration.ts` | The two declarations (the protocol's `eth` scheme, loading screen and `ethfs` load row, and the node's codes and the two codes it uses), the package's name and card, the origin of its site and the manifest the packet carries. Read by the build and by the browser |
| `row.ts` | The three functions of `PROTOCOL_0_1`: `canonical`, `mount` and `read`; the mounts the page holds under ids only it can read back; a failure that is the file's or the node's as a page that says so |
| `ethereum.ts` | The library's reader over `ETH_NET_0_1_READONLY`: the block a mount fixes, and whether every answer so far came with a proof |
| `lines.ts` | What the loading screen says: where the file is being read from and how much is checked |
| `node-row.ts` | The seven functions of `ETHFS_0_1`: the three reads, `uploadFile` and `uploadFolder` (plan the store, hand the plan to the wallet, answer once the person confirmed it), `uploadStatus` and `uploadCancel` (answered from the wallet's record of the caller's own plan); every refusal turned into the error the browser reads, the long sentence kept for the log |
| `uploads.ts` | What the node keeps of an upload in the page's own storage: the files it stores and the kind of each step, so a status asked after the page slept still names them; dropped with the wallet's record |
| `icon.ts`, `pages.ts`, `protocol-host.ts`, `node-host.ts` | The picture, the document of the node, and the two scripts that hand `row.ts` and `node-row.ts` to the browser |

**Tied to Electron?** No. Every file is plain TypeScript for a Chromium page and runs under plain vitest; `protocol-host.ts` and `node-host.ts` are the only files that touch `self` or `window`. Durable: nothing here would change with the engine.

**What it depends on.** [`../../../contracts/`](../../../contracts/) for the types of the host surface and of the declarations, [`library/`](library/) for the library, and
[`../../../protocols/resolution/`](../../../protocols/resolution/) for the form of an `eth://` address, the record's address and the loading screen's tally. None is a native module.

**What it must never import.** `electron`, anything under `../main/` or core's `../../../main/`, `../../../trust/` or `../../../protocols/verifier-host/`, or a module that reaches a network.

**Owner stream.** `ens-ipfs`.

## Design notes

**Each call reads through its own `use`.** `row.ts` makes the reader of a call when the call arrives, so the reads a page load needs are filed under the call that asked and run on its deadline. What survives between calls is the mount (the
verified file, held under an id the page minted), never a way to read.

**A proof is asked for first, and insisted on only when it matters.** A file is read with the proof the Ethereum node can give. When the answers fail the address that names the file, and not every answer was proven, the page reads once more with a
proof required: a node that lied is passed over, and a call with no proving node refuses as `unavailable`. A failure under proof is the file's own and is said as one.

**An address is the whole file.** The pointer is the file's identity: the mount reports `ethfs:<the pointer's hex>`, and only the path `/` is served. A File that takes part of a contract's code is the exception: a proof says what that code is at one block, and no address commits to it (a delegated account's code can be rewritten), so its mount reports no identity, only a `version` (a digest of the bytes). The page loads unchecked, known by its address, and no score is filed under it.

**The node holds no key and opens no connection.** It declares no socket kind and no capability: every read is a call of `ETH_NET_0_1_READONLY`, made as the call it answers was handed it, so the person's order of Ethereum nodes, a site's tunnel and the verified read path apply with no line of its own. A store is a plan of destinations, data and gas that the wallet reads, shows the person once beside the site and the integration, signs and sends one transaction after the one before is in a block. The wallet refuses a plan that is not storage alone, so the plan group is the fence, whoever asks; the node refuses to store for a site when an integration made the call inside another's, since the plan would pay for no site.

**An upload is the wallet's, the files are the node's.** The wallet keeps the state of each step and answers it to the caller that started the plan and the site it works for, and to no other. The node keeps only the files each upload stores and the kind of each step, in the page's own storage, and reads that record only once the wallet has answered, so it is never a way to learn another space's upload.
