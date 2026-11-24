# `src/protocols/ipfs-node/`: Orivon's own IPFS node

**What lives here.** What makes the shared local-node host ([`../local-node/`](../local-node/)) an IPFS
node (Rust, `wasm32-wasip2`, transpiled by jco): [`kind.ts`](kind.ts) is its `NodeKind`,
[`config.ts`](config.ts) builds its arguments, [`readiness.ts`](readiness.ts) polls its `/health`, and
[`protocol.ts`](protocol.ts) is its name, the routing choice and the state main and the verifier host exchange
about it. The node serves the trustless gateway API (`/ipfs/<cid>?format=raw`, `/ipns/<key>?format=ipns-record`)
on a loopback port; the IPFS protocol ([`../ipfs/`](../ipfs/)) reads blocks and IPNS records from that
endpoint and checks every one of them itself, so nothing here is trusted for content, only for availability,
as a public gateway is. Everything that does not depend on IPFS (the process, the confined network and files,
the pinned-file check, the start, the idle stop and the backoff) is shared: see the local-node README.

**Durable.** Every file here takes what it needs as arguments and runs under plain vitest; the process it runs
in ([`../local-node/`](../local-node/)) is the part tied to Electron. The main process's side is
[`../../main/verifier/`](../../main/verifier/) (`ipfs-node-subsystem.ts`).

**What it depends on.** [`../local-node/`](../local-node/) (the kind interface and the protocol types).

**What it must never import.** `electron`, and [`src/main/`](../../main/) beyond types.

**Owner stream.** `ens-ipfs`.

## Design notes

**It reads, and keeps what a site asks it to keep, in that site's partition, and announces a kept folder only after the person's yes.** The node serves what it has
found and keeps the blocks it fetched in one SQLite database in its data directory. When a site asks (`IPFS_0_1`
`add` and `pin`, through the verifier host), it also adds bytes as a UnixFS file and pins a DAG against eviction, in that
site's partition only. It does not serve other peers or provide content to the network, and an added or pinned block is
announced to no one, until a site's announce has passed the checks of [`src/main/announce/`](../../main/announce/README.md) (see Publishing below): it opens connections out and listens only on loopback ([`../local-node/node-net.ts`](../local-node/node-net.ts)).

**Add and pin are a feature of the build, not of the source.** The pinned build is the public `orivon-ipfs-node` repository's
branch `parity-node` at `191e138` (its fetching side is a circuit relay client that keeps the relay address of a provider's record; it adds, pins, imports a CAR whole or in parts, publishes with sealed keys for a lifetime a caller names, punches holes, and on every start answers the routes that make and list keys, put a record somebody else signed, keep it, say who provides a content id and say that a name has no record only when it looked; the branch is not yet in that repository's `main`; provisional: the pin is a local build until it is). The manifest names what the pinned build can do
(`features`: `add`, `pin`, `car`, `publish`, `sealed-keys` and `punch`), and `featureOptions` hands that to the kind, which passes `--store-cap-bytes`
(`STORE_CAP_BYTES`, 8 GiB) and `--pin-cap-bytes` (`PIN_CAP_BYTES`, 512 MiB) only when `pin` is named: a node built without pinning refuses
flags it does not know. The pins of all sites together may hold half the store, so one site's cap is an eighth of that
budget and no one site can take it from the rest. The verifier
host does not trust the manifest for this. It reads `x-orivon-node-features` on the node's `/health` before each add or
pin and answers `unavailable` when the running node does not advertise it ([`../verifier-host/ipfs-keep.ts`](../verifier-host/ipfs-keep.ts)).

