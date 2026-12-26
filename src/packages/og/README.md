# `src/packages/og/`: the `.og` names package

**What it is.** Linagee's `.og` names as two `name-resolution` integrations of the package `orivon.og`, served at `https://og.orivon.eth` and added at the first start through the normal install, as a person adds any package from a site: its rows are `<origin>#og` and, below it, `<origin>#og-limo`; each is off in private windows until the person allows it there, and the person may remove it. The first answers `NAMES_0_1` for `.og` and reads Ethereum only through the Ethereum read code (`ETH_NET_0_1_READONLY`) of the nodes the person ordered, so the answer is proven where a node proves it ([`integration/README.md`](integration/README.md) says what each read is held to). The second is asked about a name only when the first found nothing for it, and gives og.limo's own address for it, never proven ([`limo/README.md`](limo/README.md)). A profile that held the first alone is given the second once, and the first keeps working whatever becomes of it.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The declaration, the script run as a Worker, the reads of the Linagee contracts, the freshness rule and the census ([`README.md`](integration/README.md), [`DESIGN.md`](integration/DESIGN.md)) | No |
| `limo/` | The second resolver: og.limo's address for a name a wrapper holds ([`README.md`](limo/README.md)) | No |
| `packet.ts` | The package as the build reads it: the icon, the second resolver's page, the scripts bundled from `integration/host.ts` and `limo/host.ts`, the manifest | No |
| `main/index.ts` | The door: `OG_PACKET`, the listing the build's list of packets carries | No |

**What it may import.** Core's generic machinery and, among its own folders, only what points the same way: `main/` takes `integration/` and `limo/`, `limo/` takes `integration/`, and `integration/` takes neither `main/` nor `electron`. **What it must never import.** Another package. **What core must never import** of it: anything but `main/index.ts`, which only `src/packages/preinstalled.ts`, the build's list of packets, imports.

**Not here.** The install, the grant and the name chain that ask the row, which are core's and treat it as any installed name resolver. The census is cut by [`scripts/data/og-census/`](../../../scripts/data/og-census/README.md).
