# ADR-0299: A name on a chain Orivon does not prove needs two servers that agree, and is never shown as proven

- **Status:** accepted
- **Date:** 2026-12-30
- **Type:** architecture / security
- **Decided by:** owner, that every name of Unstoppable Domains opens in Orivon. AI recommendation, for how.

## Decision

- **One bundled resolver serves the 146 endings Unstoppable Domains holds and no DNS serves** (`src/packages/unstoppable/`), added at the first
  start as every packet is. The list is cut from Unstoppable Domains' public one by `scripts/data/unstoppable-endings/`.
- **A name is read on its home chain**, the one Unstoppable Domains registers its ending on: Polygon, Base, Sonic or Solana. A name Polygon does
  not hold is read on Ethereum next, through the person's nodes, where the older names are: that is Unstoppable Domains' own order.
- **Two servers of different companies must say the same thing.** The first two are asked together, and the next when one fails, is slow or
  differs. One server alone is no answer, also when it says nobody holds the name.
- **No answer is proven**, a name found on Ethereum included, since only the home chain's servers say it did not move.
- **Endings DNS serves stay with DNS**, whatever the list says of them: `.com`, `.ai`, `.travel` and the like open as they always did.
- **On `.og` this resolver comes after the Linagee registry and og.limo**, so a name both systems sold opens the site it opens today.
  That is the order the first start gives; the person may change it, and a package removed and added again lands last.
- **A resolver may declare 256 endings**, where 32 was the limit, and Name resolution lists the endings of a resolver that serves many together.

## Context

An estimated 720,000 of these names have a website, some 650,000 of them on Polygon and nearly all on IPFS. The browser proves Ethereum and Gnosis Chain with
light clients and runs none for the four chains these names live on. A resolver reads through a node of the browser or, as og.limo's does
([ADR-0291](ADR-0291-a-og-name-opens-through-every-contract-that-can-hold-it.md)), through servers its declaration names.

## Alternatives considered

- **Unstoppable Domains' own service.** One company would decide what every name opens and hear of each one, and it needs a key.
- **One server for each chain.** Simpler, and that server alone would choose the site.
- **A light client for each chain.** The right end, and not at hand: Polygon's checkpoints on Ethereum commit to its receipts and not to its
  state, Base's roots reach Ethereum days late, and no light client of Solana is ready to run in a page.
- **Network codes for Polygon, Base, Sonic and Solana, as `ETH_NET_0_1` is.** The person could then order their own nodes. It adds four standards to
  the product for one reader; a second reader would be the reason to add them, and this resolver would move to them.
- **The 202 ordinary endings as well.** Their rows would stand below Orivon's and never be asked, since DNS answers those names.

## Reasoning

Two independent servers turn a lie into a conspiracy at the price of one small request, and the page information says plainly that the name is not proven.
The content itself is still checked against the address the record names.

## Consequences

- Two servers see the hash of each name opened and the person's address. The names are not asked from a tunnel's tab, as no resolver with a connection
  of its own is.
- Solana has two public servers that need no key and answer a web page, so both must be up and agree for a name there to open.
- A new ending, or one that moves to another chain, waits for the list to be cut again. The cut stops at a chain the resolver cannot read.
- No `.888` name opens: a URL whose host ends in a number is an IP address, in every browser. Its names need an address of another shape.

## Reversibility

- **Cost to reverse:** cheap. The package is one line of `src/packages/preinstalled.ts`, and the person can turn it off or remove it.
- **What would make us revisit:** a light client of one of these chains that runs in a page; a second integration that reads one of them; the servers
  asking for a key.