**Publishing is a feature of the build and needs a way to be reached.** There are three, and the person needs none of them set up first. The first is a port:
`web3.ipfsOpenPort` is on by default, and once the person has said yes to publishing, main hands the kind the option `publishPort` (a whole number from 1024
to 65535, chosen once per profile) and asks the router to forward it ([`../../main/network/`](../../main/network/README.md)). The second is
`web3.ipfsPublishRelay`, one libp2p address, `/ip4|ip6|dns4|dns6/<host>/tcp/<port>/p2p/<relay id>`, with no default: Orivon names none, so a relay is
a way in only if the person chose it. The third is a hole punched in the router, for a router that maps no port: the node dials from one port the host chose (`punchPort`) and listens nowhere, and finds the introducers it needs among the public relays it
meets, so the person names and pays nobody; it sends the agent string it always has. The order is the router's mapping, then punching, then listening: a node that says punching cannot work
(`symmetric-nat` or `no-public-relay`) is started again to listen on `publishPort` with no `publishPunch`, as a build that cannot punch is, so a port forwarded by hand still serves ([`../../main/verifier/README.md`](../../main/verifier/README.md)). With no way at all, nothing is announced and a site that asks is told `unavailable`.
[`relay.ts`](relay.ts) checks the address by the node's own rules plus the host's (a public address, over TCP), because a node that refuses its
arguments does not start and so does not read either. `nodeArguments` passes `--publish`, then `--p2p-port <port>` when the router mapped the port, or `--punch-port <port>` when it mapped none (main marks that start with the option `publishPunch`) and the build declares
`punch`, and `--relay <address>` when there is a relay, only when the node advertises `publish` and `sealed-keys` among its features and there is at least one of the ways
(`publishPlanOf` in [`config.ts`](config.ts)). The two port flags are never given together, which the node refuses; a node that follows a tunnel is given neither, because it listens and punches nowhere,
and a build that does not declare `punch` is given `--p2p-port` as before. A relay the person names counts toward the node's two relay reservations. A build without both features
is started as before, because a build that does not seal would keep the keys in plain. The pinned build declares both. The manifest's words are Orivon's own and say which flags a build is given
(`publish` for `--publish`, `sealed-keys`, `punch` for `--punch-port`); the node's header says which requests it answers (`provide`, `ipns`, `sealed-keys`, `addresses`, `ipns-lifetime`, `providers`, `ipns-put`, `ipns-put-once`, `ipns-put-background`, `ipns-not-found-checked`, `relay`, `punch`). The two lists are
not compared in code: both come from the pinned build, so a manifest that names `punch` is a build that accepts `--punch-port`, and the unit test of the manifest pins the list. The verifier host reads `x-orivon-node-features` for `provide` (a root), and for `ipns` and `sealed-keys` (a key) before each announce or name and answers
`unavailable` when the running node lacks it ([`../verifier-host/ipfs-publish.ts`](../verifier-host/ipfs-publish.ts)). The node announces
a root and the blocks under it (`/orivon/provide/<cid>`), stops announcing one, lists what a partition announces (`/orivon/provided`; each root may carry `origins`, the addresses it can be fetched from, which a pinning service is handed as a hint; the node of this build does not send them yet), makes
and lists a site's IPNS keys (`/orivon/ipns/keys`) and signs and publishes a record (`/orivon/ipns/publish`): a root is checked in one site's
partition and a key in the site's key scope (below), and a root or key of another site is refused as one never made.

**A start without `--publish` still answers what only dials out.** The routes that make, list and use a key (`/orivon/ipns/keys`, `/orivon/ipns/publish`), put and keep a record somebody else signed
(`/orivon/ipns/put`, `/orivon/ipns/kept`), say who provides a content id (`/orivon/providers/<cid>`) and report the node's state (`/orivon/publishing`) need no listener and no way to be reached, so the pinned
build answers them on every start, and a lookup of a name's record answers 404 only when the lookup finished (`ipns-not-found-checked`). The routes that announce a root, list what is announced and say where
the node can be dialled (`provide`, `provided`, `addresses`) stay on a node started with `--publish`, which is a start with a way to be reached and the person's yes to publishing. The words the node
advertises differ with the start, and the host reads them from `x-orivon-node-features` before each request and answers `unavailable` for a request whose words are missing ([`../verifier-host/ipfs-publish.ts`](../verifier-host/ipfs-publish.ts), `ipfs-keep.ts`),
so a call that needs an announce and reaches a node started without `--publish` is `unavailable` with no request made.

