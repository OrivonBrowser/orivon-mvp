# `src/protocols/ipfs/`: the IPFS protocol

**What lives here.** The code that reads IPFS content over trustless HTTP and verifies it: the `DataGatherer` ([`../resolution/`](../resolution/)) in [`gatherer.ts`](gatherer.ts), which hashes
every block against its CID and checks every IPNS record's signature before any of it is used, trusting a source for availability only, and what is under it (CAR and UnixFS reading, the pointer
chain, DNSLink). It also writes one thing: the CAR of a folder of files ([`folder-car.ts`](folder-car.ts), over [`car-write.ts`](car-write.ts)), the form in which a page hands a folder to the
node's import. The protocol itself, its `ipfs` and `ipns` addresses and its two rows of the load order, `node` and `gateways`, are the IPFS package's
([`../../packages/ipfs/`](../../packages/ipfs/README.md)): it answers `PROTOCOL_0_1` over this gatherer, and the browser holds no descriptor of it.
[`ADR-0030`](../../../docs/decisions/ADR-0030-a-eth-name-is-an-origin-served-by-a-verifier.md) is the design, and its 2026-09-26 amendment the gateway scheduling.

**Not tied to Electron.** Durable. It runs over an injected `fetch` and an injected TXT resolver.

**What it depends on.** [`../resolution/`](../resolution/); `multiformats`, `@ipld/dag-pb`,
`ipfs-unixfs`, `ipfs-unixfs-exporter` (path resolution, HAMT directories included), `ipfs-unixfs-importer` (the directory
of a folder, for `folder-car.ts`) and `ipns` (record parsing and signature checks): the primitives beneath Helia, which pulls in a
native module (Rule 8).

**What it must never import.** `electron`, `src/main/`, `src/loader/`, `src/broker/`, and any
`node:*` module. The verifier host gives it a `fetch` that reaches only the configured gateways,
and a TXT resolver.

**Owner stream.** `ens-ipfs`.

## Design notes

**[`blockstore.ts`](blockstore.ts) is the whole defence.** The exporter decodes whatever its
blockstore returns and never hashes a block, so it must only ever read through this one, which
returns a block only after [`verify-block.ts`](verify-block.ts) has checked it.

**The exporter's own file reader must not be used** ([`file-reader.ts`](file-reader.ts)). A block
failing two or more levels down escapes it as an unhandled rejection, which would end the verifier
host on one bad block from a hostile gateway. The exporter resolves paths only.

Why raw blocks and not CARs, and the limits' real-site figures:
[`spike-results/ens-ipfs.md`](../../../docs/planning/spike-results/ens-ipfs.md) section EI-1c.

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

A reader that has to reach every file, which a page made for people cannot give it, asks the mounted site for the entries of a folder
instead (`MountedSite.folder`, [`folder-entries.ts`](folder-entries.ts)): each entry's own name, typed `file`, `folder` or `other` and with the
size a file states, from blocks read through the same verifying blockstore, at most 1000 entries of a folder and `more` when there are more, a
name cut at 1024 characters and typed `other`. The shape is [`../resolution/folder.ts`](../resolution/folder.ts), light enough for the main
process to validate a reply with it.

**The node is one endpoint, read as a gateway is, and it is a row of its own.** The package declares two rows of the person's load order, `node` and `gateways`, each answered by a gatherer over the same code; the row `node` reads the node's root block before it mounts,
so a node that cannot serve says `unavailable` in words that name it. Only that failure is cured by another source, so the walk (`../registry.ts`) moves on, and a row set to Ask stops it with the
offer the host's error page shows. Nothing is sent to a gateway before the person says yes. The walk, not a gatherer, says which row served (`servedFrom`). The node's gatherer is the same one, built with `localNode`, with limits from what the real
node measured (`gatherer.ts` has the figures: blocks with a provider in 0.3 to 2.3 s, a lookup that finds
nothing in 25 to 93 s): 12 concurrent block reads, of which one partition (a site's reads, a website, and together the requests that carry none) holds at most a third (`LOCAL_NODE_PARTITION_CONCURRENCY`; the pool queues the rest of its fetches in a line of its own, [`../gateways/partition-slots.ts`](../gateways/partition-slots.ts), so lookups that hang in one partition leave the other slots to the rest), a 45 s block timeout, a 15 s IPNS record timeout so a name
service is asked inside a mount, a 5xx taken as the node's answer that it found nothing (so no retry passes and no
cooldown), and a block that fails its hash sits the node out for 30 seconds instead of dropping it for the
session. The hedge delay (2 s) is unchanged: a hedge has no second endpoint to ask here.

