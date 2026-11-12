# `test/apps/integrations/eth-node-page/`: a network node that is a page

**What lives here.** `files/` is the bundle of a site whose page, `node.js`, provides `ETH_NET_0_1_READONLY` from a static map of one
chain (chain id, head, two balances, one nonce) and refuses a range of logs wider than it scans, as the standard's tests ask of a node. A few addresses that are no account make it behave for a spec: hold a call open until
the browser withdraws it, ask for the score of a site inside the call it is answering (once as the call, once on its own behalf, and once
for a site that never answers), say what it was handed (`nodeState().handed` lists the keys of each context), and refuse with `invalid`. A balance is a hexadecimal quantity, so a word a spec reads from one (what came of a nested request) is sent as the quantity its letters make, and `toldBy` in `test/integrations/channel-support.ts` reads it back. `window.leaveOut(names)` keeps the named functions out of what the page provides from its next start on, as a node built before the standard gained them does. `window.nodeState()` tells what happened to the page:
the calls it was handed (the calldata and whether it was told to follow lookups), the blocks it was asked for and the lookups it fetched.

`table.js` is the table of calls the page answers with `call`, empty unless a spec fills it (`site.mjs` takes it as `table`): the
calldata of a call, and what the node answers to it. A call can revert with an offchain lookup. Told to follow nothing, the node answers the
revert; told to follow, it fetches each address the lookup names, as a node fetches the lookups inside ENSIP-21's batch, and answers the
result. A batch that names more than four addresses is refused with `limit`, which is the standard's limit of lookups in one call. The
fixture gateway is the list of addresses in the table, so no lookup leaves the page: a spec reads the lookups the node fetched in
`nodeState().gateway`. `getBlock` answers the table's head. A table that carries `codes` (lower-case address to hex) also answers `getCode` from it, an address it does not list having no code, and `nodeState().codes` tells which address was asked at which block.

`site.mjs` returns the files as a map, and as the files of a site that offers the page as a network node using `WEB3_SCORE_0_1`.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