**A node's keys are sealed, kept apart from the cache, and in a scope that clearing the cache does not change; every start of a build that seals them has them, publishing or not.** The node keeps its
IPNS keys and its own identity in `keys.db` beside `blocks.db`, each sealed under a secret main hands it at the start as `--key-secret <hex>` (32 to 128
hexadecimal characters; `KEY_SECRET` in [`config.ts`](config.ts)), or as `--keys-in-memory` when the secret would live for this run only: a node that keeps keys
takes exactly one of the two, and `nodeArguments` gives it to every start of a build that names `sealed-keys`, with `--publish` or without (`keyedStartOf`), because the key routes answer
on a node started without `--publish` too: a site that makes a key, lists its keys or names a folder before the person has said yes to publishing anything is answered, and the key it made is the one a later start opens, whether it publishes or not, when the secret store keeps the secret.
The start is not given it while the person has switched announcing off. `nodeArguments` chooses by `LocalNodeConfig.secret.kept`, which main sets from the credential vault
([`../../main/verifier/ipfs-node-subsystem.ts`](../../main/verifier/ipfs-node-subsystem.ts), `ipfs-node-key-launch.ts`); the secret reaches the arguments of
this start and nowhere else, and main asks the secret store for the starts that keep keys and no others (`ipfsNodeSecret` decides it by the same function, so the two cannot disagree), which is every start of the pinned build, so the first start of the node, not the first publish, is the first time the system's secret store is asked. The key routes need a second header, `x-orivon-keys`
(`KEYS_HEADER`): a scope of 1 to 128 characters of `[A-Za-z0-9_-]` that the verifier host makes from the unhashed name of the site's partition at
generation 0 and a salt of its own ([`../verifier-host/partition-key.ts`](../verifier-host/partition-key.ts) `keyScopeOf`), because the partition's key changes with every clear
of cached data and every Delete. The key file's lock directory is removed at each start like the cache's (`prepareDataDir`). A key file the secret does not open is
left as it is and every key route answers `503 {"error":"keys-locked"}`; `GET /orivon/publishing` says `sealed`, `memory` or `locked`, with counts of what the
node holds and of its republishes, and no key, content id or name. Clearing cached data deletes `blocks.db` and its side files and no file of the keys
(`IPFS_NODE_KEPT` in `ipfs-node-subsystem.ts`). Announcing is the browser's own act, taken after a check and a yes
that no page can skip, so the routes are reached only through [`src/main/announce/`](../../main/announce/README.md).

**A node that publishes is held running, and the person's switch for it is an option.** Records the node announced are held by other peers for 48 hours at most,
so the node renews them only while it runs: a root is announced again every 12 hours and a name's record every 4. The main process holds the node running for as long as
the node says it keeps a published root or name ([`../../main/announce/`](../../main/announce/README.md), `publishing-hold.ts`), which costs about 180 MiB received a day for one
published site, nearly all of it the hourly refresh of the routing table. `web3.ipfsKeepAnnounced` reaches the kind as the option `keepAnnounced` (`keepAnnouncedOptions` in
[`relay.ts`](relay.ts)), present as `0` only when the person turned it off: `publishPlanOf` then answers no plan, so the node is started without `--publish`, `--p2p-port`, `--relay` and a key
argument, and main does not ask the secret store. Nothing is deleted by it: `keys.db`, the pins and the announce records stay, and the next start with the option absent
announces and renews them again.

**A publishing node may dial from one port the browser chose.** The option `punchPort` (`punchPortOptions` in [`protocol.ts`](protocol.ts)) carries it, set by main for a
publishing session beside `publishPort` and read through `punchSourcePort` in [`config.ts`](config.ts) only for a start that punches (`publishPunch`, a build that declares `punch`): a start that
listens, with announcing off, or that follows a tunnel has none, and a port equal to the listen port is none. It reaches [`../local-node/node-net.ts`](../local-node/node-net.ts), which honours
it as the source port of a dial and as nothing else; `nodeArguments` names it (`--punch-port`) for a start that punches and for no other, so a node that listens dials from the system's ports.

**A folder comes in as one CAR, and the node keeps it only if it is the whole DAG.** When a site imports a folder (`IPFS_0_2`
`importBegin`, `importChunk` and `importEnd`), main keeps the chunks until every declared byte is here, checks that the header names one root
and hands the CAR to the verifier host, which posts it whole to the node's `/orivon/import`. The node reads the CAR, checks every block against its content id,
walks the DAG from the root and refuses a CAR that lacks a block the root reaches, carries one it does not reach, names no root or several,
or holds a block that is neither raw nor dag-pb; it counts what the import adds against the site's cap and the shared budget before it stores anything, and pins the DAG
in the site's partition. A node built without the import does not advertise `car`, and the host answers `unavailable` without sending it the CAR.
Main keeps a line of the report for an import that began, finished, was dropped or was refused, with sizes and reasons and never a content id, a path or the id the page chose.

**The person's choice is an argument.** `web3.ipfsLookupService` decides the routing mode, which main hands
the kind in the config's `options` (`routingOptions`). `auto` asks two delegated lookup services
(`DELEGATED_ROUTERS` in [`config.ts`](config.ts), one comma list the node races and fails over across) and the
IPFS network at the same time and uses the first answer, so the services learn which content is looked up; the
content is still checked. Two, so that one failing does not stop the other; the node resolves their names over
DNS-over-HTTPS first, so a resolver that hijacks DNS does not steer it at a server that is not theirs. `light-dht` asks the network only and names
no service. An option that is missing or unknown means `light-dht`, the mode that tells no service anything. A change of the setting stops the node, and its next
start has the new argument.

