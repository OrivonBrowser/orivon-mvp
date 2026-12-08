# `src/main/announce/`: why it is as it is

The README is the map; this holds the reasons for the decisions there, to read when changing one.

## The names a site hands in ask the person nothing

`namePut`, `nameKept`, `nameUnkeep`, `keys` and `peerAddresses` ask nothing, on purpose. The record is the key holder's own and the browser signs
nothing and holds no key, so a put can only replace a record with one the same key signed; the node already refuses a lower sequence. What a put does put on the network is what the
`address` grant's words say, which is the person's yes. The one gate is the switch for announcing (checked first, counted as `paused`), then the shape of the name and the record, then the
node ([`name-keeping.ts`](name-keeping.ts)).

## None of them needs a relay, a port or the first yes to publishing

On purpose: a put only dials out, so a site that signs its own records has no reason to wait for a way to be
reached or for a yes: it can put and keep a name before it has published anything, on a node that advertises the words of a put. `keyCreate` needs a way no more than they do, since the node keeps its keys on every
start and a key is only made; `namePublish` needs one only for a folder that is not announced yet, because naming it is the first word of it on the network and goes through the same check and yes as `provide`, and a
folder already announced has one. `provide` needs a way, as before. What a node that was not started to publish lacks (the announce routes and where it can be dialled) is asked of it and refused plainly,
never assumed; a node that was not started to publish (`lacksWords('provide')` in `keep-words.ts`) is not a failure of `peerAddresses`: it answers none, and it announces no root, which `namePublish` reads as "not announced".

## `peerAddresses` answers only a caller that announces a folder now

It answers only while the node is reached, on purpose. The peer id is one identifier every site would read, and the addresses
are this computer's public internet address. A caller that announces a folder has already put both in front of every peer that looks the folder up, so telling it adds nothing; telling a
caller that announces nothing would hand every site a stable identifier of the person for nothing. Only public and relay addresses are passed on, at most sixteen of at most 512 characters.
The report counts the call by outcome in fixed words and never carries an address, a peer or a name.

## What a site keeps is saved in the profile

A Delete of the site lets it go. A name kept with `every` is a wish of the site, so it must outlive a restart: the host reports the book
whenever it changes ([`kept-names-store.ts`](kept-names-store.ts) saves it in `ipfs-kept-names.json`, by the rules of [`publishing-record.ts`](publishing-record.ts)) and starts from it. The
publishing hold counts the names, so the node stays up while any is kept. The book is keyed by the site's key scope and not by its cache partition, so Clear cached data keeps the names and a
Delete (which deletes the keys) lets them go, as it does the keys.

## A node that cannot punch

A node that says punching cannot work (`symmetric-nat` or `no-public-relay`), whether the watch or a read of `published` hears it, is started again to listen on its
port (`ReachSource.punchFailed`, answered by the publish port, once per run). The watch then waits for the node to run again (`settled` says false until it has) and
reads it as any listening node: reached, it says nothing; still not, it shows the notice of the word the node said, now with the steps that need a port it listens
on, after the relay: the router, a relay, the TCP port by hand, IPv6, a pinning service. The router's own two readings of a node that listens on a port nothing
forwards (`no-port-mapping`, `router-not-public`) are not told again after it.

## The list before the first yes

A node is started to publish only after the person's first yes, so until then it advertises no `provide` and has nothing announced. `published()` answers
that state from what the caller keeps (every folder held here, announced nowhere) and counts it `idle`; it still asks the node for its keys, which it keeps from its first start, so the names are listed as on a publishing start. The leniency is the announcer's
alone: the host's `provided` keeps failing in that state, because a withdrawal and a Delete read a failure as "cannot say what is announced" and must never read it as "nothing
is". The announcer tells the state by the host's reason (`lacksWords('provide')` in `keep-words.ts`), which is data and so crosses the host's process boundary where a marker on an
error would not. A node that does not answer, or does not run, is still `unavailable`, in the words of why.

## A name's publish is answered early when the node can

A key the node holds signs in a moment and then waits for the walk that puts the record to peers, which took 8 to 19 s on the real network. A node that lists `ipns-publish-background` is asked
to answer once the record is signed and kept and a first peer took it or its short wait ended, and says `put` (`done`, or `pending` while the put goes on) with the peers it had then; the host sends
`background` only to a node that lists the word, so another node is waited for as before and the page is told no `put`. Only a page on `IPFS_0_3` is told it: `IPFS_0_2`'s result has no such field, so the provider leaves it out.
