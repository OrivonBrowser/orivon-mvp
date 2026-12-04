# `src/packages/og/`: the `.og` names package

**What it is.** Linagee's `.og` names as one `name-resolution` integration of the package `orivon.og`, served at `https://og.orivon.eth` and added at the first start through the normal install, as a person adds any package from a site: its row is `<origin>#og`, it is off in private windows until the person allows it there, and the person may remove it. It answers `NAMES_0_1` for `.og` and reads Ethereum only through the Ethereum read code (`ETH_NET_0_1_READONLY`) of the nodes the person ordered, so the answer is proven where a node proves it ([`integration/README.md`](integration/README.md) says what each read is held to).

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The declaration, the hidden page and its host, the reads of the Linagee contracts, the freshness rule and the census ([`README.md`](integration/README.md), [`DESIGN.md`](integration/DESIGN.md)) | No |
| `packet.ts` | The package as the build reads it: the pages, the one script bundled from `integration/host.ts`, the manifest | No |
| `main/index.ts` | The door: `OG_PACKET`, the listing the build's list of packets carries | No |

**What it may import.** Core's generic machinery and, among its own folders, only what points the same way: `main/` takes `integration/`, and `integration/` takes neither `main/` nor `electron`. **What it must never import.** Another package. **What core must never import** of it: anything but `main/index.ts`, which only `src/packages/preinstalled.ts`, the build's list of packets, imports.

**Not here.** The install, the grant and the name chain that ask the row, which are core's and treat it as any installed name resolver. The census is cut by [`scripts/data/og-census/`](../../../scripts/data/og-census/README.md).
