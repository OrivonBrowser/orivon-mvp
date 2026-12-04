# `src/protocols/swarm-node/`: Orivon's own Swarm light node

**What lives here.** What core and the verifier use of Orivon's Swarm light node (Rust, `wasm32-wasip2`, by jco), which runs in the hidden page of
[`../../packages/swarm/`](../../packages/swarm/): its YAML and arguments, data directory, readiness, chain import, keystore and key password are in
[`../../packages/swarm/node/`](../../packages/swarm/node/). Here, [`node-key.ts`](node-key.ts) makes the keystore of the key in the data directory core keeps,
[`key-files.ts`](key-files.ts) names the files a key is kept under (it stays here because `node-key.ts` imports it, and core imports a package only through its
`main/index.ts` or `renderer/index.ts`, which `src/packages/tests/boundary.test.ts` enforces; the package may import core, so its page reads the names from here),
[`chain-mapper.ts`](chain-mapper.ts) turns the node's reads of the chain into calls,
[`storage-plan.ts`](storage-plan.ts), [`upload-plan.ts`](upload-plan.ts) and [`upload-clock.ts`](upload-clock.ts) are what a person reads when buying storage and publishing, [`site-tar.ts`](site-tar.ts) is the archive a folder is posted as,
and [`protocol.ts`](protocol.ts) is its name and the notices main and the verifier host exchange. The node serves Bee's HTTP API on a loopback port; the Swarm protocol reads chunks from
that endpoint and verifies every one of them, so nothing here is trusted for content. Core finds the endpoint at the loopback port the installed
declaration lists ([`../../main/verifier/page-node.ts`](../../main/verifier/page-node.ts)), and the page runs the node on the Node shim's WASI host over the grants that declaration lists.

**Durable.** Every file here takes what it needs as arguments and runs under plain vitest; the page it runs
in ([`../../packages/swarm/integration/`](../../packages/swarm/integration/)) is plain TypeScript for Chromium. The main process's side is
[`../../main/verifier/`](../../main/verifier/) (`swarm-node-subsystem.ts`, over `page-node.ts`).

