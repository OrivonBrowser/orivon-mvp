# `src/packages/ipfs/library/`: why it is as it is

The README is the map; this holds the reasons for decisions the README does not carry.

**[`blockstore.ts`](blockstore.ts) is the whole defence.** The exporter decodes whatever its
blockstore returns and never hashes a block, so it must only ever read through this one, which
returns a block only after [`verify-block.ts`](verify-block.ts) has checked it.

**The exporter's own file reader must not be used** ([`file-reader.ts`](file-reader.ts)). A block
failing two or more levels down escapes it as an unhandled rejection, which would end the verifier
host on one bad block from a hostile gateway. The exporter says what a node holds.

**The exporter's own path walk is not used** ([`path-walk.ts`](path-walk.ts)). For a sharded folder it builds a hash table from the fan-out the shard states and the names it lists, and a publisher can choose both so that the table grows without end. The walk here follows the looked-up name's own hash, accepts a fan-out of 8 to 1024 and stops when the hash has no more bits.

Why raw blocks and not CARs, and the limits' real-site figures:
[`spike-results/ens-ipfs.md`](../../../../docs/planning/spike-results/ens-ipfs.md) section EI-1c.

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
name cut at 1024 characters and typed `other`. The shape is [`../../../protocols/resolution/folder.ts`](../../../protocols/resolution/folder.ts), light enough for the main
process to validate a reply with it.

