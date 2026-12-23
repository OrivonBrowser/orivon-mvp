# Design: the Helios package's reads

The rationale behind decisions in this folder. [`README.md`](README.md) says what is here.

**[`least-gas.ts`](least-gas.ts) answers a page's `eth_estimateGas` with the least limit the call succeeds at, by geth's search, and not with Helios's figure.** Helios's `estimate_gas` (`core/src/client/node.rs`, 0.12.0) returns `tx_gas_used` of one run with no gas limit: the gas the call used, which a call into another contract needs more than, since each call passes on 63/64 of the gas left. On mainnet `setName` on the reverse registrar used 36,104 and succeeds from 36,223 (geth answers 36,466); the ENS multicall used 153,397 and succeeds from 157,538 (geth answers 158,168). A page that names the estimate as its gas (ethers does) was reverted with its fee paid. The search is that of geth's `eth/gasestimator/gasestimator.go` at commit 492912a8294a7358b80a32a48ff2b1de7889a0d4 and its error ratio 0.015 (`internal/ethapi/api.go`, same commit): try the optimistic limit `(used + 2300) * 64 / 63`, then bisect with proven `eth_call`s given an explicit `gas` down to 1.5 percent, leaning to the low side (`mid` is at most twice the lower bound), within `MAX_TRIES` tries and the call's time. Where geth runs the call once at the highest limit to learn whether it succeeds, the light client's run says only how much it used, so the search tries the gas it used first (a call that hands none on, a plain transfer among them, is answered with that, exactly, in one try), then the optimistic limit, and only when that fails the highest limit a transaction may be given (the page's own `gas` when it names one, else 2^24, EIP-7825's cap): a call that fails there fails at any limit and is answered as reverted, as a node answers. The refund geth adds to the optimistic limit is not known from a call, so a call that earns one fails the optimistic try and the bisection finds its limit. The run and every try are at one block, the number the page's tag stands for when the search starts, so the head cannot move between them, and each is a proven read, so the answer is as proven as `eth_call` is; a try that cannot be run (a server, a proof, the time) ends the search with the best limit shown to succeed, or with the light client's own figure when none was, and the log says so. The estimate costs, past the light client's own, one proven call for each try: one for a call that runs at the gas it used, five for a call into another contract (the used gas, the optimistic limit, three halvings). Measured on mainnet against its public servers, a try is about 0.4 s (each fetches the proofs of the accounts the call touches) where Helios's own estimate takes 0.1 s: a token transfer through a proxy (44,908 used, 45,122 the least, 45,289 answered) took five tries and 0.9 to 2.1 s, and a batch of calls that runs at the gas it used took one try and 12 ms; `MAX_TRIES` and the call's time bound it. Helios's own `estimate_gas` should do the search; until a build of it does, this is the fix here, and it is harmless afterwards (the first try succeeds).

