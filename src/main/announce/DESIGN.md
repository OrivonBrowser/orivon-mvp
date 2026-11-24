# `src/main/announce/`: why it is as it is

The README is the map; this holds the reasons for the decisions there, to read when changing one.

**The names a site hands in (`namePut`, `nameKept`, `nameUnkeep`, `keys`, `peerAddresses`) ask the person nothing, on purpose.** The record is the key holder's own and the browser signs
nothing and holds no key, so a put can only replace a record with one the same key signed; the node already refuses a lower sequence. What a put does put on the network is what the
`address` grant's words say, which is the person's yes. The one gate is the switch for announcing (checked first, counted as `paused`), then the shape of the name and the record, then the
node ([`name-keeping.ts`](name-keeping.ts)).

**None of them needs a relay, a port or the person's first yes to publishing a folder, on purpose.** A put only dials out, so a site that signs its own records has no reason to wait for a way to be
reached or for a yes: it can put and keep a name before it has published anything, on a node that advertises the words of a put. `keyCreate` needs a way no more than they do, since the node keeps its keys on every
start and a key is only made; `namePublish` needs one only for a folder that is not announced yet, because naming it is the first word of it on the network and goes through the same check and yes as `provide`, and a
folder already announced has one. `provide` needs a way, as before. What a node that was not started to publish lacks (the announce routes and where it can be dialled) is asked of it and refused plainly,
never assumed; a node that cannot announce yet is not a failure of `peerAddresses`: it answers none, and it announces no root, which `namePublish` reads as "not announced".

**`peerAddresses` answers only a caller that announces a folder now, and only while the node is reached, on purpose.** The peer id is one identifier every site would read, and the addresses
are this computer's public internet address. A caller that announces a folder has already put both in front of every peer that looks the folder up, so telling it adds nothing; telling a
caller that announces nothing would hand every site a stable identifier of the person for nothing. Only public and relay addresses are passed on, at most sixteen of at most 512 characters.
The report counts the call by outcome in fixed words and never carries an address, a peer or a name.

**What a site keeps is saved in the profile, and a Delete of the site lets it go.** A name kept with `every` is a wish of the site, so it must outlive a restart: the host reports the book
whenever it changes ([`kept-names-store.ts`](kept-names-store.ts) saves it in `ipfs-kept-names.json`, by the rules of [`publishing-record.ts`](publishing-record.ts)) and starts from it. The
publishing hold counts the names, so the node stays up while any is kept. The book is keyed by the site's key scope and not by its cache partition, so Clear cached data keeps the names and a
Delete (which deletes the keys) lets them go, as it does the keys.
