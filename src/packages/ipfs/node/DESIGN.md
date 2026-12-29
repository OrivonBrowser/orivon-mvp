# Design notes: `src/packages/ipfs/node/`

## Copies of kept folders a site opens

`previewOpen(cid)` of `IPFS_0_2` and `IPFS_0_3` is answered here, by [`kept-copies.ts`](kept-copies.ts), and nowhere else: it answers the address of a copy of a folder the site keeps, and the site opens the address as it opens any
address. The package's protocol row serves the address from the node on this computer ([`../integration/kept-address.ts`](../integration/kept-address.ts) names the address and the copy's space).

**What a copy is.** The root must be in the caller's own pins (`pins` of the caller's space), else the call is `invalid` and the node was asked nothing else. The page then reads the folder from that root with `block(space, cid, network false)`
in the caller's space, inside a hold of that space (`Keeps.hold`, the same book of turns the pins use): a pin of that space is not let go of while its blocks are read, because a read of a block the node had let go of may ask peers for it, and
that would tell them the content id of a folder nobody announced. The blocks are written as one CAR, bounded to 32 MiB (`MAX_IMPORT_BYTES`) and 8,192 blocks (*provisional*: no measurement stands behind the second), root first. A folder past either is `limit`
and nothing is imported. The CAR is imported into the copy's space, the SHA-256 of a fixed prefix and a random name of 128 bits: a space no site's stamp is, which only the name reaches. The copy is never pinned by its content id (a pin in a space
that lacks the blocks would fetch them from peers) and is in no list of what the node announces.

**What is kept in order to let it go.** The copy's space is written to the page's own durable list before the import (`KEPT_COPIES`, the same list type as the spaces the page keeps in), and struck out once the node has let go of the copy. A copy
is let go of when the site unpins its root (`provided.ts` tells the book after the node has let the pin go), when the browser retires the space it was made from or clears the cache (`forget.ts`), when it is the oldest past two for one space or
eight in all (*provisional*; a site is never told it has too many, because the page never learns that a tab closed), and at the page's start, for every listed space, before any copy is made. A let-go the node could not be asked for leaves the line, and
is made again at the next health check that passes.

**What the page tells the report.** Counts and closed words only (`../publish-report.ts`): the copies asked for by how the call ended (`previews`), the copies let go of by why (`copies`: `unpinned`, `retired`, `cleared`, `evicted`, `restart`) and
how many are held now (`holds.copies`). No content id, name or space.

**Left out, and why.** A core door or function that shows a handed folder (core would hold what only this integration knows); the node's GUI page (it draws in the node's own session, so a site's scripts run there would hold the node's storage);
`ipfs://<cid>` as it is (the tab's space is the tab's origin's, so the node would ask peers for an unannounced folder); an address that carries the site's space stamp, and one shared preview space (one site's address would reach another's
files); a record in the node mapping a name to a site's stamp and root (the row would hold another space's stamp, and a read after an unpin could make the node fetch what it let go of).

## What the page answers for is on the disk

The list of spaces it keeps in and the list of retired spaces still to be let go of are in the page's IndexedDB, written with a strict commit ([`durable-list.ts`](durable-list.ts)): a keep is asked of the node, and the browser is told a retirement was received, only once the list is committed, because the page's `localStorage` commits after `setItem` returns and a quit between the two would lose the list. A list that cannot be read is neither written over nor taken for an empty one: keeps are refused and a retirement is not acknowledged until it can be.

## How many of a page's reads run at once

A page's read passes each of these, from the page to the node. The last column is what one site has in flight and what all sites together have.