**The node is one endpoint, read as a gateway is, and it is a row of its own.** The package declares two rows of the person's load order, `node` and `gateways`, each answered by a gatherer over the same code; the row `node` reads the node's root block before it mounts,
so a node that cannot serve says `unavailable` in words that name it. Only that failure is cured by another source, so the walk (`../../../protocols/registry.ts`) moves on, and a row set to Ask stops it with the
offer the host's error page shows. Nothing is sent to a gateway before the person says yes. The walk, not a gatherer, says which row served (`servedFrom`). The node's gatherer is the same one, built with `localNode`, with limits from what the real
node measured (`gatherer.ts` has the figures: blocks with a provider in 0.3 to 2.3 s, a lookup that finds
nothing in 25 to 93 s): 48 concurrent block reads, under half of the node's request places (`../node/config.ts`), of which one partition (a site's reads, a website, and together the requests that carry none) holds at most a third (`LOCAL_NODE_PARTITION_CONCURRENCY`; the pool queues the rest of its fetches in a line of its own, [`../../../protocols/gateways/partition-slots.ts`](../../../protocols/gateways/partition-slots.ts), so lookups that hang in one partition leave the other slots to the rest), a 45 s block timeout, a 15 s IPNS record timeout so a name
service, which this row asks only once the node has given no record (the gateways' row asks it beside them), is asked inside a mount, a 5xx taken as the node's answer that it found nothing (so no retry passes and no
cooldown), and a block that fails its hash sits the node out for 30 seconds instead of dropping it for the
session. The hedge delay (2 s) is unchanged: a hedge has no second endpoint to ask here.

**A DNS name's DNSLink values are its records.** The verifier host reads the typed `ipns://<dns name>` of a scheme whose claim names IPFS content as one record per usable value of `_dnslink.<name>`:
`dnslinkRecords` ([`dnslink.ts`](../../../protocols/resolution/dnslink.ts)) is injected into the table of sites
(`../../../protocols/verifier-host/serve/sites.ts`, wired per route in `service.ts`), so the walk tries the values in the person's order through the rows that read IPFS, and
the host knows nothing of the package. DNSLink gives a sort and no priority: the first `/ipfs/` or `/ipns/` value is the Site Owner Default (`contenthash`), every other one an `ipfs` record, a `/arw/` or
`/magnet/` value an `arw` or `magnet` record no row loads yet, and any other namespace is ignored. Each record's pointer carries its value (`target`), so a row asks the integration about the content the value
names and never about the DNS name, so its evidence chain, pin and update check are a one-value name's. DNS is asked only for a load some row of the scheme may serve on the route
(`../../../protocols/verifier-host/tunnel-reads.ts`). A pointer hop (an ENS contenthash naming `ipns://<dns name>`) still takes the first IPFS value through `resolveDnslink`. A name loads from the first value that serves it: when another record follows in the walk, the scheme row asks the mount for its root
(`stat` of `/`) before taking a value, so one whose IPNS record nobody serves, whose CID this build cannot load, or whose root no source serves in the walk's share of the time is passed over, as a failed step
whose words name the value. The last value, and a name with one, is taken unchecked: its missing blocks end in the page that names them. A DNS failure fails the load before a row is tried.

**A `DDOC=<version>/<hash>` record on the domain itself is read into a `ddoc` record, and anchors nothing under `ipns://` in this build.**
Native DDOC publishes it at the domain, not at `_dnslink.<name>`, so `ddocTxtOf` asks for `<name>` in parallel with the DNSLink
values, through the same resolver and route. The highest version wins. The lookup never fails or holds a name: an error, an error
status or no valid value gives no record, and the name goes on without it once `DDOC_TXT_GRACE_MS` has passed after the DNSLink
answer. A DNSLink names no server, so in this build nothing under `ipns://` is checked against the record. It is the same anchor
`content.ddoc` gives an ENS name, read whenever a name also has a server record, so a name that gains one is checked against it
by the check that already exists.

**A block the node could not give is asked for again, inside the time its read has.** A server that stumbles or a peer
that cuts a handshake fails a block another try gets, and Chromium never asks again for a stylesheet, script or image that
got an error page. So `block-fetch.ts` asks again after 3 s, twice at most, a retry starting no later than 20 s after the
first try began and only while the request is still wanted (`retryWhileWanted`, in
[`../../../protocols/gateways/fetch-passes.ts`](../../../protocols/gateways/fetch-passes.ts)). The browser gives a read 30 s, so a longer pause would never be followed by a try:
the file would hang to the read's end and fail as a timeout, whatever the node had said in its first second. The node
remembers an empty lookup for about 30 s and answers it again at once, so a block nobody serves fails about 6 s after
its lookup did. An IPNS name whose sources say it has no record is not asked for again: they have asked everybody they know (the figures
are with `LOCAL_NODE_BLOCK_RETRY` in `gatherer.ts`). Only an `unavailable` failure is
asked again: a lie or an unsupported block never is, and a block the node lacks is never asked of a public
gateway. A refused connection (the node is not running, `connectionRefused`) is not waited on: it ends the node's try at once as a
`SourceNotRunning`, so the next row is asked. A block a gateway forged and that is then read with that gateway dropped or sitting out is `unverifiable` as the first read was, not
`unavailable` (the pool's rule, [`../../../protocols/gateways/README.md`](../../../protocols/gateways/README.md)'s Design notes). A mount keeps its own budget. The gateways' own passes are the retry for public gateways and set no
`blockRetry`. All these figures are for a direct connection: on a slower route (`../../../protocols/route-pace.ts`) the waits are
stretched by the route, the retries are up to three times as many (`retryOn`) and may start later, and the pause between them
stays.

**What the gatherer reports of a load.** Handed `MountHints.report`, it says "Looking up the IPNS record" and "Reading the DNSLink of <domain>" while a pointer is followed, "Asking <source> for the first block" before the root check that a fallback row asks for, and then, from `BlockSource`, "<source>: 1.2 KB, 5 blocks checked" (a `PieceTally`, [`../../../protocols/resolution/piece-tally.ts`](../../../protocols/resolution/piece-tally.ts)). The source is the node by its row's name, the name an installed source was given (`sourceName`), or the host of the gateway that sent the last block (`block-fetch.ts` tells `FetchDeps.served` which one hashed right). A block taken from the cache is not counted again, and a line never carries an address, a path or a query. The mount's tally ends with the mount. A read of a file, which `open` is handed a report for only for a page's document, counts on a tally of its own (`BlockSource.counting`) and says to that report alone; a read handed none counts nowhere and keeps no reference to the mount's report, so the files the page asks for next are never counted as the document's and the load's progress is not held alive by the site.

**[`put-name.ts`](put-name.ts) and [`ipns-record-check.ts`](ipns-record-check.ts) are the two checks on a record a site hands in, and neither signs, on purpose.** A name is an IPNS key in its one
canonical base36 spelling (a DNS name has no key that signs, and the spelling is what the node writes), and a record is the name's own when the key of the name signed it and it has not
ended. The checks run before the node is asked anything, so a record that is not the name's costs the node no request, and the browser never holds a key: the next record is the key
holder's to sign. They sit in separate files so that main can use the spelling without loading the signature library.

**A path the site does not have follows `_redirects`.** [`redirects.ts`](redirects.ts) reads the file at the site's root as
the IPFS Web Redirects File specification and its reference parser do: at most 64 KiB, the first matching rule wins, and a
file that does not read is a 500 naming the line. Only a missing path is looked up in it, so a file the site has is never
intercepted, and Orivon's own `/.well-known/orivon*` files are never looked up in it. A 200, 404, 410 or 451 rule names a path of the same site, read and verified like any file; only a redirect may
leave it, and a redirect whose `to` is a path never leads elsewhere, whatever the asked path put into it.