**A slot's time, an epoch's length and how old a checkpoint may be are a chain's, and Gnosis Chain's differ from Ethereum's.** [`chain-params.ts`](chain-params.ts) holds them for each chain
a light client follows: Ethereum mainnet, Sepolia and Hoodi (12 s slots, 32 to an epoch, fourteen days, the values the constants in `checkpoint.ts` and `checkpoint-fetch.ts` still name for mainnet) and Gnosis Chain (5 s slots, 16 to an epoch, ten hours).
`slotTimestamp` and `fetchAgreedCheckpoint`'s `chain` option read them, so an epoch's first slot and the age bound follow the chain. Ten hours is *provisional*: it is the weak-subjectivity period the specification's formula gives for Gnosis's
validators and churn, not a figure a client publishes, and a measured one settles it.  A computer that slept overnight therefore needs a fresh one.
Gnosis ships no checkpoint, because any would be past that age at install: the package's page fetches one at each start by the rule below (`gnosis-checkpoints.ts`), and which servers it asks depends on whether the person named a consensus server. None named: Orivon's two beacon servers
(`GNOSIS_ENDPOINTS` in `endpoints.ts`) must give the same finalized head, and the first serves the bootstrap. One named: that server alone is asked, for the finalized head, the block's root and the bootstrap, by the same walk with `minServers: 1`, and no request goes to Orivon's servers, so
one that cannot be reached or fails a check gives no checkpoint, never Orivon's in its place (the client then fails). Either way a checkpoint is taken only within ten hours (`chooseRunTimeCheckpoint`, which has no release's
checkpoint to fall back on), and a failure is waited out. The person's own Gnosis servers are three settings of the Ethereum ones' shape (`web3.gnosisServers`, `web3.gnosisRpcs`, `web3.gnosisBeacon`, which the package reads for its page's own settings), which the package carries into its page's own settings once (`../main/carry.ts`, which also notes their addresses for the log scrub, at launch and on a change).
Gnosis Chain's light client is Orivon's own build of Helios (its files are `resources/gnosis-light-client/`, which the package's packet carries as its page's files): the page runs it, started by a read of the chain and stopped after `GNOSIS_IDLE_MS` without one. The verifier host runs no light client and keeps no part of it, and a website in a tunnel's profile reads the chain through the page like any other.

**The checkpoint rule is written twice, on purpose.** [`checkpoint-fetch.ts`](checkpoint-fetch.ts) decides, from the
servers' answers, whether a fresh checkpoint may be used (every server answers, all give the same finalized head, the
checkpoint is the block at the first slot of the head's epoch, or of one of the seven before it, that the consensus
server serves a bootstrap for with a header at that slot (the others are asked for the root meanwhile and must name the
same one), the whole attempt takes at most 20 s, and the time
is within the clock's tolerance and the age limit); `scripts/data/refresh-eth-checkpoint.mjs`
applies the same rule when a release's checkpoint is chosen. A script cannot import TypeScript, so
`scripts/data/tests/refresh-eth-checkpoint.test.ts` feeds both the same answers and compares verdicts and server
lists. A change to either rule is a change to both. The package's page takes Gnosis Chain's checkpoint by the same rule at each of its client's starts
(`gnosis-checkpoints.ts`), and the Ethereum client's when it starts one.

**The person's servers replace Orivon's field by field, and nothing falls back.** A custom choice with an empty field keeps
Orivon's for that field (`servers.ts`). Gnosis Chain's checkpoint is fetched from the beacon servers the client asks, or from
the person's beacon server alone when they named one (`gnosis-checkpoints.ts`), so a block that only the person's server vouches for is the one it starts from.
A change to the servers is the package's page's to apply, and a change to the earlier settings does nothing in the verifier: the package's carry notes the new addresses for the scrub (`../main/carry.ts`).

**A log query is checked in pieces, and refused in words when its logs cannot be checked in the call's time.** The light client proves each log against the receipts of its block, so it fetches the
block, its receipts and, for a block outside the newest ones, the history contract's proof of its hash, for every block that holds a matching log, all at once, and checks them on one thread. The cost is
the blocks that hold a log, not the range. Measured with the shipped client, as the process's own CPU time over the blocks that held a log: 66 to 71 ms a block on Gnosis Chain (16, 64 and 128
blocks of WXDAI `Transfer`, which has one in nearly every block), 348 to 380 ms a block on Ethereum (40 blocks of USDT `Transfer`; 14 blocks of the deposit contract). The wall time is the CPU time, since
nothing is checked beside anything else, so 1024 blocks of WXDAI need about 70 s against a call's 30. Each such block is also three requests and 0.26 MB on Gnosis Chain (1.7 MB on Ethereum), and one
query asks for all of them at once: past about 256 blocks a server's quota of 1200 requests a minute answers 429 (512 blocks of WXDAI: 3415 of 4972 requests refused, 95 s).