**A DNS name's DNSLink values are its records.** The verifier host reads `ipns://<dns name>` (the typed address of a scheme whose claim names IPFS content) as one record per usable value
of `_dnslink.<name>`: `dnslinkRecords` ([`dnslink.ts`](dnslink.ts), over `dnslinkValues`: trimmed, deduplicated and sorted, at most 8, each visible ASCII of at most 2048 characters) is injected
into the table of sites (`../verifier-host/serve/sites.ts`, wired in `../verifier-host/service.ts` for the route each table loads on), so the walk (`../resolution/walk.ts`) tries the values in the
person's order, each through the rows that read IPFS, and the host knows nothing of the package. DNSLink gives a sort and no priority, so the first `/ipfs/` or `/ipns/` value is the Site Owner Default
(`contenthash`), every other one an `ipfs` record, and a `/arw/` or `/magnet/` value an `arw` or `magnet` record that no row loads yet (a name with only such values says what it points to); any other
namespace is ignored. Each record's pointer carries its value (`target`), so a row asks the integration about the content the value names and never about the DNS name, and the evidence chain, the pin and the update check
are those of a name with one value. The lookup is made only for a load some row of the scheme may serve on the route (`../verifier-host/tunnel-reads.ts`), so a refused load asks DNS nothing. A pointer hop (an ENS
contenthash naming `ipns://<dns name>`, or `/ipns/<dns name>` inside a DNSLink) still takes the first IPFS value through `resolveDnslink` and reads nothing else, and a record that names a DNS name with
no value is read by the scheme row (`../verifier-host/scheme-row.ts`) through the host's lookup. A name loads from the first value that serves it. When another record follows in the walk, the scheme row asks the
mount for its root (`stat` of `/`) before taking a value, so a value whose IPNS record nobody serves, whose CID this build cannot load, or whose root no source serves in the walk's share of the time is passed over for the next
one, and recorded as a failed step whose words name the value ("no source served the root of its DNSLink value ..."). The root it read is kept for the first open. The last value, and a name with a single value, is
taken without the check: its missing blocks end in the page that names them. The name is read before any row starts, so a DNS failure fails the load before a row is tried, inside the mount deadline.

**A `DDOC=<version>/<hash>` record on the domain itself is read into a `ddoc` record, and anchors nothing under `ipns://` in this build.**
Native DDOC publishes it at the domain, not at `_dnslink.<name>`, so `ddocTxtOf` (inside `dnslinkRecords`) asks for `<name>` in parallel with the DNSLink
values, through the same resolver and route. The highest version wins. The lookup never fails or holds a name: an error, an error
status or no valid value gives no record, and the name goes on without it once `DDOC_TXT_GRACE_MS` has passed after the DNSLink
answer. A DNSLink names no server, so in this build nothing under `ipns://` is checked against the record. It is the same anchor
`content.ddoc` gives an ENS name, read whenever a name also has a server record, so a name that gains one is checked against it
by the check that already exists.

**A block the node could not give is asked for again, patiently.** The node remembers an empty lookup for
about 30 s, and a handshake a peer cut makes it answer a misleading instant 404 for as long. A page's files hit
that window together, and Chromium never asks again for a stylesheet, script or image that got an error page. So
`block-fetch.ts` asks again after `LOCAL_NODE_MISS_MEMORY_MS` (32 s, the memory plus a margin), twice at most, a
retry starting no later than 90 s after the first try began and only while the request is still wanted
(`retryWhileWanted`, in [`../gateways/fetch-passes.ts`](../gateways/fetch-passes.ts); the figures and the worst wait
are with `LOCAL_NODE_BLOCK_RETRY` in `gatherer.ts`). Only an `unavailable` failure is
asked again: a lie or an unsupported block never is, and a block the node lacks is never asked of a public
gateway. A refused connection (the node is not running, `connectionRefused`) is not waited on: it ends the node's try at once as a
`SourceNotRunning`, so the next row is asked. A block a gateway forged and that is then read with that gateway dropped or sitting out is `unverifiable` as the first read was, not
`unavailable` (the pool's rule, [`../gateways/README.md`](../gateways/README.md)'s Design notes). A mount keeps its own budget. The gateways' own passes are the retry for public gateways and set no
`blockRetry`. All these figures are for a direct connection: on a slower route (`../route-pace.ts`) the waits are
stretched by the route, the retries are up to three times as many (`retryOn`) and may start later, and the 32 s pause
stays, since it is the node's own memory.

**What the gatherer reports of a load.** Handed `MountHints.report`, it says "Looking up the IPNS record" and "Reading the DNSLink of <domain>" while a pointer is followed, "Asking <source> for the first block" before the root check that a fallback row asks for, and then, from `BlockSource`, "<source>: 1.2 KB, 5 blocks checked" (a `PieceTally`, [`../resolution/piece-tally.ts`](../resolution/piece-tally.ts)). The source is the node by its row's name, the name an installed source was given (`sourceName`), or the host of the gateway that sent the last block (`block-fetch.ts` tells `FetchDeps.served` which one hashed right). A block taken from the cache is not counted again, and a line never carries an address, a path or a query. The mount's tally ends with the mount. A read of a file, which `open` is handed a report for only for a page's document, counts on a tally of its own (`BlockSource.counting`) and says to that report alone; a read handed none counts nowhere and keeps no reference to the mount's report, so the files the page asks for next are never counted as the document's and the load's progress is not held alive by the site.

**A folder's content id is fixed by [`folder-car.ts`](folder-car.ts), not by whoever calls it.** The importer is run with CIDv1, raw
leaves, a directory wrapping the files, and its own default chunker and layout, and the files are taken in the order of their paths, so
the same files come to the same content id from any caller and in any order. A test holds it equal to the content id the tests' own DAG
builder gives, which would catch a new version of the importer that changed a default. The CAR is written root first by
[`car-write.ts`](car-write.ts), the one place a CAR header is written; the reader of a header is [`car-root.ts`](car-root.ts).
