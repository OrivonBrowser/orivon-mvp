# Design notes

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
