# `src/packages/ens/`: the `.eth` names package

**What it is.** ENS, the names of `.eth`, as two integrations of the package `orivon.ens`, served at `https://ens.orivon.eth` and added at the first start through the normal install, as a person adds any package from a site, each a row of its own the person may turn off or remove. The resolver is a `name-resolution` integration (`<origin>#ens`): it is off in private windows until the person allows it, the person may move it in their Name resolution order, and it answers `NAMES_0_1`, `NAMES_0_2`, `NAMES_PAY_0_1` and `NAMES_OWNER_0_1` and holds the gateways `eth.limo` and `eth.link` for `.eth`. It only reads. The record page (`<origin>#ens-records`) is a `dashboard` integration that changes where a name points: it answers no code and acts as a site does. The build lists the record page as one it may do without, so a refusal of it never keeps the resolver out. Core ships no `.eth` row.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The resolver: the declaration, the hidden page and its host, the reads of ENS's contracts through the person's Ethereum nodes, the proof tally ([`README.md`](integration/README.md)) | No |
| `records/` | The record page: its declaration, its page, and the judging, signing and sending of one change of a record ([`README.md`](records/README.md)) | No |
| `manifest.ts`, `packet.ts` | The package as the build reads it: the manifest that declares both integrations; the pages, the two scripts bundled from `integration/host.ts` and `records/page.ts` | No |
| `main/index.ts` | The door: `ENS_PACKET`, the listing the build's list of packets carries | No |

**What it may import.** Core's generic machinery (`src/protocols/resolution/`, `src/contracts/`) and, among its own folders, only what points the same way: `main/` takes `integration/` and `records/`, `records/` takes `integration/`, and `integration/` takes neither `records/`, `main/` nor `electron`. **What it must never import.** Another package. **What core must never import** of it: anything but `main/index.ts`, and only the build's list of packets does.

**What it asks of the browser.** The resolver asks `ETH_NET_0_1_READONLY` with proof asked for, for every read, and nothing else: an answer says it is proven only when every read it was made of came back proven, at the block those reads share. A name that needs an offchain (CCIP-Read) lookup is followed at the node, one call per record; a chain rooted at an AI agent or a protocol integration follows none, which the router enforces on the `ccipRead` option. The record page asks `ETH_NET_0_1_READONLY` to judge a change, and, to make one, `ETH_0_1` (`getAddresses` and `signTransaction`) and `ETH_NET_0_1` (`sendRawTransaction`), each asked of the person as a site's use is. The resolver never holds `ETH_0_1` or `ETH_NET_0_1`: it answers sites, which could be handed the person's address inside an answer.

**Not here.** The install, the grant and the name chain that ask the row, which are core's and treat it as any installed name resolver, and the signing sheet, which words the resolver's `setContenthash` as any declared name call, whoever asks.
