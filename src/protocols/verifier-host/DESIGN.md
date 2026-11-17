# Design notes: verifier-host

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**[`ipns-reads.ts`](ipns-reads.ts) mounts the name as the address bar does and proves it again on each call, on purpose.** A read for the code of a principal that took the mount kept for a page load would answer what the name pointed at up to two minutes ago, and a site that keeps data behind a name updates it to be read as it is now. So the read goes through `proveNow` in the principal's own partition: the same resolver, signature and validity checks and sequence floor as `ipns://<key>`, and no website finds the name warm because of it. The answer is taken only when the mount's content was `verified` by the browser and has an `ipns-record` step for that key that no source vouched for (`viaSource`): a source that runs as a page can say it followed a hop it checked nothing of, and that is its word, never the browser's.

**An IPNS read takes a key in its canonical base36 spelling and nothing else, on purpose.** A DNS name would send a query of the page's choosing to a DNS server of its choosing, and a DNSLink record is signed by no one. One canonical spelling is also one mount, so the same name does not become two names that each keep a sequence floor of their own. The address bar still opens a DNSLink name; the read for code does not.

**`resolve` and `nameGet` are both here, on purpose.** `nameGet` is the read a page makes of one file. A page that reads several files of one state of a name needs the content id and the sequence of the record that named it, then `get` of that content id, because the name may move between two `nameGet` calls. `resolve` reads no block.

**[`feed-reads.ts`](feed-reads.ts) mounts the feed manifest in no partition, on purpose.** A mount with a partition keeps the update it followed, and the gatherer then follows the kept update first and looks for a newer one in the background, so `get` of a feed manifest can answer the update of an earlier visit. A read that is for the newest update mounts with none: nothing is kept, the feed is looked up through the node for this read, and the update is checked against the feed's owner as `bzz://<manifest>` checks it. The index the gatherer has seen still holds in memory, so an update older than one already read is never returned.

**A reference that is not the manifest of a feed is refused, on purpose.** Without the `swarm-feed` step the mount of a site's manifest would answer as if it had been proven to be a feed, with no update to check.