`readLogs` (`log-reads.ts`) therefore asks the client for a range of more than `FIRST_PIECE_BLOCKS` in pieces, one after another, each piece the filter with its own `fromBlock` and `toBlock`, so every
log in the answer is one the client checked against its block. Before the first, the servers are asked once for the whole range ([`DESIGN.md`](light-client/DESIGN.md) of the light client): no log named is `[]`, and otherwise only the pieces
that hold a named block are asked of the client; a request they cannot answer leaves the pieces as before, and a wait that runs out refuses the query. After each piece `planPiece` reads the pace (the piece's time over its blocks, less `PIECE_OVERHEAD_MS`) and stops, with the range
refused, when the time spent plus the blocks left to check at that pace would pass the call's deadline less `REPLY_MARGIN_MS`; otherwise the next piece is the blocks that fit `PIECE_TARGET_MS`, at least
`MIN_PIECE_BLOCKS`, at most `PIECE_GROWTH` times the last and at most `MAX_PIECE_BLOCKS`. The client is waited for before the first request is timed, so its start is not read as a pace. A range of
sixteen blocks or fewer, a query by block hash, and a read answered by a test endpoint are one request. Nothing is answered in part: a piece the client refuses refuses the query. The reply says in `answeredBy.pieces` how many there were when it is more than one, and the Helios page counts how each log read ended, by chain, in a bug report (`packages.helios.logReads`).

| Constant | Value | Where it comes from |
|---|---|---|
| `FIRST_PIECE_BLOCKS` | 16 | Nothing is known of the range yet. Sixteen dense blocks cost 1.2 s measured on Gnosis Chain and 5.6 s worked out at 350 ms a block on Ethereum, so the first reading is cheap; a range this short is not split |
| `MAX_PIECE_BLOCKS` | 256 | The most dense blocks a quota carries in one piece (three requests a block against 1200 a minute), and 18 s of checking on Gnosis Chain, which a piece that turns dense after a quiet stretch can still be asked for |
| `MIN_PIECE_BLOCKS` | 4 | A floor, chosen and not measured: at a pace over a second a block the target alone would ask for pieces of one block, each a round trip, where the budget rule has refused the range already |
| `PIECE_GROWTH` | 4 | A pace read over sixteen quiet blocks is evidence for few more than four times as many. A wrong guess costs a second piece of 64 dense blocks at most, about 4.5 s on Gnosis Chain and 24 s on Ethereum (worked out from the per-block CPU time) |
| `PIECE_TARGET_MS` | 4000 | A piece that takes about 4 s keeps the pace fresh and a refusal, when it comes, at most one piece late |
| `PIECE_OVERHEAD_MS` | 500 | What a piece costs with almost no log in it: 346 and 373 ms for 16 blocks and 411 ms for 64 on Gnosis Chain, 183 and 196 ms for 16 empty blocks on Ethereum. Left in, a sparse range read as a slow one |
| `REPLY_MARGIN_MS` | 3000 | Chosen, not measured: room for the reply to reach the page after the last piece, on a system slower than the one measured |

What it costs and what it does, on one connection to the default servers, Linux x64 (the practice tests ask for Windows and macOS):

| Query | Before | Now |
|---|---|---|
| 1024 blocks of WXDAI `Transfer` (Gnosis Chain) | no answer in 30 s | refused in words in 1.3 s (the live spec) to 2.6 s |
| 400 blocks of the same | not measured | refused in words in 1.9 s |
| 128 blocks of the same | 9.0 s | 10.7 s, three pieces |
| 64 blocks of the same | 4.8 s | 3.3 s to 4.2 s, three pieces |
| 1024 blocks of the postage stamp contract (Gnosis Chain), 31 to 34 blocks with a log | 2.1, 2.2 and 3.4 s | 4.2, 3.4 and 4.1 s, six pieces |
| 1024 blocks of the deposit contract (Ethereum), 26 blocks with a log | 13.0 and 16.8 s | 19.3 and 13.3 s, seven and six pieces |
| 128 blocks of USDT `Transfer` (Ethereum) | error after 34 s | refused in words in 5.6 s |

The price of the pieces is on a wide range with few logs: each waits for the slowest request of its own, so on Gnosis Chain it takes 0.7 to 2.1 s longer, and on Ethereum the difference is inside the servers' own variation.
The table is of pieces alone; the single request spares a stretch no log is named in. A range that is quiet at first and dense after is the limit: its next piece can be as wide as the last four times over, up to 256 blocks,
and 256 dense blocks take about 97 s on Ethereum, so the call ends at its deadline there. A log left out of an answer is seen by no one, here or in the client: logs are proven present, never complete.

**A sign-in to the system's proxy ends a wait however recent it is** (`asked.ts`, `chain-source.ts`). A person asking again ends the
wait after a failed checkpoint fetch at most once in ten seconds, which protects the servers; an attempt the proxy refused never
reached them, so the next start after a sign-in fetches at once, and a client that had failed to start is told to try again.