| Where | Holds | Site / computer |
|---|---|---|
| Broker, `orivon.use` (`USE_LIMITS.inFlightPerCode`) | calls of one code of one site; over it `limit` at once | 16 per code / none |
| Router (`heldLimit`), rate bucket (`rate-buckets.ts`) | the same count; 64 calls at once, 8 a second more, over it `limit` | 16 per code / none |
| Host channel (`MAX_IN_FLIGHT`, `placesFor`, and the `atOnce` the page gives with its codes: `CALLS_AT_ONCE`, [`provided.ts`](provided.ts)) | calls to the node's page, those of a page the person opened apart; over it `limit` at once, past the window held in main | none / 56, 48 handed to the page |
| File reads by content id and name (`MountGate`, [`read.ts`](read.ts)) | finding the content; no turn in `TURN_WAIT_MS` (10 s) is `limit` | 16 / 32 |
| Block and record reads ([`named-reads.ts`](named-reads.ts)) | a second `MountGate`, same wait; lookups of providers: 1 and 2, refused at once | 8 / 16 |
| The gatherer's pool ([`node-reader.ts`](node-reader.ts)) | blocks of the files being read | 16 / 32 |
| The node's request places (`NODE_REQUEST_PLACES`, [`config.ts`](config.ts)) | every request to the node, 30 s to get one | none / 108: the website's reads 48, the pool 32, named 16, read-back 12 |

The page tells the browser it answers 48 calls side by side because that is what the two gates let run at once, 32 file reads and 16 block and record reads: with a smaller number a read that
has a place would wait in main while its deadline runs, and a larger one would only move the wait from main into the page.

A website the person opened is read through its own reader and pool, not through these gates, so a page's reads never take its places; the node's places are the sum of both, held by
`tests/read-limits.test.ts`.

## The component's arguments, wire and files

