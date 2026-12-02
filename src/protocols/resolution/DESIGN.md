# `src/protocols/resolution/`: why it is as it is

The README is the map; this holds the reasons for decisions the README does not carry.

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
