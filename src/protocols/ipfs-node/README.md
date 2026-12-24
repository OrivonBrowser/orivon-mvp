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

**It only reads.** The node serves what it has found and keeps the blocks it fetched in one SQLite database
in its data directory. It does not serve other peers, provide content to the network, or pin: it opens
connections out and listens only on loopback ([`../local-node/node-net.ts`](../local-node/node-net.ts)).

**The person's choice is an argument.** `web3.ipfsLookupService` decides the routing mode, which main hands
the kind in the config's `options` (`routingOptions`). `auto` asks two delegated lookup services
(`DELEGATED_ROUTERS` in [`config.ts`](config.ts), one comma list the node races and fails over across) and the
IPFS network at the same time and uses the first answer, so the services learn which content is looked up; the
content is still checked. Two, so that one failing does not stop the other; the node resolves their names over
DNS-over-HTTPS first, so a resolver that hijacks DNS does not steer it at a server that is not theirs. `light-dht` asks the network only and names
no service. An option that is missing or unknown means `light-dht`, the mode that tells no service anything. A change of the setting stops the node, and its next
start has the new argument.

**How a name is resolved.** Every address the node needs (of a lookup service, an HTTP provider, or a peer's `/dns`, `/dns4` or
`/dns6` name) comes from the host's name lookup, which asks DNS-over-HTTPS first and, where that says nothing, this computer's
DNS (`../local-node/node-dns.ts`). A `/dnsaddr` name is a TXT record, which that lookup has no word for: the node asks
DNS-over-HTTPS for it itself, as for a DNSLink. No name is asked in plain text by the node. With the whole browser on a tunnel
and nodes following it, all of this goes through the tunnel.

**A provider behind a relay.** A provider whose only address is `<relay address>/p2p/<relay id>/p2p-circuit/p2p/<peer>`
can be fetched from: the node ranks it after every provider with a direct address, and reaches it through a circuit relay
v2. The relay is whichever one the provider's record names, so the node's dial to it goes through the same `connect` rule
as any peer's ([`../local-node/node-net.ts`](../local-node/node-net.ts)): a public address, by TCP, through the tunnel when
the node follows it. The node only dials through a relay. It holds no reservation on one and is not reachable through
one, so it still listens on loopback alone. The relay sees this computer's address and the provider's, and how much is
sent, but not the content: the node and the provider encrypt the connection end to end, and every block is checked
against its CID in any case. A transfer through a relay is as fast as the relay lets it be. When the node asks a peer it
fetched from a moment ago for the next block, it waits 2 seconds for the answer, and 8 when every address of that peer
is a relay address: a provider whose idle connection has closed needs about 2.5 seconds to be reached again.

**How a provider is found.** The network side of a lookup (`light-dht`, and `auto` beside its services) walks the public
DHT on a swarm of its own. It starts from the peers whose address needs no lookup, and has the names of the others looked up only when
those are not reached or know nobody. A walk outlives the request that began it by 15 seconds, at most three such at once: the next request
for the same block joins it, and one for another block takes its connections over while it has met only its starting peers. It asks 10 peers at a time and holds at most 64
connections and 32 dials in progress; a dial gets 5 seconds and a connection closes 5 seconds after its last request,
because most peers a walk meets never answer, and a walk that kept the ones that did would reach its own limits before
the peers nearest the key. A provider behind a relay is in no peer's routing table, so the only address of it is the one in
the record a peer returned for it: the walk keeps that address, which is what lets the node reach the provider through its
relay. The walk ends 250 milliseconds after the first provider it has an address for. These numbers are the node's own
defaults; its `ORIVON_IPFS_DHT_*` variables replace them for a measurement and Orivon sets none of them.

**A server that fails is asked again soon.** A page is dozens of blocks from a few servers, so one lost connection must not
cost the page. A server that times out, resets or answers 5xx is passed over for 1 second, then 2, 5, 15 and at most 60 as it
goes on failing; only one that sent wrong bytes is left alone for ten minutes. A transfer is given up after 20 seconds with no
headers or no further byte, and after 120 seconds in all, so a slow line that still moves is not cut off. A server is never
asked for a block it is still being asked for, and of two servers asked at once the second is dropped when the first sends its
headers. A lookup that did not finish is not "nobody has it": the node answers 503 with `Retry-After: 1`, as it does for a
block still arriving after 35 seconds, and the transfer goes on for the next request to join.

**Every directory's answer counts.** Two directories and the network's own table are asked who has a block, and they do not know
the same hosts. A lookup ends at the first answer that names one this build can dial, which a WebSocket or QUIC address is not.
When the named hosts say nothing for 8 seconds the directories are asked again beside them, and when all have failed every
directory and the network are asked, and whoever was not tried yet is, before the block is given up.

**A peer is dialled over both kinds of address, and believed when it lacks a block.** A computer often has no way to IPv6 (or
to IPv4), so each has its own five dials and a peer keeps an address of each. A peer that says it does not have a block has
answered: the fetch goes on without it at once, and it is asked for the next block. One that says nothing is passed over for
1 second, then 2, 5, 15 and at most 60 if it answered anything in the last minute, and for 30 if it never did.

**A block a network cuts short is fetched in pieces.** Some networks freeze a connection to a hosting company after some 16 kB.
When an answer has been silent for 3 seconds its next piece is asked for beside it, as a byte range on a new connection; when
that arrives and the first is still silent, the rest comes in pieces, eight at a time, and that server is asked in pieces for
ten minutes. Only for blocks, which are checked against their CID whole. A provider's name is waited for 5 seconds. What peers
send at once is held to 64 MiB in all and 16 MiB for one, those the node asked first.

**The computer's own trusted roots.** The node checks certificates against the list compiled into it. Where an antivirus or a
company proxy inspects HTTPS, every certificate chains to a root only the operating system holds, so the host writes the
system's extra roots to `extra-roots.pem` in the data directory before each start, and the node trusts those as well.

**Ready means the health endpoint answers.** The node reports `listening` and `ready` together when
`GET /health` first answers (as soon as its listener is up; lookups happen on first use): it holds no peer set
to count, so there is nothing to wait for beyond that.

**What it opens.** Outbound TCP only (peers, a relay a provider's record names, the lookup services, HTTP providers and DNS-over-HTTPS),
one TCP listener on its loopback address, no UDP in this build (it has no QUIC), and in its
data directory `blocks.db` with its
`-wal` and `-shm` files (SQLite, its cache capped at 256 MB inside the node) and, to read, `extra-roots.pem`. Its own bounds on connections: at most 64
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
`-wal` and `-shm`, and replaces the salt. The verifier host keys the Swarm chunks it keeps on disk by the same salt
([`../verifier-host/swarm-chunk-database.ts`](../verifier-host/swarm-chunk-database.ts)), so replacing it forgets those too.

**Residual.** The API is a loopback HTTP server, but main cancels every request from any page to its port
([`../../main/sessions/local-node-port-gate.ts`](../../main/sessions/local-node-port-gate.ts)), so no page can time
it. What stays shared is the node's short-lived provider and peer caches and its in-flight lookups, across sites,
for minutes, as a gateway's edge cache is.

**Test seams.** `ORIVON_IPFS_NODE_LIVE=1` runs the real node
([`test/web3/e2e-ipfs-node-live.test.ts`](../../../test/web3/e2e-ipfs-node-live.test.ts), never in CI).