**It reads, and keeps what a site asks it to keep, in that site's partition, and announces a kept folder only after the person's yes.** The node serves what it has
found and keeps the blocks it fetched in one SQLite database in its data directory. When a site asks (`IPFS_0_1`
`add` and `pin`, through the IPFS package's node page), it also adds bytes as a UnixFS file and pins a DAG against eviction, in that
site's partition only. It does not serve other peers or provide content to the network, and an added or pinned block is
announced to no one, until a site's announce has passed the checks of the node's page (see Publishing below): it opens connections out and listens only on loopback (its page's grants).

**Add and pin are a feature of the build, not of the source.** The pinned build is the public `orivon-ipfs-node` repository's
branch `parity-node-7` at `881c3bf` (its fetching side is a circuit relay client that keeps the relay address of a provider's record; the branch is not yet in that repository's `main`, so the pin is a local build: provisional). The manifest names what the pinned build can do
(`features`: `add`, `pin`, `car`, `publish`, `sealed-keys` and `punch`), and `featureOptions` hands that to the kind, which passes `--store-cap-bytes`
(`STORE_CAP_BYTES`, 8 GiB) and `--pin-cap-bytes` (`PIN_CAP_BYTES`, 512 MiB) only when `pin` is named: a node built without pinning refuses
flags it does not know. The pins of all sites together may hold half the store, so one site's cap is an eighth of that
budget and no one site can take it from the rest. The node's page, which makes a site's keeps, does not trust the manifest for this: it reads
`x-orivon-node-features` on the node's `/health` before each add or pin and answers `unavailable` when the node lacks it
([`keep.ts`](keep.ts)).

**Publishing is a feature of the build and needs a way to be reached.** There are three, and the person needs none of them set up first. The first is a port:
the node's page holds a `tcp.router` grant, asks the router to forward one port at each start and hands the kind the option `publishPort` (1024 to 65535, chosen once per profile) ([`README.md`](README.md)). The second is
the package's relay, one libp2p address, `/ip4|ip6|dns4|dns6/<host>/tcp/<port>/p2p/<relay id>`, with no default: Orivon names none, so a relay is
a way in only if the person chose it. The third is a hole punched in the router, for a router that maps no port: the node dials from one port the host chose (`punchPort`) and listens nowhere, and finds the introducers it needs among the public relays it
meets, so the person names and pays nobody; it sends the agent string it always has. The order is the router's mapping, then punching, then listening: a node that says punching cannot work
(`symmetric-nat` or `no-public-relay`) is started again to listen on `publishPort` with no `publishPunch`, as a build that cannot punch is, so a port forwarded by hand still serves ([`README.md`](README.md)). With no way at all, nothing is announced and a site that asks is told `unavailable`.
[`relay.ts`](relay.ts) checks the address by the node's own rules plus the host's (a public address, over TCP), because a node that refuses its
arguments does not start and so does not read either. `nodeArguments` passes `--publish`, then `--p2p-port <port>` when the router mapped the port, or `--punch-port <port>` when it mapped none (main marks that start with the option `publishPunch`) and the build declares
`punch`, and `--relay <address>` when there is a relay, only when the node advertises `publish` and `sealed-keys` among its features and there is at least one of the ways
(`publishPlanOf` in [`config.ts`](config.ts)). The two port flags are never given together, which the node refuses; a node that follows a tunnel is given neither, because it listens and punches nowhere,
and a build that does not declare `punch` is given `--p2p-port` as before. A relay the person names counts toward the node's two relay reservations. A build without both features
is started as before, because a build that does not seal would keep the keys in plain. The pinned build declares both. The manifest's words are Orivon's own and say which flags a build is given
(`publish` for `--publish`, `sealed-keys`, `punch` for `--punch-port`); the node's header says which requests it answers (`provide`, `ipns`, `sealed-keys`, `relay`, `punch`). The two lists are
not compared in code: both come from the pinned build, so a manifest that names `punch` is a build that accepts `--punch-port`, and the unit test of the manifest pins the list. The node's page reads `x-orivon-node-features` for `provide` (a root), and for `ipns` and `sealed-keys` (a key) before each announce or name and answers
`unavailable` when the running node lacks it (`packages/ipfs/node/publish.ts`). The node announces
a root and the blocks under it (`/orivon/provide/<cid>`), stops announcing one, lists what a partition announces (`/orivon/provided`; each root may carry `origins`, the addresses it can be fetched from, which a pinning service is handed as a hint; the node of this build does not send them yet), makes
and lists a site's IPNS keys (`/orivon/ipns/keys`) and signs and publishes a record (`/orivon/ipns/publish`): a root is checked in one site's
partition and a key in the site's key scope (below), and a root or key of another site is refused as one never made.

**A node's keys are sealed, kept apart from the cache, and in a scope that clearing the cache does not change.** The node keeps its
IPNS keys and its own identity in `keys.db` beside `blocks.db`, each sealed under a secret main hands it at the start as `--key-secret <hex>` (32 to 128
hexadecimal characters; `KEY_SECRET` in [`config.ts`](config.ts)), or as `--keys-in-memory` when the secret would live for this run only: a start that keeps keys
takes exactly one of the two, and every start of a build that names `sealed-keys` is one unless announcing is off (`keyedStartOf`). `nodeArguments` chooses by `LocalNodeConfig.secret.kept`, which the page sets from the secret its integration seals
(`secrets`) and keeps sealed in its strict storage, committed before the node is started with it ([`secret.ts`](secret.ts)); the secret reaches the arguments of
this start and nowhere else. The key routes need a second header, `x-orivon-keys`
(`KEYS_HEADER`): a scope of 1 to 128 characters of `[A-Za-z0-9_-]` that the verifier host makes from the unhashed name of the site's partition at
generation 0 and a salt of its own ([`../../../protocols/verifier-host/partition-key.ts`](../../../protocols/verifier-host/partition-key.ts) `keyScopeOf`), because the partition's key changes with every clear
of cached data and every Delete. The key file's lock directory is removed at each start like the cache's (`prepareDataDir`). A key file the secret does not open is
left as it is and every key route answers `503 {"error":"keys-locked"}`; `GET /orivon/publishing` says `sealed`, `memory` or `locked`, with counts of what the
node holds and of its republishes, and no key, content id or name. Clearing cached data deletes `blocks.db` and its side files and no file of the keys
(the page's own files). Announcing is the browser's own act, taken after a check and a yes
that no page can skip, so the routes are reached only through the node's page.

**A node that publishes is held running, and the person's switch for it is an option.** Records the node announced are held by other peers for 48 hours at most,
so the node renews them only while it runs: a root is announced again every 12 hours and a name's record every 4. The node's page holds the node running for as long as
the node says it keeps a published root or name (`packages/ipfs/node/`), which costs about 180 MiB received a day for one
published site, nearly all of it the hourly refresh of the routing table. Announcing reaches the kind as the option `keepAnnounced` (`keepAnnouncedOptions` in
[`relay.ts`](relay.ts)), present as `0` only when the person turned it off: `publishPlanOf` then answers no plan, so the node is started without `--publish`, `--p2p-port`, `--relay` and a key
argument, and the page does not ask the keyring. Nothing is deleted by it: `keys.db`, the pins and the announce records stay, and the next start with the option absent
announces and renews them again.
A component that ends by itself while the node is to stay up, or while connections wait, is run again with no new connection, after a pause that doubles up to ten minutes while it keeps ending or failing to start.

**A publishing node may dial from one port the browser chose.** The option `punchPort` (`punchPortOptions` in [`protocol.ts`](protocol.ts)) carries it, set by main for a
publishing session beside `publishPort` and read through `punchSourcePort` in [`config.ts`](config.ts) only for a start that punches (`publishPunch`, a build that declares `punch`): a start that
listens, with announcing off, or that follows a tunnel has none, and a port equal to the listen port is none. A page's net names no source port, so a dial leaves from a port the system picks whatever the node is told;
`nodeArguments` names it (`--punch-port`) for a start that punches and for no other, so a node that listens dials from the system's ports.

**A folder comes in as one CAR, and the node keeps it only if it is the whole DAG.** When a site imports a folder (`IPFS_0_2`
`importBegin`, `importChunk` and `importEnd`), the node's page keeps the chunks until every declared byte is here, checks that the header names one root
and posts the CAR whole to the node's `/orivon/import`. The node reads the CAR, checks every block against its content id,
walks the DAG from the root and refuses a CAR that lacks a block the root reaches, carries one it does not reach, names no root or several,
or holds a block that is neither raw nor dag-pb; it counts what the import adds against the site's cap and the shared budget before it stores anything, and pins the DAG
in the site's partition. A node built without the import does not advertise `car`, and the host answers `unavailable` without sending it the CAR.
Main keeps a line of the report for an import that began, finished, was dropped or was refused, with sizes and reasons and never a content id, a path or the id the page chose.

**The person's choice is an argument.** The lookup service setting decides the routing mode, which main hands
the kind in the config's `options` (`routingOptions`). `auto` asks two delegated lookup services
(`DELEGATED_ROUTERS` in [`config.ts`](config.ts), one comma list the node races and fails over across) and the
IPFS network at the same time and uses the first answer, so the services learn which content is looked up; the
content is still checked. Two, so that one failing does not stop the other. `light-dht` asks the network only and names
no service. An option that is missing or unknown means `light-dht`, the mode that tells no service anything. A change of the setting stops the node, and its next
start has the new argument.

**A site's reads, and the connections they leave open.** The node keeps its HTTP connections: a host that speaks HTTP/2
gets one that every request shares, any other up to 16 idle ones, at most 48 idle in all, each dropped after 60 seconds
unused. The HTTP providers that served a partition's blocks are asked first for its next blocks, without a lookup (up to
four a site, forgotten after ten minutes unused, never shared between partitions). So such a server is asked for blocks
it never announced, and learns which blocks the site reads, in what order and when, from this computer's address; the
lookup services, in return, see fewer of the site's content ids. In `auto`, a node also connects to each lookup service
as it starts, before anything is looked up: a name lookup, TCP and TLS, with no content id and no name sent, so whoever
sees the network sees that a node started and which services it is set to ask. Blocks fetched and cache rows are
committed in batches, so a node that is killed loses at most the last 16 MiB or 5 seconds of them.

**Many blocks of one peer.** A block is asked for over Bitswap on a stream of its own, on the one connection the node keeps to a peer, and any number of them are open side by side. The want
leaves with the stream's first bytes, so a block costs a round trip and a site's blocks wait for the line and not for each other. The node asks the peers that served it lately while it looks
the block up; when the lookup names nobody else the want that is out stays as it is, and when it names others they are asked once the first have sent nothing for 0.1 s, or after 2 s. A peer
is given up for silence, not for being late with one block while it sends others, so a slow line carries each block once. It opens no second connection to a peer to win speed.

**Name resolution.** Every name the node dials is the browser's to resolve, through the host's name lookup: that of a server its HTTP client asks (a lookup service,
DNS-over-HTTPS, an HTTP provider) and those in peers' addresses (`/dns`, `/dns4`, `/dns6`). A direct node's names go to Chromium's resolver (`../../../main/privacy/chromium-resolver.ts`), where the Secure DNS setting decides whether that is DNS-over-HTTPS; a node on a route with no resolver of its own asks the DNS-over-HTTPS endpoints over it (`../../../main/route/node-dns.ts`), never this computer's. The host answers addresses alone, so the text records behind a `/dnsaddr` name
are asked of `cloudflare-dns.com` over HTTPS by the node, as a DNSLink is. It opens no port 53 and needs no datagram, so a network that lets no foreign name server through keeps it reading:
such a network costs it the peers known by a `/dnsaddr` name alone. It asks for the names of the peers every walk starts from only where those with a plain address were not reached or
found nobody. With the whole browser on a tunnel and nodes following it, all of this goes through the tunnel like its other streams.

**A provider behind a relay.** A provider whose only address is `<relay address>/p2p/<relay id>/p2p-circuit/p2p/<peer>`
can be fetched from: the node ranks it after every provider with a direct address, and reaches it through a circuit relay
v2. The relay is whichever one the provider's record names, so the node's dial to it goes through the same `connect` rule
as any peer's (the `connect` grant of the node's declaration): a public address, by TCP, through the tunnel when
the node follows it. To read, the node only dials through a relay: it holds no reservation on one. A node that publishes with a relay named
by the person holds a reservation on that one, and is reached through it (above). The relay sees this computer's address and the provider's, and how much is
sent, but not the content: the node and the provider encrypt the connection end to end, and every block is checked
against its CID in any case. A transfer through a relay is as fast as the relay lets it be. When the node asks a peer it
fetched from a moment ago for the next block, it waits 2 seconds for the answer, and 8 when every address of that peer
is a relay address: a provider whose idle connection has closed needs about 2.5 seconds to be reached again.

**How a provider is found.** The network side of a lookup (`light-dht`, and `auto` beside its services) walks the public
DHT on a swarm built for that one lookup and dropped after it. It asks 10 peers at a time and holds at most 64
connections and 32 dials in progress; a dial gets 5 seconds and a connection closes 5 seconds after its last request,
because most peers a walk meets never answer, and a walk that kept the ones that did would reach its own limits before
the peers nearest the key. A provider behind a relay is in no peer's routing table, so the only address of it is the one in
the record a peer returned for it: the walk keeps that address, which is what lets the node reach the provider through its
relay. The walk ends 250 milliseconds after the first provider it has an address for. These numbers are the node's own
defaults; its `ORIVON_IPFS_DHT_*` variables replace them for a measurement and Orivon sets none of them. A walk outlives
the request that started it for up to 15 seconds, and walks running together take their TCP dials from one budget of 192.

**Ready means the health endpoint answers.** The node reports `listening` and `ready` together when
`GET /health` first answers (as soon as its listener is up; lookups happen on first use): it holds no peer set
to count, so there is nothing to wait for beyond that.

**What it opens.** Outbound TCP only (peers, a relay a provider's record names, the lookup services, HTTP providers, DNS-over-HTTPS),
one TCP listener on its loopback address, and while it publishes through the router's port a second one on every interface, on that port alone
(no other port is granted), no UDP in this build (WASI has no QUIC, and names are the host's), and in its
data directory only `blocks.db` with its
`-journal` file (SQLite, the block store capped inside the node: 8 GiB for a node that can pin, which is the one Orivon ships, and the node's 256 MiB default otherwise), and `keys.db` with its journal when it keeps keys. Its own bounds on connections: at most 64
connections and 32 dials in progress for each lookup's walk, up to 16 connections to the providers it fetches from and 16
HTTP provider reads at once. Every lookup walks on a swarm of its own, so the 300 sockets that `MAX_SOCKETS` allows the node
are what bounds all of them together. The limits of [`../../../protocols/local-node/node-net-policy.ts`](../../../protocols/local-node/node-net-policy.ts) suffice as they are. SQLite locks the database with a directory
`blocks.db.lock` beside it, which the node holds for its whole run, so a node that ends without closing its store always leaves it;
`prepareDataDir` takes it away at each start (see the reasons below).

**The store is keyed by partition.** The verifier sends `x-orivon-partition` (`PARTITION_HEADER`) on every read:
`base64url(sha256(salt || partition))`, 43 characters, with a per-profile random salt that only the verifier host
holds. The node keeps its blocks, hot cache and in-flight fetches by (partition, CID), so its database holds no
origin in plain text, and one site's reads are never another's hits. A read with no header is served from the
network and kept nowhere. Clearing cached data or all history stops the node, deletes `blocks.db`, its journal,
`-wal` and `-shm` (never `keys.db`), and replaces the salt.

**Residual.** The API is a loopback HTTP server, but main cancels every request from any page to its port
([`../../../main/sessions/local-node-port-gate.ts`](../../../main/sessions/local-node-port-gate.ts)), so no page can time
it. What stays shared is the node's short-lived provider and peer caches and its in-flight lookups, across sites,
for minutes, as a gateway's edge cache is.

**Test seams.** `ORIVON_IPFS_NODE_LIVE=1` runs the real node, including an add, a pin and a read-back after a restart
([`src/packages/ipfs/e2e/e2e-ipfs-node-live.test.ts`](../e2e/e2e-ipfs-node-live.test.ts), never in CI).

## Why the node's arguments are as they are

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
keeps the secret. `keyedStartOf` in [`config.ts`](config.ts) decides it from the manifest's `sealed-keys` and the person's announce switch, and `startSecretOf` in [`secret.ts`](secret.ts) asks
the keyring by the same function, so the two cannot disagree. The cost is that the system's secret store is asked at the node's first start, not at the first publish; a start with announcing switched off is
given no key argument and asks nothing.

**The words the node advertises depend on the start, and the host reads them before each request.** A start without `--publish` advertises `add`, `pin`, `car`, `ipns`, `sealed-keys`, `providers`, `ipns-put`,
`ipns-not-found-checked`, `ipns-put-once`, `ipns-put-background`, `ipns-lifetime` and `ipns-publish-background`; `--publish` adds `provide` and `addresses`, and `--punch-port` adds `punch`. The routes that announce a root, list what is
announced and say where the node can be dialled stay on a start with `--publish`, which is a start with a way to be reached and the person's yes. The node's page reads `x-orivon-node-features` before
each publish request and each keep (`prepare` in [`keep.ts`](keep.ts)); it answers `unavailable` for one whose words are missing, so a call that needs an announce and reaches
a node started without `--publish` is `unavailable` with no request made.

**A name's lifetime is sent to the node only when the page asked for one, on purpose.** A node that does not make a record valid for a lifetime ignores the field and makes its own, so the page asks for it only from a node that advertises `ipns-lifetime`, and checks the end the node answers: a record that ends sooner than asked is an unexpected answer, not a name that lasts as long as the page was told. Five minutes of slack are allowed for the time the node takes to answer.

**The lock directory is taken away at each start, on purpose.** SQLite locks the block store with a directory, `blocks.db.lock`, beside it, and the node holds the store exclusively for its whole run, so the directory is made when the store opens and removed only when the node closes it. A node that ends without closing the store (a kill, a quit, the tunnel setting changing under it) always leaves the directory, after which every start fails with "database is locked". `prepareDataDir` removes it at each start, which is safe because the supervisor starts the next process only after the last has exited; the keys file's lock is removed the same way. The store's files are `blocks.db`, a `blocks.db-journal` that is empty between writes and that lock.

**A pin waits out a slow block and ends a stalled one.** `POST /orivon/pin/<cid>` asks again, with a growing wait, for a block that does not arrive, eight blocks in flight in one queue, so a block that a Bitswap shortcut gave up on does not end the pin; a peer that sent forged or oversize bytes is kept out for 10 minutes. The pin ends when no block has landed for 30 s (504 with the count of blocks fetched and the block it could not fetch, or 404 "no provider" when none arrived at all), and at 600 s whatever lands. A fault of the node's own, its store or an address it was given, answers 500 at once; content under a hash the node cannot check (any but sha2-256), or a block it cannot follow, answers 400 at once; a second pin while one runs answers 429; a client that hangs up frees the pin's turn. The node's page tells a site the 404 and the 504 as content the node could not fetch in time, and the 500, the 429 and the 400 each in words of their own ([`../integration/keep-words.ts`](../integration/keep-words.ts)).

## Trusted roots and a network with only IPv6

The node checks certificates against the list compiled into it. Where an antivirus or a company proxy inspects HTTPS, every
certificate chains to a root only the operating system holds. A page has no system store, so the browser lends this page's host
the system's extra roots (`../extra-roots-offer.ts`) and the page writes them to `extra-roots.pem` beside its database before
each start; with none, no file stays from an earlier run.

The node's dials and datagrams to bare IPv4 addresses are written inside the translator's prefix by the broker, for a
network node only (`src/broker/adapters/node-nat64.ts`): an app's own socket is never rewritten.

## A start

**How long it took** is one line in the page's console, `[ipfs-node] started in N ms: ...` (`start-table.ts`): whole milliseconds for each step, and no address, key or path. Steps run side by side, so they add up to more than the total.

**The files are on their way while the options are asked.** The secret, the clock, the router, the routing choice, the extra roots and the component's files do not depend on each other, so they are asked at once. Only the port is in an order: the person's earlier choice is read, then the port settled, then the options read.

**What was compiled is kept for the life of the page.** A node stopped for being idle, or started again for a changed setting, instantiates the modules it has, so it reads, hashes and compiles nothing. The price is that the compiled modules stay in the page's memory while the node is stopped. A preparation that failed is forgotten, so the next start reads again.

**The modules are compiled from whole bytes, not streamed.** `compileStreaming` keeps compiled code between runs only for a response Chromium caches, and the page's files are not served as cacheable, so a later run compiles again either way.

**Storage that holds a node's files is that node's** ([ADR-0298](../../../../docs/decisions/ADR-0298-a-node-runs-beside-an-earlier-one-that-cannot-move-in.md)). The node runs on them and the earlier one stays in the profile, which the report says: a node left down for an earlier one that can never move in opens nothing, at any later start. A file another program holds is asked for again for 45 seconds before the page says it could not.

**Once the page has sent its word, an earlier node's copy is never deleted** ([`import-offered.ts`](import-offered.ts)). The browser answers several offers under one word and may have let go of some of them when it answers with an error, so the copy stays with its mark: it is copied afresh where the files are offered again, and is what the node runs on where they are not. The first start that is offered no node takes the mark away, so nothing offered later is written over a node that has run.

**The relay and the announcing switch are arguments** ([`start-settings.ts`](start-settings.ts)). Each start takes the relay the person named and, with Keep published sites announced off, the option that stops publishing and leaves the keys out. A node that runs is started again when either is changed on the package's page, and one that announces nothing is stopped when idle like any other.

**Only the node is asked** ([`node-port.ts`](node-port.ts)). A request to the node's endpoint goes out only while this page holds the port: a program that listened there first is not the node, and is sent no file, space or name. The node does not prove itself to the page, so holding the port is what the page tells it by.
