# `src/protocols/ipfs/`: the IPFS protocol

**What lives here.** The IPFS protocol ([`protocol.ts`](protocol.ts)): its descriptor, the `ipfs`
and `ipns` schemes, the resolvers for those addresses, and the `DataGatherer`
([`../resolution/`](../resolution/)) that loads every record naming IPFS content, a `.eth` name's
included. It reads a CID, an IPNS key or a DNSLink domain over trustless HTTP, from Orivon's own node on this
computer ([`../ipfs-node/`](../ipfs-node/)) or from public gateways as the person chose, each trusted for
availability only, and hashes every block against its CID before any of it is used.
[`ADR-0030`](../../../docs/decisions/ADR-0030-a-eth-name-is-an-origin-served-by-a-verifier.md) is
the design, and its 2026-09-26 amendment the gateway scheduling.

**Not tied to Electron.** Durable. It runs over an injected `fetch` and an injected TXT resolver.

**What it depends on.** [`../resolution/`](../resolution/); `multiformats`, `@ipld/dag-pb`, `@multiformats/murmur3` (a sharded folder's name hash),
`ipfs-unixfs`, `ipfs-unixfs-exporter` (path resolution, HAMT directories included) and `ipns`
(record parsing and signature checks): the primitives beneath Helia, which pulls in a native
module (Rule 8).

**What it must never import.** `electron`, `src/main/`, `src/loader/`, `src/broker/`, and any
`node:*` module. The verifier host gives it a `fetch` that reaches only the configured gateways,
and a TXT resolver.

**Owner stream.** `ens-ipfs`.

## Design notes

**[`blockstore.ts`](blockstore.ts) is the whole defence.** The exporter decodes whatever its
blockstore returns and never hashes a block, so it must only ever read through this one, which
returns a block only after [`verify-block.ts`](verify-block.ts) has checked it.

**A path is walked by [`path-walk.ts`](path-walk.ts), never by the exporter's.** The exporter builds a hash table from
the fan-out a sharded folder states and the names it lists, both the publisher's choice; the walk follows a name's own
hash instead and refuses a fan-out no folder uses.

**The exporter's own file reader must not be used** ([`file-reader.ts`](file-reader.ts)). A block
failing two or more levels down escapes it as an unhandled rejection, which would end the verifier
host on one bad block from a hostile gateway. The exporter resolves paths only.

Why raw blocks and not CARs, and the limits' real-site figures:
[`spike-results/ens-ipfs.md`](../../../docs/planning/spike-results/ens-ipfs.md) section EI-1c.

**A path the site does not have follows `_redirects`.** [`redirects.ts`](redirects.ts) reads the file at the site's root as
the IPFS Web Redirects File specification and its reference parser do: at most 64 KiB, the first matching rule wins, and a
file that does not read is a 500 naming the line. Only a missing path is looked up in it, so a file the site has is never
intercepted, and Orivon's own `/.well-known/orivon*` files are never looked up in it. A 200, 404, 410 or 451 rule names a path of the same site, read and verified like any file; only a redirect may
leave it, and a redirect whose `to` is a path never leads elsewhere, whatever the asked path put into it.

**A folder without an `index.html` is listed, as a public gateway lists it.** [`unixfs.ts`](unixfs.ts) answers a
request for such a directory (the root or any sub-directory) with an HTML page built in [`directory-page.ts`](directory-page.ts),
flagged `listing` and served at the folder's slash form: the form without it is answered with a bodyless redirect before any
entry is read. A directory block names its children and their link sizes but not whether a child is a file or a folder, so
[`directory-entries.ts`](directory-entries.ts) reads the node of each dag-pb child (a verified block read like any other, six
at a time, for the first 100 children) to type it and take the size the file declares; a raw-leaf child is a file by its codec,
and any child not read is listed as "file or folder" with its link's size marked approximate (`~`), because a link's size is the
publisher's claim. A child that cannot be read does not fail the folder. Reading is bounded: 20 s for the walk and the typing
together, 200 blocks for the path and a sharded folder's shards, 1000 rows, and a page of about a mebibyte; past a limit the
page lists what it has and says what is not shown, or that the folder is too large to list in full. Every name is
attacker-controlled: it is escaped in the text, shortened to 255 characters, percent-encoded in the link (so `javascript:x`
cannot be a scheme; a link over 8 KiB is not made), and shown with control, zero-width and bidirectional characters spelled as
code points. The page carries no script and no external resource, and the verifier serves it under `default-src 'none'`, whole
and without ranges, since two reads of a listing need not agree. A file in a folder downloads under the last segment of its
link, which is how the browser names it: the verifier sends no `Content-Disposition`.

**The node is one endpoint, read as a gateway is.** [`node-first.ts`](node-first.ts) mounts from the node when
the host says it is ready. When the node cannot serve (not ready, or ready but unable to find the content: an `unavailable` failure only) it mounts from
the gateways only if the person said yes for this load (`takeConsent`, which uses the yes up), labelling the mounted site (`servedFrom`) so the
person can be told, and otherwise throws `GatewaysOffered` (`../resolution/records.ts`), which the registry keeps through its aggregate
failure and the host's error page turns into the offer. The node's gatherer is the same one, built with `localNode`, with limits from what the real
node measured (`gatherer.ts` has the figures: blocks with a provider in 0.3 to 2.3 s, a lookup that finds
nothing in 25 to 93 s): 12 concurrent block reads, a 45 s block timeout, a 15 s IPNS record timeout so a name
service is asked inside a mount, a 5xx taken as the node's answer that it found nothing (so no retry passes and no
cooldown), and a block that fails its hash sits the node out for 30 seconds instead of dropping it for the
session. The hedge delay (2 s) is unchanged: a hedge has no second endpoint to ask here.

**A block the node could not give is asked for again, patiently.** The node remembers an empty lookup for
about 30 s, and a handshake a peer cut makes it answer a misleading instant 404 for as long. A page's files hit
that window together, and Chromium never asks again for a stylesheet, script or image that got an error page. So
`block-fetch.ts` asks again after `LOCAL_NODE_MISS_MEMORY_MS` (32 s, the memory plus a margin), twice at most, a
retry starting no later than 90 s after the first try began and only while the request is still wanted
(`retryWhileWanted`, in [`../gateways/fetch-passes.ts`](../gateways/fetch-passes.ts); the figures and what they
mean for the worst wait are with `LOCAL_NODE_BLOCK_RETRY` in `gatherer.ts`). Only an `unavailable` failure is
asked again: a lie or an unsupported block never is, and a block the node lacks is never asked of a public
gateway. A mount keeps its own budget. The gateways' own passes are the retry for public gateways and set no
`blockRetry`. All these figures are for a direct connection: on a slower route (`../route-pace.ts`) the waits are
stretched by the route, the retries are up to three times as many (`retryOn`) and may start later, and the 32 s pause
stays, since it is the node's own memory.