**What it depends on.** [`../local-node/`](../local-node/) (the protocol types) and
[`wasi-p2/`](https://github.com/OrivonBrowser/orivon-shim/tree/main/src/shim/wasi-p2/) of `@orivon/shim` (`jco-output.ts`, which names the node's one import of the browser).

**What it must never import.** `electron`, and [`src/main/`](../../main/) beyond types.

**Owner stream.** `ens-ipfs`.

## Design notes

**Residual.** The API is a loopback HTTP server, but main cancels every request from any page, in any
session, to its port ([`../../main/sessions/local-node-port-gate.ts`](../../main/sessions/local-node-port-gate.ts)),
so no page can time it. A DNS name an attacker points at 127.0.0.1 is not caught by that URL filter. It
serves reads until the person buys storage (no upload endpoint works without a postage batch), and the routes that write (`/bzz`,
`/soc`, `/feeds`) are called only by [`../../main/swarm-publish/`](../../main/swarm-publish/), each stamped with a batch of the person's. A reply from a
resolver's address is not matched to a query by the host; the node checks its own transaction ids.
The node asks the chain for nine functions and can ask as often as it likes: main serves the nine and nothing
else, at most eight at a time, and the router's bucket for the browser's own calls bounds the rate. What it asks
reaches a provider as a call of the browser, never of a page. `eth_sendRawTransaction` is one of the nine, so a
compromised node could broadcast a transaction signed with its own key, which is the only key it holds; the
browser signs nothing for it, and a gate (below) lets through only the transactions of a purchase the person
confirmed. That key is sealed (below), and the options that would let the node sign or send without being asked
are off (below).

**What lets the node sign or send by itself, and what `config.ts` sets.** Each option is Ant's own, read from the
fork's `crates/antd/src/main.rs` (the line numbers are of the branch this build is made from), never from Bee's
documentation. A node whose wallet holds no xDAI or xBZZ cannot pay for anything, so each of these is a second wall
behind an empty wallet.

| Option | In the fork | If it were on | Set here |
|---|---|---|---|
| `--no-auto-chequebook` | field 334; read at 2482, 2563, 2693, 2787 | The first light start with a funded wallet deploys a chequebook and funds it, and tops it up at each start and after each stamp bought: transactions the node signs and sends | passed |
| `swap-enable` (YAML or `--swap-enable`) | field 392, from the YAML at 1552, used at 785 | Its default is on: the node pays peers with SWAP cheques from the chequebook once a debt passes half a payment threshold | `false` in the YAML |
| `--gnosis-logs-rpc-url` | field 239, resolved at 3473 | Its default is a public RPC address; the node reads the wallet's whole xBZZ transfer history from it at start, about 28,000 windows of logs, each a call for the chain, to rediscover its batches and chequebook | passed empty, which resolves to no scan |
| `--no-resume-uploads` | field 284, used at 725 and 736 | An upload job found on disk is started again by itself | passed |
| `--no-disk-cache` | field 216, used at 631 | A chunk database is opened and a pin has somewhere to be kept | passed |
| `--no-control-socket` | field 91, used at 530 | A second way to command the node besides its loopback API | passed |
| `blockchain-rpc-endpoint` (YAML) | read at 1537 into `gnosis_rpc_url`; `can_stamp` is `rpc_url.is_some()` at 1711 | Absent, the node has no upload runtime and no chain context at all | a name that never resolves, only the sign that a chain is configured: the component has no HTTP client, so the chain import answers every call |
| `--chequebook`, `--swap-key`, `--postage-batch`, `--postage-owner-key`, `--key-file` | fields 296, 305, 265, 274, 83 | Name a chequebook, a key or a batch the node spends from | none passed; the same four read an environment variable, and the component is given an empty environment ([`../local-node/service.ts`](../local-node/service.ts)) |
| `--chequebook-deposit-plur` | field 366 | The amount an automatic chequebook is funded with | not reached with `--no-auto-chequebook` |
| `--rescan-chain-history` | field 348 | Reads the wallet history again at start | not passed; with the scan off it does nothing |

`full-node`, `storage-incentives-enable` and `skip-postage-snapshot` are in the YAML as keys this build of the node does not
read, and are written so that a build that models them stays a light node that stakes nothing.

The HTTP API has routes that spend: `POST /stamps/{amount}/{depth}`, `PATCH /stamps/topup/..` and `/stamps/dilute/..`,
`POST /chequebook/deposit`, `/chequebook/withdraw`, `/v0/storage/buy`, `/v0/storage/extend`, `/v0/settlement/deposit` and
`PUT /v0/settlement/swap` (`crates/ant-gateway/src/router.rs` 97 to 160). The node refuses the last four to a request that
carries an `Origin` or a cross-site `Sec-Fetch-Site` (`cors.rs`, `wallet_spend_guard` and `settlement_switch_guard`), and
Orivon's port gate cancels every request from a page to the node's port, so only Orivon's own code can call them, and
nothing in this build does.

**How the node reaches the chain.** The component has no HTTP client and Orivon serves no `wasi:http`, so Ant's
chain client (`blockchain-rpc-endpoint`, the URL being only the sign that a chain is configured) answers through
the node's one import of the browser, `orivon:node/chain` ([`resources/wit/orivon-node.wit`](../../../resources/wit/orivon-node.wit)):
a JSON-RPC request as text in, the response as text out, or a reason. [`chain-import.ts`](../../packages/swarm/node/chain-import.ts) is the
function the glue calls; [`chain-mapper.ts`](chain-mapper.ts) turns the request into a call of one function of
`GNOSIS_NET_0_1` ([`gnosis-net-0-1.json`](../../standards/official/gnosis-net-0-1.json), so `eth_blockNumber` is `blockNumber`, and so on for `eth_chainId`,
`eth_getBalance`, `eth_getTransactionCount`, `eth_getCode`, `eth_call`, `eth_getLogs`, `eth_getTransactionReceipt` and
`eth_sendRawTransaction`) and the answer back into a response. It is pure: what answers the call is an argument, which
a test replaces. In the browser it is [`../../main/verifier/node-chain-answerer.ts`](../../main/verifier/node-chain-answerer.ts),
reached from the page by [`chain-use.ts`](../../packages/swarm/integration/chain-use.ts), and it makes the call through the standards' router as the
browser itself; while nothing answers `GNOSIS_NET_0_1` (the browser's own Gnosis Chain light client has no checkpoint, or is switched off), every call is `unavailable`, which the node reads as "no
chain configured". Any other method, a malformed request and a batch answer a JSON-RPC error that is never `-32000`:
the node reads that code as "this source cannot cover the request" and sends it again to its own URL, which for a
transaction is a second broadcast. A failure of the call answers an error that names the failure's code in words. A request over the bounds of
[`../local-node/chain-limits.ts`](../local-node/chain-limits.ts) (the text, the data, the addresses and the topics) answers `invalid` before a call is made of it.

**A call waits on the node's one thread.** The component runs on one thread and the import suspends it through
JSPI, so while a call is pending the node serves nothing: its API, its network and its timers wait. Measured with
the real node and a call held for two and for five seconds: a request to `/health` made one second into the hold was
answered when the call ended, a chunk read that was in flight finished, and the peers did not fall (the count
stayed at the node's 250 once it had warmed; before that it swings by tens from one second to the next, with a hold or
without). A call is therefore bounded: the import answers a reason after `CHAIN_CALL_TIMEOUT_MS`
(20 seconds, *provisional*: the browser's light client answers every function in under 0.4 s but a log window, and a window of 1024 blocks over a quiet contract in 3 to 6 s, checked in pieces), main stops the call at the same moment, and an answer that comes later is dropped. A
transaction is sent once and never retried by the host; after a timeout the reason says it may have been sent. The
code's own deadlines for `call` (50 seconds), `getLogs` and `sendRawTransaction` (30) are longer than this bound, so
a provider slower than twenty seconds is cut off here before the code would give up on it.

**`eth_getLogs` is bounded by the node, not split here.** `GNOSIS_NET_0_1` refuses a range over 1024 blocks and the mapper
refuses it the same way, in words that name the range. The node narrows its scan window when a source refuses a
range or answers `limit`, so no request is split here and no block is read twice. The browser's light client checks a
range of more than sixteen blocks in pieces ([`../verifier-host/README.md`](../verifier-host/README.md) Design notes),
and refuses with `limit` a window whose logs it cannot check within the call's bound, which the node reads as it reads a
range too wide: it asks again with a narrower one. The wallet's history scan (rediscovering batches and
the chequebook) starts at the xBZZ contract's first block and, at 1024 blocks a window, is tens of thousands of calls
that the node makes one after the other; the node's `--gnosis-logs-rpc-url`, empty, turns it off. Whether it runs is the product
config's choice, not this folder's. The code may also answer `unavailable` for a read at a block older than 8191 blocks, which
a light client cannot prove, so a scan over the contract's whole history cannot finish against such a provider.

**The key is a keystore, and its password is the secret store's.** The node reads its identity from
`<data-dir>/keys/swarm.key` only when that file exists (`main.rs` 476 to 484), as a Web3 Secret Storage v3 keystore opened with
`--password` (`keystore.rs`, `decrypt_v3`); without one it writes `identity.json` and `signing.key` as plain hex beside its
state. So a keystore (pbkdf2 with 262144 rounds, AES-128-CTR, a keccak-256 MAC: the parameters the node itself reads) is made before each start, and the
password that opens it reaches the node as `--password` and nothing else: neither the YAML nor any file of the data directory holds it. In the page,
[`../../packages/swarm/node/keystore.ts`](../../packages/swarm/node/keystore.ts) makes or opens `keys/swarm.key` in the page's files, and the password is generated
(24 random bytes) the first time, sealed by the principal's `orivonIntegration.secrets` and kept as ciphertext in the page's storage
([`../../packages/swarm/node/secret.ts`](../../packages/swarm/node/secret.ts)); the page's storage keeps the keystore and never an identity in plain hex
(`keptInStorage`). A keystore the password does not open is set aside as `keys/swarm.key.unopened`, never deleted, and a new key is made. Core's own keystore of the data directory it keeps
is [`node-key.ts`](node-key.ts), opened with the password the credential vault seals ([`../../main/verifier/swarm-node-key.ts`](../../main/verifier/swarm-node-key.ts)); the
wallet address core shows is read from that one, so it is not the page node's address in this build (*provisional*: the two meet when the node's data moves into the package).

A plain key in the data directory moves into the keystore once: a key in `identity.json` or `signing.key` (the node writes them when it finds no keystore) becomes the keystore (the same
key, so the node's wallet address stays; the node derives its overlay address and network identity from the key, as it does
for any keystore, so its peers meet it as a new node once), and the plain files are deleted only after the keystore reads back as that key. A keystore
the password does not open is renamed `swarm.key.unopened` (never deleted, never overwritten) and the plain key, or a new key, is sealed.

With no secret store (a Linux session without a keyring, a private session, a keyring that is locked) nothing can seal the
password, so the key does not outlive the run: the password lives in memory, the key is a new one made at each start in
`<data-dir>/session/`, which every start removes first, and the node keeps its peer list in the data directory beside it.
A key an earlier version left in plain hex is not touched: it may be the only copy of the node's wallet, and a start that only
lacks a secret store for a while (a keyring that is locked) must lose nothing. The node never reads it, because its data directory
for the run is `session/`; the first start that has a secret store moves it into the keystore. Until then it is kept without
protection, and the report says `plainLeft: true` and the Swarm node's card in Available networks says so in words. The node's
wallet address is a new one in each run that has no secret store; it holds nothing the person has not put there. The old plain
password file is deleted at once, because it protects nothing.

**The gate on what the node broadcasts.** [`../../main/verifier/node-broadcast-gate.ts`](../../main/verifier/node-broadcast-gate.ts)
decides on the raw bytes of every `eth_sendRawTransaction` before the router sees it. The transaction is read strictly
([`../../main/verifier/signed-transaction.ts`](../../main/verifier/signed-transaction.ts): a legacy transaction with an EIP-155 `v`, or
an EIP-1559 one with an empty access list; the other types, a `v` of 27 or 28, a high `s` and bytes after the transaction are
refused) and its sender is recovered from the signature. It passes only when the person confirmed a purchase whose window
is open, the sender is the node's own wallet, the chain is Gnosis Chain (100), no xDAI is attached, the gas and the price per
gas are within 1,000,000 and 50 gwei, and the call is one the purchase names, once: the xBZZ token's `approve` of the postage
stamp contract for at most the purchase's cost, then the contract's `createBatch` with the confirmed depth, amount and immutability
(or, for a top-up, `topUp` and `increaseDepth` of the confirmed batch). The calls are the fork's own builders in `crates/ant-chain/src/tx.rs`
(`erc20_approve_calldata` 288, `postage_create_batch_calldata` 313, `postage_top_up_calldata` 336, `postage_increase_depth_calldata` 346;
the chain id is at 36), the two addresses are at `crates/ant-chain/src/lib.rs` 86 and 89 and the bucket depth 16 at `funding.rs` 40;
[`postage.ts`](postage.ts) holds their selectors and readers:

| Contract | Address | Call | Selector |
|---|---|---|---|
| xBZZ token | `0xdbf3ea6f5bee45c02255b2c26a16f300502f68da` | `approve(address,uint256)` | `095ea7b3` |
| xBZZ token | the same | `balanceOf(address)` (read by the browser, never sent) | `70a08231` |
| postage stamp | `0x45a1502382541cd610cc9068e88727426b696293` | `createBatch(address,uint256,uint8,uint8,bytes32,bool)` | `5239af71` |
| postage stamp | the same | `topUp(bytes32,uint256)` | `b67644b9` |
| postage stamp | the same | `increaseDepth(bytes32,uint8)` | `47aab79b` |

The window is six minutes from the person's yes (the node's own bound on a whole purchase is five), a step passes once, and the
last 64 broadcasts that passed are remembered so that one sent again is refused. A refusal is answered `denied`, which main
turns into a JSON-RPC error that is never `-32000`; the report counts each refusal by its reason and nothing else of it.

