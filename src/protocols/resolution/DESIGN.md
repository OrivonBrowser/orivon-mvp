# Design notes: name resolvers and data gatherers

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**A slot goes to the front before what is behind** ([`slots.ts`](slots.ts)). A first visit downloads an app beside its
page from the same sources, so the download's reads wait behind the page's (`SlotClaim`): a freed slot goes to a
waiting page read first, and one in four goes behind while both wait, so a page that keeps reading never holds the
download back for the whole visit. A block both sides want is fetched once and takes the front's turn
(`../gateways/cache.ts`'s `SharedFetch`). A gatherer's `open` takes `behind` from the verifier's server (its sixth argument), which honours
the download's mark only on a read of the shell's own; a read that says nothing is in front, a mount and a name lookup
included. A read from behind also waits the longest the route allows before it asks a second gateway
(`../gateways/fetch-passes.ts`), and one cancelled soon after leaving a queue is not held against its gateway: waiting a
turn says nothing about how slow a gateway is. One in four is *provisional*: measurements of real apps
would settle it.

**A record read from Ethereum names the node that answered.** `Provenance.answeredBy` is the node's id, its name as the
person sees it, and whether it proves its answers. [`pointer-chain.ts`](pointer-chain.ts)'s `provenVia` counts a chain
read as proven only when it does, so a name read from a node that cannot prove it is not proven and the Delivery level
stays 1. The record is plain data and crosses the `MessagePort`; the receiving side validates every field.

**The words and reads that more than one resolver shares live here, so a resolver outside `ens/` reads them from this folder. A text value and a contenthash are read by the record types' codec (`../../standards/record-reading.ts`), strictly or dropped, for every resolver alike.** [`record-keys.ts`](record-keys.ts) (the text keys a record is read from, each its record type's own in `src/standards/record-types/`, and each key's record type), [`coin-types.ts`](coin-types.ts) (the checks of an account a name is paid to), [`offchain-words.ts`](offchain-words.ts) and [`pay-to-words.ts`](pay-to-words.ts) (the words a name service refuses an offchain name or an address in), [`eth-net-selection.ts`](eth-net-selection.ts) (the Ethereum nodes the person ordered, as a provider reads them) and [`eth-call.ts`](eth-call.ts) (what a read of one name asks of a node: its options, the pin to one block, a CCIP-Read request, the causes of an error).

`confusables.ts` is here because `records.ts` reads the name of an installed resolver, node or row through it, so a name spelled with look-alike letters of another script or width is qualified as a built-in's name is; `../../trust/` (a provider's mark label) and `../../main/integrations/icon-vetting.ts` (an integration's name beside its icon) read the same table from here.