**Two ways to resolve a name.** An HTTP client in the node (a lookup service, DNS-over-HTTPS, an HTTP provider) resolves its
host through the host's name lookup, which asks DNS-over-HTTPS first (`../local-node/node-dns.ts`). The node's peer-to-peer
layers resolve the `/dns4`, `/dns6` and `/dnsaddr` names of peers themselves, over TCP to port 53 of `1.1.1.1` and `1.0.0.1`
(Cloudflare's resolvers, never this computer's own), so the host sees them as TCP connections to two public addresses and
the node needs no datagram. They are plain DNS, asked of Cloudflare whatever the Secure DNS setting says. With the whole browser on a tunnel and nodes following it, those connections go through the
tunnel like the node's other streams.

**A provider behind a relay.** A provider whose only address is `<relay address>/p2p/<relay id>/p2p-circuit/p2p/<peer>`
can be fetched from: the node ranks it after every provider with a direct address, and reaches it through a circuit relay
v2. The relay is whichever one the provider's record names, so the node's dial to it goes through the same `connect` rule
as any peer's ([`../local-node/node-net.ts`](../local-node/node-net.ts)): a public address, by TCP, through the tunnel when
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
defaults; its `ORIVON_IPFS_DHT_*` variables replace them for a measurement and Orivon sets none of them.

**Ready means the health endpoint answers.** The node reports `listening` and `ready` together when
`GET /health` first answers (as soon as its listener is up; lookups happen on first use): it holds no peer set
to count, so there is nothing to wait for beyond that.

**What it opens.** Outbound TCP only (peers, a relay a provider's record names, the lookup services, HTTP providers, DNS-over-HTTPS, and the two resolvers above),
one TCP listener on its loopback address, and while it publishes through the router's port a second one on every interface, on that port alone
([`../local-node/node-net.ts`](../local-node/node-net.ts) refuses any other), no UDP in this build (WASI has no QUIC, and its own resolver speaks TCP), and in its
data directory only `blocks.db` with its
`-wal` and `-shm` files (SQLite, the block store capped inside the node: 8 GiB for a node that can pin, which is the one Orivon ships, and the node's 256 MiB default otherwise), and `keys.db` with its journal when it keeps keys. Its own bounds on connections: at most 64
connections and 32 dials in progress for each lookup's walk, up to 16 connections to the providers it fetches from and 8
HTTP provider reads at once. Every lookup walks on a swarm of its own, so the 300 sockets that `MAX_SOCKETS` allows the node
are what bounds all of them together. The rules in [`../local-node/node-net.ts`](../local-node/node-net.ts) suffice as they are. SQLite also locks the database with a directory
`blocks.db.lock` beside it, and a node killed in the middle of a write leaves that directory, after which every start fails with
"database is locked"; `prepareDataDir` takes it away at each start, which is safe because the supervisor starts the next
process only after the last has exited.

**The store is keyed by partition.** The verifier sends `x-orivon-partition` (`PARTITION_HEADER`) on every read:
`base64url(sha256(salt || partition))`, 43 characters, with a per-profile random salt that only the verifier host
holds. The node keeps its blocks, hot cache and in-flight fetches by (partition, CID), so its database holds no
origin in plain text, and one site's reads are never another's hits. A read with no header is served from the
network and kept nowhere. Clearing cached data or all history stops the node, deletes `blocks.db`, its journal,
`-wal` and `-shm` (never `keys.db`), and replaces the salt. The verifier host keys the Swarm chunks it keeps on disk by the same salt
([`../verifier-host/swarm-chunk-database.ts`](../verifier-host/swarm-chunk-database.ts)), so replacing it forgets those too.

**Residual.** The API is a loopback HTTP server, but main cancels every request from any page to its port
([`../../main/sessions/local-node-port-gate.ts`](../../main/sessions/local-node-port-gate.ts)), so no page can time
it. What stays shared is the node's short-lived provider and peer caches and its in-flight lookups, across sites,
for minutes, as a gateway's edge cache is.

**Test seams.** `ORIVON_IPFS_NODE_LIVE=1` runs the real node, including an add, a pin and a read-back after a restart
([`test/web3/e2e-ipfs-node-live.test.ts`](../../../test/web3/e2e-ipfs-node-live.test.ts), never in CI).
