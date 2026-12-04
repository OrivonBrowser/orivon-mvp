# `src/packages/ens/`: the `.eth` names package

**What it is.** ENS, the names of `.eth`, as one `name-resolution` integration of the package `orivon.ens`, served at `https://ens.orivon.eth` and added at the first start through the normal install, as a person adds any package from a site: its row is `<origin>#ens`, it is off in private windows until the person allows it, and the person may turn it off, move it in their Name resolution order or remove it. It answers `NAMES_0_1`, `NAMES_0_2`, `NAMES_PAY_0_1` and `NAMES_OWNER_0_1`, and holds the gateways `eth.limo` and `eth.link` for `.eth`. Core ships no `.eth` row.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The declaration, the hidden page and its host, the reads of ENS's contracts through the person's Ethereum nodes, the proof tally ([`README.md`](integration/README.md)) | No |
| `packet.ts` | The package as the build reads it: the pages, the one script bundled from `integration/host.ts`, the manifest | No |
| `main/index.ts` | The door: `ENS_PACKET`, the listing the build's list of packets carries | No |

**What it may import.** Core's generic machinery (`src/protocols/resolution/`, `src/contracts/`) and, among its own folders, only what points the same way: `main/` takes `integration/`, and `integration/` takes neither `main/` nor `electron`. **What it must never import.** Another package. **What core must never import** of it: anything but `main/index.ts`, and only the build's list of packets does.

**What it asks of the browser.** `ETH_NET_0_1_READONLY` with proof asked for, for every read; to change a record, `ETH_0_1` (`getAddresses` and `signTransaction`, with the word on the name's other records as `otherRecords`) and `ETH_NET_0_1` (`sendRawTransaction`), and nothing else it needs: an answer says it is proven only when every read it was made of came back proven, at the block those reads share. A name that needs an offchain (CCIP-Read) lookup is followed at the node, one call per record; a chain rooted at an AI agent or a protocol integration follows none, which the router enforces on the `ccipRead` option.

**Not here.** The install, the grant and the name chain that ask the row, which are core's and treat it as any installed name resolver, and the signing sheet, which words the resolver's `setContenthash` as any declared name call.
