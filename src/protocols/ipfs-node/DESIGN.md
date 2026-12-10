# `src/protocols/ipfs-node/`: why it is as it is

The README is the map; this holds the reasons for decisions the README does not carry.

**A site keeps 512 MiB and the node's store is 8 GiB, on purpose.** The pins of all sites together may hold half the store, so one site's cap is an eighth of that budget and no one site can take
it from the rest. A larger folder than one import's 32 MiB comes in parts, and the node's own cap on what a site keeps in all is what bounds them. The store cap is the disk the node may take of the person's computer:
provisional, to be settled by measuring what a person's pins need; a different budget moves the site's cap with it.

**[`dialable-addresses.ts`](dialable-addresses.ts) passes on only the addresses a peer can dial, on purpose.** The node lists every address it listens on, loopback and private ones included, which say
nothing to a peer and would tell a page how the computer is networked. What is kept is the public ones and the relay ones, at most sixteen of at most 512 characters, each naming the node's peer id, so a
page is never handed a list of the node's choosing without limit.

**Every start of a build that seals keys is given its key argument, publishing or not, on purpose.** The routes that make, list and use a key (`/orivon/ipns/keys`, `/orivon/ipns/publish`), put and keep a
record somebody else signed (`/orivon/ipns/put`, `/orivon/ipns/kept`), say who provides a content id (`/orivon/providers/<cid>`) and report the node's state (`/orivon/publishing`) need no listener and no way to be
reached, and the pinned build answers them on a start without `--publish`; a lookup of a name's record answers 404 only when the lookup finished (`ipns-not-found-checked`). So a site that makes a key, lists
its keys or puts a name before the person has said yes to publishing is answered by a node that already holds its keys, and the key it made is the one a later start opens, publishing or not, when the secret store
keeps the secret. `keyedStartOf` in [`config.ts`](../../packages/ipfs/node/config.ts) decides it from the manifest's `sealed-keys` and the person's announce switch, and `startSecretOf` in [`secret.ts`](../../packages/ipfs/node/secret.ts) asks
the keyring by the same function, so the two cannot disagree. The cost is that the system's secret store is asked at the node's first start, not at the first publish; a start with announcing switched off is
given no key argument and asks nothing.

**The words the node advertises depend on the start, and the host reads them before each request.** A start without `--publish` advertises `add`, `pin`, `car`, `ipns`, `sealed-keys`, `providers`, `ipns-put`,
`ipns-not-found-checked`, `ipns-put-once`, `ipns-put-background`, `ipns-lifetime` and `ipns-publish-background`; `--publish` adds `provide` and `addresses`, and `--punch-port` adds `punch`. The routes that announce a root, list what is
announced and say where the node can be dialled stay on a start with `--publish`, which is a start with a way to be reached and the person's yes. The node's page reads `x-orivon-node-features` before
each publish request (`prepare` in [`../../packages/ipfs/node/keep.ts`](../../packages/ipfs/node/keep.ts)) and the verifier host does before it lists pins ([`../verifier-host/ipfs-keep.ts`](../verifier-host/ipfs-keep.ts)); each answers `unavailable` for one whose words are missing, so a call that needs an announce and reaches
a node started without `--publish` is `unavailable` with no request made.

**The lock directory is taken away at each start, on purpose.** SQLite locks the block store with a directory, `blocks.db.lock`, beside it, and the node holds the store exclusively for its whole run, so the directory is made when the store opens and removed only when the node closes it. A node that ends without closing the store (a kill, a quit, the tunnel setting changing under it) always leaves the directory, after which every start fails with "database is locked". `prepareDataDir` removes it at each start, which is safe because the supervisor starts the next process only after the last has exited; the keys file's lock is removed the same way. The store's files are `blocks.db`, a `blocks.db-journal` that is empty between writes and that lock.

**A pin waits out a slow block and ends a stalled one.** `POST /orivon/pin/<cid>` asks again, with a growing wait, for a block that does not arrive, eight blocks in flight in one queue, so a block that a Bitswap shortcut gave up on does not end the pin; a peer that sent forged or oversize bytes is kept out for 10 minutes. The pin ends when no block has landed for 30 s (504 with the count of blocks fetched and the block it could not fetch, or 404 "no provider" when none arrived at all), and at 600 s whatever lands. A fault of the node's own, its store or an address it was given, answers 500 at once; content under a hash the node cannot check (any but sha2-256), or a block it cannot follow, answers 400 at once; a second pin while one runs answers 429; a client that hangs up frees the pin's turn. The host tells a page the 404 and the 504 as content the node could not fetch in time, and the 500, the 429 and the 400 each in words of their own ([`../verifier-host/keep-words.ts`](../verifier-host/keep-words.ts)).