**Storage: the wallet, a price and a purchase.** They are a section of the Swarm page, not of the node's card in Available networks, because the card is a popup a few lines tall and a purchase needs a price, a question and a list of batches. The node's wallet address is read from the keystore, never from the node, and
its xDAI and xBZZ by the browser's own Gnosis light client ([`../../main/verifier/swarm-storage-chain.ts`](../../main/verifier/swarm-storage-chain.ts)).
[`storage-plan.ts`](storage-plan.ts) holds what is shown: four sizes (a small site, a site with images, a site with video and a large collection, as batch depths 17, 18, 20
and 22) with the room a batch of that depth really gives (a batch fills unevenly across its buckets, so the figure is the amount at which
95 of 100 batches have not yet overflowed one: depth 17 holds about 4.3 MiB, 18 about 41, 20 about 996, 22 about 8.5 GiB), the
durations, the words for a balance, a price, the time left and the batch's state, and the readers of the node's quote and of
`/stamps`. [`../../main/verifier/swarm-storage.ts`](../../main/verifier/swarm-storage.ts) asks the node for a price
(`/v0/storage/quote`), believes it only when it names the keystore's address, the depth of the size and the days that were asked, and a price equal to
its amount per chunk shifted by its depth (the figure the gate's ceiling is computed from, so the price shown is the most the node can be let spend),
and buys only after the browser's own question
(naming the size, the time, the cost and the wallet, and saying it cannot be refunded) is answered yes: it opens the gate's window for exactly that purchase,
posts `/v0/storage/buy`, and closes the window in every ending. The wallet is funded by the person's ordinary send to its
address; the node's own swap of xDAI for xBZZ is not allowed through the gate, so Buy is offered only when the wallet already holds
both coins. After the purchase the network needs about 70 seconds to learn of the batch; the sheet counts them down, then lists
the batch from `/stamps` with the room it holds and the days it has left.

**What an upload costs before a chequebook.** A light node pays the peers it sends chunks to with credit they give for time
(pseudosettle) and, past that, with SWAP cheques from a chequebook; the node is started with `--no-auto-chequebook`, so it has
none. A peer cuts the node off when its debt passes `LIGHT_DISCONNECT_LIMIT` (1,687,500 units) and gives back
`LIGHT_REFRESH_RATE_PER_SEC` (450,000 units a second) of credit, and a chunk costs `(31 - proximity + 1) * 10,000` units
(`crates/ant-retrieval/src/accounting.rs` 143, 150 and 677 to 678). With the closest of 250 peers at a proximity of about 10,
a chunk costs about 220,000, so each peer takes about seven chunks before the credit must come back and about two a second after
that: about 1,800 chunks (7 MB) go out at once, and a longer upload runs at about 500 chunks a second (2 MB a second) at best. That is *provisional*:
it is read from the constants and not measured, because a measurement needs a funded wallet and a purchased batch. A
real upload of 50, 100 and 200 MB with a batch of depth 22 settles it (a practice test names the steps), and so does the
figure the sheet gives, which says only that a site of a few megabytes is within the credit and that tens of megabytes at
once may stall until it comes back. A chequebook, which would let the node pay past the credit, is not needed for sites of a
few megabytes; the package that publishes sites decides whether a larger one needs it.

**An upload is one archive and one wait.** [`site-tar.ts`](site-tar.ts) writes a folder as the ustar archive the node's `/bzz` takes
with `Swarm-Collection: true`: one regular file per path, owner, mode and time fixed and files in path order, so the same folder is the
same bytes and the same reference. A path that is not a plain relative path, or that two files share, stops the archive. The node answers
only once every chunk is taken, so the browser sees no count of chunks sent, and the node's own upload tag
(`GET /tags/{uid}`) is created complete when the upload ends, so it cannot show progress either. [`upload-clock.ts`](upload-clock.ts)
therefore shows time against the credit model above: sending until the expected time and a grace have passed, then *paused* in words that
name the credit and say nothing is lost, and *failed* only when the node says no peer took a chunk for `CHUNK_TIMEOUT_SECONDS` (sent as the
upload's own `Swarm-Chunk-Retrieval-Timeout`) or the ceiling of fifteen minutes (`MAX_UPLOAD_SECONDS`, the longest the browser holds the request open) is reached. Both figures are provisional until a real upload with a
funded wallet settles them; a node route that reports chunks sent would replace the model. [`upload-plan.ts`](upload-plan.ts) counts the
chunks a folder stamps (each file's tree, and a manifest node per file and folder, sized to over-count) and picks the batch: usable,
with the room, and the longest-lasting of those; with none, it says why in words that send the person to the Swarm package page.

**A feed is signed in the browser, and the node is handed a finished chunk.** [`../swarm/feed-update.ts`](../swarm/feed-update.ts)
builds one update of a feed as [`../swarm/feed.ts`](../swarm/feed.ts) reads it: the id is `keccak256(topic, index)` with the index as
eight big-endian bytes, the payload is a span of 40, a timestamp in seconds and the 32-byte reference, and the signature is the
key's, over `keccak256(id, address of the payload chunk)` as an Ethereum signed message. Its test pins three chunks byte for byte, checks
more against an independent encoder, and feeds each to the reader's own check, which refuses a chunk with any one byte of the id, the
payload or the signature changed. The node's routes are used for what they are: `POST /feeds/{owner}/{topic}?type=sequence` makes the
feed's manifest (the reference a `.eth` name's content hash names), `POST /soc/{owner}/{id}?sig=` stores a signed update, and `GET
/chunks/{address}` says whether an update is there. The key never reaches the node: the browser makes one for each site and label,
seals it with the secret store and signs in its own process. The index an update is written at is the one kept for the feed. A feed is
marked before an update is sent and unmarked when it is recorded; a mark left behind (a crash, or a post whose end is not known) makes the next
update ask the network where the feed ends, by taking the node's own idea of the next index (`swarm-feed-index-next` of `GET
/feeds/{owner}/{topic}`) only when update `hint - 1` is there and update `hint` is not, and otherwise by doubling and halving over
`GET /chunks`, so a feed with a gap is never written past its end and an answer the node cannot give is no reason to guess.

**It keeps 250 peers.** A Bee peer serves a light node a few chunks a second on credit, so the number of peers
bounds how fast a file arrives, and `config.ts` asks for 250 where the node keeps 100 by itself. A start from a
saved peer list reaches them in about two seconds; the mount that starts meanwhile waits two or three seconds longer for
its first chunks, which the faster file more than repays. A first start finds its bootnodes over UDP DNS, which
the WASI host serves on IPv4 only, so the node's resolver is refused its IPv6 servers at once
([`src/shim/wasi-p2/README.md`](https://github.com/OrivonBrowser/orivon-shim/blob/main/src/shim/wasi-p2/README.md) of `@orivon/shim`) and its first peer arrives three to eight seconds
after the start.

**What a report says of the node.** `orivon://report` carries `swarmNode` ([`../../main/diagnostics/swarm-node-hook.ts`](../../main/diagnostics/swarm-node-hook.ts)):
whether a chain is configured (read from the YAML text the node is given), where the key stands (`kept`, `session` or `unused`),
whether a plain key of an earlier version is still kept (`plainLeft`) and the node's calls for the chain in this run, counted by function and by how each ended (`ok`, a failure's code, or `oversized` for a call main dropped for its size), the broadcasts the gate passed and
those it refused, counted by reason, the purchases of storage counted by how each ended (`bought`, `declined`, `not-funded`,
`not-ready`, `busy`, `node-refused`, `failed`, `quote-refused`) and the newest batch's state in fixed words. Never an address, a key, a password,
an amount, a batch or an argument of a call.

**Test seams.** `ORIVON_SWARM_NODE_LIVE=1` runs the real node
([`test/web3/e2e-swarm-node-live.test.ts`](../../../test/web3/e2e-swarm-node-live.test.ts), never in CI). With
`ORIVON_SWARM_NODE_DIR` naming a build that has the chain import, it also starts that node under Node with JSPI, a chain
endpoint that does not resolve and an answerer that reads from one public Gnosis RPC (`ORIVON_SWARM_NODE_CHAIN_RPC`), and holds
one chain call for five seconds, or for each figure of `ORIVON_SWARM_NODE_HOLDS_MS` (0 is a control), reading the peers every second.
