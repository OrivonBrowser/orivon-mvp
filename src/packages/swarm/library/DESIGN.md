# Design notes: the Swarm library

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**[`chunk-fetch.ts`](chunk-fetch.ts) is the whole defence.** Nothing else reads an endpoint's
bytes. A chunk is used only after [`chunk.ts`](chunk.ts) has recomputed its address (content
chunks) or recovered its signer (single-owner chunks); an endpoint that sends bytes failing that is
quarantined for 30 seconds, not dropped, because the usual endpoint is the one node on this machine
and a restart can make it send one truncated answer. The refusal is still recorded.
While the endpoint sits out, the address it forged is remembered with it, so a later read of that chunk that the endpoints left answer with
404 is still `unverifiable`, and so is one that finds every endpoint sitting out for it, at once and without waiting out the quarantine (the pool's rule, [`../../../protocols/gateways/README.md`](../../../protocols/gateways/README.md)'s Design notes).
A feed's end is only a 404 from every endpoint; an endpoint that does not answer makes the lookup
`unavailable`, never an older update.

| Hop | How it is verified |
|---|---|
| reference to chunk | `keccak256(span, bmtRoot(payload))` equals the address |
| leaf read with its siblings | rebuilt with the span its parent declares, it hashes to the address its parent lists |
| file tree | each intermediate chunk lists its children, and a child's span must equal the bytes its parent says it covers ([`joiner.ts`](joiner.ts)) |
| manifest | Mantaray nodes are files read through the same joiner ([`mantaray.ts`](mantaray.ts)) |
| feed to update | the single-owner chunk's signature recovers to the feed owner ([`feed.ts`](feed.ts)) |

**Writing a feed is the reader's check run the other way.** [`feed-update.ts`](feed-update.ts) builds an update from a key, a topic, an
index, a timestamp and a reference: the id and the update's address come from the same functions `feed.ts` reads with (`chunk.ts`), so the
two cannot disagree about where an update lives, and the signature is made over the same Ethereum-signed digest the reader recovers
from. Its tests pin the chunk bytes for fixed indexes and push every produced update through `followKept`, so a change to either side
breaks the other's test. It holds no key: the caller passes one in, and `nextUpdateIndex` finds where the feed ends from a hint or by
probing, believing a hint only when the update before it is on the network and it is not.

**A file's leaves are read together.** Each 4 KB chunk is a round trip to the node, so a file is
read by its intermediate chunks: the up to 128 leaves under one are asked for in a single
`/bytes/<intermediate address>` request for the whole subtree (`ChunkSource.leaves`); a `Range`
makes the node's answer many times slower, so the bytes a read does not need are skipped. A leaf is used only once it hashes to the address its parent lists; a leaf
the answer does not hold, or holds wrong, and every one after it, is fetched alone over `/chunks`,
so a node that cannot answer in bulk costs time, never a byte. A failed bulk read is not held
against the node, and each leaf is shared with any other read of it, as a chunk is. [`joiner.ts`](joiner.ts) keeps `AHEAD` leaves in flight across the whole file,
not one intermediate chunk at a time, and asks for each intermediate chunk's first child as soon
as it arrives, since the others' sizes wait on it.

**Where a chunk is checked is an option, so the process that runs this code chooses the thread.** [`chunk-check.ts`](chunk-check.ts)
holds `ChunkChecker`, which answers what `verifyCac` answers and tells its caller where the check ran, and the default that checks in
the thread that asks. `SwarmGathererOptions.checker` is the one `ChunkSource` uses for a chunk fetched alone and for the leaves of a
`/bytes` answer, and `BlockMemory.recallKept` is passed the same notion for a row read back from the store behind it. A process that
wants the hashing off its own thread passes a checker that runs it elsewhere; this directory still imports nothing from `node:`, and no
caller passes one, so every chunk is checked in the thread that reads it, in the Swarm package's page. The
leaves of a `/bytes` answer are all handed to the checker as soon as they are whole, answered in order, and the first that fails ends
the read: the leaves before it are used and that one and every one after it are fetched alone, as when each was checked in turn. A
single-owner chunk is checked where it was, since a feed update is one chunk. The mount's log line and a large file's say where the
checks ran: `checked in the host`, the thread that asked.

