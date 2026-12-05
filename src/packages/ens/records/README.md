# `src/packages/ens/records/`: the `.eth` record page

**What lives here.** The one integration of the ENS package that changes a record: a `dashboard` integration, a page that acts as a site does. The person types a name and an address, and the page signs and sends one change at a time. It answers no code, so no site is ever answered with what it holds, and it is a row of its own: the person can remove it and keep the resolver in `../integration/`.

| File | What it is |
|---|---|
| `declaration.ts` | The `dashboard` declaration: its page and what it uses (`ETH_NET_0_1_READONLY` to read; `ETH_0_1`, the groups `addresses` and `sign`, and `ETH_NET_0_1`, the group `broadcast`, each optional) |
| `pages.ts`, `page.ts` | The form and its script, which reads the form and shows the words a change ends in |
| `groups.ts` | The groups of `ETH_0_1` and `ETH_NET_0_1` the page asks for, and the table the packet's first start grants it by (`PacketRowStart.takes`): the page holds those groups and no other of the two codes |
| `change.ts` | What Change does: the address checked as a contenthash, the nodes of a site taken as not proven, the change made by `set-record.ts`, what happened said in words |
| `set-record.ts`, `manager.ts`, `manager-words.ts`, `use-chain-read.ts` | Judging whether the person's account may change the name (the resolver's own `isAuthorised`), the transaction, its signing and sending, and the wait to see it |

**Why a page of its own.** The resolver answers every site's `.eth` lookups, so it may not use the person's address or signing: it could put them into an answer, to a site the person never connected. A page that answers no one may use them as a site does, each use asked of the person and each signing confirmed on a sheet that names the page. The wallet's sheet reads the change as the resolver's declared call (`../integration/declaration.ts` `contracts`), whoever asks; the page's word on the name's other records is a site's, which the browser ignores, so the sheet draws its own cautious words.

**Not tied to Electron.** Durable. **What it may import.** Core's generic machinery (`src/protocols/`, `src/contracts/`) and the resolver's reads in `../integration/`; never `electron`, `node:*`, `src/main/` or another package. **What `../integration/` must never import.** Anything here: a unit reads its sources and fails on a name of `ETH_0_1` or `ETH_NET_0_1`.
