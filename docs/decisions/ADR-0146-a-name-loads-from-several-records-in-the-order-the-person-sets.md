# ADR-0146: A name loads from several records, in the order the person sets

- **Status:** accepted
- **Date:** 2026-10-23
- **Type:** product / architecture
- **Decided by:** owner

## Decision

A name may carry more than one record, and the person sets the order in which Orivon tries the sources that can load them.

- **Records.** A record has a type (`contenthash`, `ipfs`, `bzz`, `arw`, `magnet`, `https`, `http`, `ddoc`, `link`), an optional key, a pointer and a provenance. The `contenthash` is the Site Owner Default: the one record the owner set to say where the site is. ENS names carry the other records as text records under one constant set of namespaced keys: `content.ipfs`, `content.bzz`, `content.arw`, `content.magnet`, `content.https`, `content.http`, `content.ddoc`. The ENSIP-5 `url` record never loads; the not-found page shows it as a link.
- **ICANN-backed `ipns://` names.** Every `dnslink=` value is a record. The first `/ipfs/` or `/ipns/` value in DNSLink's sort stands as the Site Owner Default, which is the pick made for one value today; the rest are `ipfs`, `arw` or `magnet` records.
- **Native DDOC.** A `DDOC=<version>/<hash>` TXT record on the domain itself is read into the name's one `ddoc` record, the highest version. It is the same anchor `content.ddoc` gives an ENS name. Its hash is ADR-0029's bundle hash, and the per-page `.hashes` files are not read. DNSLink names no server, so under `ipns://` the record anchors no check; an ordinary `https://` page of the domain is unchanged.
- **One read at one block.** ENS text records are read with the contenthash in one Universal Resolver multicall at the proven block, falling back to one call per key on the same block; a missing key never fails the name. The offchain budget per name is 2 x (1 + keys) = 18, which amends ADR-0030's eight (T31: the worst-case fan-out a page can trigger per name more than doubles).
- **Rows.** A row is a (record type, source) pair with a mode: On, Ask or Off. The built-in rows are the owner record, the IPFS node, the Swarm node, the IPFS gateways, `https` and `http`.
- **The walk.**
  - The owner record goes through the On rows of its type.
  - An Ask row stops the walk and asks the person.
  - A source fault, and "could not get it", move the walk on.
  - A (row, record) pair is never tried twice.
  - An address record walks whatever the owner mode is.
  - A `ddoc` record is never tried: it is a check, not a source.
  - An update check keeps the first record of its type.
- **Deadlines.** Each row gets a share of the load's deadline, so a slow source cannot use all of it before the next is tried.
- **Caching.** The Sites cache is kept per order and per per-site choice: changing either never serves bytes another order loaded.
- **Per-site choice.** A site has its own Load from, which overrides the order for that site alone. The shell keeps it per origin and stamps it on the requests of that origin made by its own page or by no page, as it stamps the route, so a page cannot choose for itself; the verifier honours it in the site's own partition alone, so a frame of another site's page follows the person's order and learns nothing of the choice; installs and update checks carry it too. It goes with the site's data and with Clear browsing data.
- **Cross-check.** *Provisional.* Off by default and set per site. With it on for a site, each file its page is sent whole is also read from the next source in the person's order that is On, on a different row, and the two are compared by the SHA-256 of their bytes; a difference is shown in the site info, naming the second source and the path. The comparison runs after the page is sent and never holds it; at most two run at once and a mount compares at most 200 files. Whether it turns on by itself for a site that holds broad grants waits for a measure of what the second download costs; until then the person turns it on.
- **The HTTP row is off.** Plain `http` is never tried unless the person turns it on, and what it serves is marked unprotected.
- **Never a made-up root.** A source that vouches for no identity of the content reports no root. Nothing invents a CID to fill the field, so no cache, ETag or score is keyed by one.
- **The Web2 mark** comes from observed Level 1, not from the record type.

The types are in `src/protocols/resolution/` (`records.ts`, `providers.ts`, `load-order.ts`), and `walk.ts` there plans the walk.

## Context

A name today carries one contenthash, and the IPFS node, the gateways and the Swarm node are tried in a fixed order the person cannot see or change. Sites already publish more than one place their content lives (a mirror on another network, a web server), and a person with a node of their own wants it asked first, or only. The record model and the order have to be one shape that every source, every surface and every setting shares.

## Alternatives considered

- **Plain keys** (`ipfs`, `arw`) in place of `content.*`. Rejected: they collide with keys other tools already set for other meanings.
- **ENSIP-5 `url` as the `https` record.** Rejected: it was set to mean "a page about this name", and loading it would put a web server's word under a name the owner never pointed there.
- **ERC-2520.** Rejected: it is a multi-contenthash proposal that ENS clients do not read, so a name could carry records no other tool shows.
- **`protocol.handle` per name.** Rejected: a name is a host under one served origin, and per-name handlers would split one site across origins.
- **Letting Ask rows defer.** Rejected: a walk that skips an Ask row and returns later loads from a source the person asked to be consulted about, before they answered.
- **Keeping only one DNSLink value.** Rejected: it drops mirrors a domain's owner published on purpose.
- **Ignoring `DDOC=` under `ipns://`.** Rejected: the record is the owner's anchor for the name whichever way the name is reached, and ignoring it would make the same domain two different things.

## Reasoning

One record type per kind of pointer lets each row say what it can load, so the order is a list of sources the person can read. Keeping the Site Owner Default distinct means the owner's own statement still comes first, and every other record is a convenience the person has chosen to accept. Never inventing a root keeps every identity in the browser a thing something vouched for.

## Consequences

- `MountedSite.root` may be absent, and so may `SiteProvenance.root`. A page served with no root carries no ETag and is sent `cache-control: no-store`.
- A root may be a DDOC bundle's hash. Only a CID identity a reader reported is content evidence for a pin or a score, counted up to that reader's own level.
- `ServedFrom` names the row, the record and the checks behind the bytes; its `kind` stays until every consumer reads `source`.
- A report of `unchecked` means nothing was checked, which is neither met nor failed.

## Reversibility

- **Cost to reverse:** moderate. The types are internal, but the keys are written on chain by sites that adopt them, and the order is a setting people keep.
- **What would make us revisit:** the namespaced keys proving to clash with an ENS convention that lands later, or a person-set order proving too much to hold in one list.