**The gatherer keeps verified chunks through an option, and never touches a disk.** `SwarmGathererOptions.memory` is the
`BlockMemory` ([`../../../protocols/gateways/cache.ts`](../../../protocols/gateways/cache.ts)) a gatherer keeps chunks in between mounts; unset, it is an in-memory
`BlockCache`. A caller may pass one that also keeps them in a store behind the cache:
the content-addressed chunks (the ones `ChunkSource.get` and `ChunkSource.leaves` remember), and, apart from them, the one
single-owner chunk of the update each feed was last followed to (`SwarmGathererOptions.keptUpdates`, below); any other single-owner
chunk is asked for, because it may have changed. A chunk read back is hashed against its address again by the store (through
the checker, above), so nothing here trusts the disk. The disk is the optional `BlockMemory.recallKept`, a slower store behind the cache that answers on a turn
of the event loop of its own: `ChunkSource.get` asks it after the cache, and `ChunkSource.leaves` asks it for every leaf of a file
before the rest go to the node in one `/bytes` request, so a file read from disk never holds the process, and this directory still
imports nothing from `node:`. A mount with no partition keeps nothing in either place. The mount's log line, and a large file's,
say how many chunks `recallKept` took from disk for that mount or that read alone, whatever else was running.

**A mount starts the node and waits for it only where a chunk must come from an endpoint.** `SwarmGathererOptions.beforeMount` asks for
the node the endpoints name (the reader's wake of its node) as a mount begins, and the mount carries on without the answer
([`node-wait.ts`](node-wait.ts)). `ChunkSource` takes a `ready` wait and calls it only after the memory and the store have missed, and
before the request, its timers and its pool slot, so a wait of seconds never counts against `chunkTimeoutMs`: for one chunk before its
shared fetch, and for a file's leaves before the `/bytes` request and before any leaf fetched alone. A feed's lookup waits, because
its newest update is mutable, unless the feed is followed from the update kept for it (below). So a site whose every chunk is in memory or in the store opens, and is read, while the node is
starting, slow or failed, and a read that needs the network fails with the node's own error (`unavailable`: off, failed, or still
starting), never with "no endpoint answered". A refusal is the node's answer to the ask that was made, and a node can be ready by the
time a page asks for a file the mount did not need, so a file read that begins after a refusal asks again, once for all its chunks. The
answer is always observed, so a mount that finishes without it leaves no rejection unhandled. `holdMounts` is for the one case where the
answer is itself the refusal: every mount then waits for `beforeMount` before it reads anything, and the verifier host sets it when the
person has switched Swarm off, so a site on disk does not open against the switch. The mount's log line says `did not wait for the node`
or `waited N ms for the node`, and a large file's says so when it waited; neither names a site or an address.

**A feed is followed from the update it was last followed to, and a newer one is used from the next load.**
`SwarmGathererOptions.keptUpdates` ([`feed.ts`](feed.ts)'s `KeptFeedUpdates`) is where a caller keeps, for each partition and feed, the
whole signed single-owner chunk of the update a mount followed and its index. A mount with a partition that meets the feed again
reads it ([`followKept`](feed.ts)), recomputes the address it must have been signed for (`feedUpdateAddress` and `verifySoc`, as
for a chunk from the network, so the disk is trusted no more than the node) and uses it without waiting for the node, but only when
its index is not below the highest `FeedIndexStore` has seen: a kept update older than that is skipped and the network asked, so a
feed is never read as older than it has been. A kept update that fails its check is deleted. The mount then starts
one look for a newer update ([`kept-feeds.ts`](kept-feeds.ts)): it waits for the node like any read, runs under its own time limit
(`feedCheckTimeoutMs`), and cannot fail or hold the mount. At most one runs for a feed in a partition. An update it finds is
recorded and kept in place of the old one, and the mount that opened from the old one answers `hasNewer`, which the host reads when
the person starts a page load (`serve/sites.ts`): that load mounts again and opens the newer update at once, while every other
request is served from the mount in hand, so the look itself never swaps a version under an open page. In this build the entry is
the host's one for the partition and site, used for 2 minutes: when it is mounted again after that (or in the stale window, or after a
drop for room) the mount follows the newer update and an open page's later requests read it, and a page load of the same site in
another tab replaces the entry the same way. The first visit, a partition-less mount,
an update that fails its check, and a person who has switched Swarm off (`holdMounts` makes every mount wait for the node first)
behave as if nothing were kept. The mount's log line says how many feeds came from a kept update; the look logs one line when it
finds a newer one and one, with a reason and no address, when it fails.

