# `src/protocols/resolution/`: name resolvers and data gatherers

**What lives here.** The two provider shapes a name resolver and a data gatherer have,
as internal TypeScript (the older published docs describe them; verify anything taken from there
with the owner): a `NameResolver` returns a name's records for the namespaces it
declares, and a `DataGatherer` loads a site from those records and reports DDOC. Plus
[`pointer-chain.ts`](pointer-chain.ts), the one rule both an open page and an installed app use to
judge a chain of pointers, and four helpers the providers, the verifier host and its supervisor
share ([`dns-name.ts`](dns-name.ts), [`path-segments.ts`](path-segments.ts), [`slots.ts`](slots.ts), and
[`timing.ts`](timing.ts)'s timeouts and waits, which leave no timer or listener behind). Ordinary ICANN names never pass through
here; Chromium resolves them. Opening these interfaces to third-party Apps would be a
`src/contracts/` change, and is not part of this build.

**Not tied to Electron.** Durable.

**What it depends on.** Nothing outside this directory.

**What it must never import.** `electron`, `node:*`, any package, every other `src/`
directory, and the rest of `src/protocols/`. Every protocol, the registry, the verifier host and
the shell import it, so an edge out of it would reach all of them.

**Owner stream.** `ens-ipfs`.

## Design notes

**A CID or key in [`records.ts`](records.ts) is an unchecked string.** Records cross a
`MessagePort`, and this directory stays free of any IPFS library, so the gatherer parses each one
and refuses what does not parse; never treat one as a valid CID before that.

**A slot goes to the front before what is behind** ([`slots.ts`](slots.ts)). A first visit downloads an app beside its
page from the same sources, so the download's reads wait behind the page's (`SlotClaim`): a freed slot goes to a
waiting page read first, and one in four goes behind while both wait, so a page that keeps reading never holds the
download back for the whole visit. A block both sides want is fetched once and takes the front's turn
(`../gateways/cache.ts`'s `SharedFetch`). A gatherer's `open` takes `behind` from the verifier's server, which honours
the download's mark only on a read of the shell's own; a read that says nothing is in front, a mount and a name lookup
included. A read from behind also waits the longest the route allows before it asks a second gateway
(`../gateways/fetch-passes.ts`), and one cancelled soon after leaving a queue is not held against its gateway: waiting a
turn says nothing about how slow a gateway is. One in four is *provisional*: measurements of real apps
would settle it.
