// The calls this page answers besides its account map; a spec's site replaces this file with the table it needs (eth-site.mjs).
//   head      the number of the newest block the node reports
//   gateways  the addresses of the gateway the node can fetch a lookup from; a lookup to any other is a gateway that is down
//   calls     the calldata of a `call` (0x hex) -> what the node answers: { data } or { revert } in hex, or
//             { lookup: { revert, urls, final } }: the revert it answers when told to follow nothing, the addresses it fetches when told
//             to follow (the lookups inside a batch), and the data it answers after them
//   codes     optional: the code of a contract (lower-case address -> 0x hex) that `getCode` answers; an address not listed has none
window.callTable = { head: 19_000_000, gateways: [], calls: {} }