**A reference is spelled as a CID.** 64 hex characters cannot be one host label, so the canonical
spelling is a CIDv1 of codec swarm-manifest over keccak-256 ([`reference.ts`](reference.ts)), 61
characters; the resolver refuses any other spelling so that one site has one origin.

**The newest feed update is found over `/chunks`.** A node need not serve `/feeds`. The index
after the highest one seen before is asked beside it, then several at once
([`feed-search.ts`](feed-search.ts); the order is below). Only a "not found" from
every endpoint is an index with no update, so the search ends at one or as `unavailable`.
Freshness is not provable: an endpoint can hide the newest update, and the persisted floor only
stops a rollback.

**Erasure-coded files need no parity tables.** The top byte of a span above 128 carries the
redundancy level; the data references are the leading ones whose spans sum to the parent's span, so
parity references are recognised by arithmetic and never fetched.

**Named limits**, each refused in words: encrypted references, Mantaray 0.1, epoch feeds, and a
manifest's `website-error-document`.

**What the gatherer reports of a load.** Handed `MountHints.report`, it says "Reading the site's index from <source>", "Asking <source> for the newest update of a feed", "Waiting for <source> to start" (once, and only while the node is still starting: `NodeStart.waiting`), and from `ChunkSource` "<source>: 12 KB, 3 chunks checked" (a `PieceTally`, [`../../../protocols/resolution/piece-tally.ts`](../../../protocols/resolution/piece-tally.ts)), counting the chunks taken from an endpoint or from the disk. The source is the node by its row's name, or the name an installed source was given (`sourceName`), never the endpoint's address. The mount's tally ends with the mount. A read of a file, which `open` is handed a report for only for a page's document, counts on a tally of its own and says to that report alone, "Waiting for <source> to start" included; a read handed none says nothing, counts nowhere and keeps no reference to the mount's report.

## Decisions behind the above

**Finding a feed's newest update** ([`feed-search.ts`](feed-search.ts)). The highest index seen before, the floor, is asked together
with the index after it, so a feed with no new update costs one round trip. When the index after the
floor has an update, the doubling steps up to 255 past the floor are asked together (past them, the
next seven), then the gap below the first step with none is closed three at a time. A request is
cancelled as soon as another answer makes it pointless: an update makes every lower index so, and a
missing one every higher. An endpoint's `/feeds` answer is one more index to ask, never waited for
while there is an update in hand. The probes are bounded, and past half of them only one is asked at
a time.
Only a "not found" from every endpoint is an index with no update. An index with no answer is asked
once more while it can still change the result, and dropped once a higher update makes it
pointless; the search ends only at an update whose next index was answered "not found", and is
`unavailable` otherwise. An update found above a missing index wins, since an old update can be gone
from the network. Each update found is recorded as the new floor at once, so a search that is cut
goes on from there; the look made beside a kept update records only the newest it finds, so that a
cut look does not take the kept one away.

**Zero bytes after a payload are accepted.** The address hashes every payload as if padded with zeros
to 4096 bytes, so a chunk stored padded and the same chunk unpadded are one address. The joiner reads
`span` bytes of a leaf and the references an intermediate chunk needs; a feed update reads its 40
bytes. A non-zero byte after any of them is refused, because that is content, not padding, and so is an
intermediate payload that is not a whole number of references.
