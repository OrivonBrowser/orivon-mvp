# ADR-0216: The Gnosis light client is a Helios build of Orivon's own

- **Status:** proposed
- **Date:** 2026-11-05
- **Type:** security / architecture
- **Decided by:** owner, for compiling Helios from source with Gnosis patches ("Yes, compile it",
  2026-11-05). AI recommendation, for the rest: the trust model, the replacement for npm
  provenance and the method-by-method limits below.

## Decision

Orivon's Swarm node reads Gnosis Chain through a light client that checks what it is told. No
published light client works on Gnosis Chain, so Orivon builds one from Helios, the program
[`ADR-0031`](ADR-0031-helios-is-the-light-client.md) already admits for Ethereum:

- **The source** is a fork of `a16z/helios` at tag `0.12.0`, on a branch of its own, carrying a
  few small commits: the slot time becomes a parameter of the consensus preset (the shape of
  upstream pull request 809), a Gnosis preset is added (16 slots per epoch, 512 epochs per sync
  committee period, 8 withdrawals per payload, 5 second slots), a `gnosis` network (chain 100, its
  genesis and its fork schedule), a builder that chooses the preset by network, and a `gnosis`
  network name in the WebAssembly class. Mainnet, Sepolia and Hoodi behave as at `0.12.0`.
- **The build** is one script that takes every path from the environment and produces the
  `wasm-bindgen` package for the web. It builds twice from a clean tree to the same bytes, and the
  SHA-256 of the WebAssembly file is recorded in the fork's `orivon/README.md`.
- **It ships beside the npm package**, never instead of it: `.eth` names keep `@a16z/helios`
  `0.12.0` exactly as `ADR-0031` admits it. The Gnosis build is a second WebAssembly file, loaded
  only when something needs Gnosis, in the verifier host, under the same network allowlist.
- **What replaces npm provenance for this one package.** `ADR-0031` requires the package's
  provenance attestation to be checked on every bump. A build of Orivon's own has none, so the
  conditions are: the fork's tag and branch, the patch commits one by one, the reproducible build
  and its recorded hash, and a rebuild from a clean tree whose hash must equal the recorded one.
  The check is repeated at every bump of the Helios base and
  before every release that carries a new build.
- **No root is shipped.** The client is always given a checkpoint chosen at run time: the root two
  consensus servers agree on at each start, or the person's own consensus server when they named
  one. The `gnosis` network has no built-in checkpoint, and a client that is not given one refuses
  to start.

Loading the built package in the verifier host, the settings rows and the provider are later
packages; this decision is about what the build is and what it may be trusted for.

## Context

The built-in Swarm node reads the chain through an Ethereum-shaped interface, and the chain it
needs is Gnosis Chain. A page or a node that is told a Gnosis balance by an RPC server has only
that server's word, which is what a light client exists to remove. The candidates were read from
source and the servers probed:

- **Helios has no Gnosis support upstream.** An open pull request of 2024 was never merged, and a
  September 2026 issue and pull request ask for the slot time as a parameter of the preset; the
  upstream maintainers say the consensus crate is already used as a library on Gnosis. Configuration
  alone cannot do it: the preset (slots per epoch, the length of a sync committee period, the
  withdrawals limit that changes the payload's tree hash) is fixed at compile time, the slot time
  is the constant 12 in four places, and the JavaScript constructor accepts only network names it
  knows. With a 12 second clock every fresh Gnosis update is `invalid timestamp`, because the
  chain is 2.4 times faster.
- **The only other client with Gnosis in its configuration** (Lodestar's light client and prover)
  has its light client and prover in a repository with one commit, proves four of the nine methods
  the node calls, runs an Ethereum VM two forks old, and takes a native BLS library first. It is
  not a base Orivon should adopt for a security boundary.
- **A shipped checkpoint cannot work.** The weak subjectivity period computed from the Electra
  formula and the live Gnosis numbers is about 460 epochs, 10.2 hours; mainnet's is about 15 days.
  A root bundled in a release is dead before it is installed, and a laptop asleep overnight is past
  the limit on waking.

## Alternatives considered

**Lodestar's light client and prover.** See Context: a repository with one commit, four methods of
nine proven, an old VM, and a native BLS dependency that would need an override to pass Rule 8.
It would be our own code for receipts and logs anyway.

**A light client written here.** The sync-committee protocol and EVM state proofs are the kind of
subsystem Rule 6 says not to reinvent.

**No light client: the Gnosis RPC servers' word.** Same reason as `ADR-0030` for `.eth`: the
server decides what the chain says. The Swarm node pays for storage from this chain.

**Waiting for upstream Helios to support Gnosis.** Nothing in the upstream tracker has a date. The
patches are small and shaped like the upstream pull request, so a later upstream merge removes
patches instead of adding conflicts.

**Patching the npm package's WebAssembly.** The preset is compiled in; there is nothing to
configure and no honest way to edit a compiled module.

## Reasoning

Helios does the whole job (verified headers, account and storage proofs, a local EVM for calls,
receipts and logs checked against the header) and its consensus code is a library that takes the
preset as a type. The Gnosis difference is a handful of constants, and the tests in the fork
prove them against the chain: the constants are compared one by one with the beacon node's own
`/eth/v1/config/spec`, `/eth/v1/beacon/genesis` and fork schedule, recorded from a live server,
and the recorded bootstrap, updates and finality update verify under a fixed clock. A tampered
signature, a changed participant set, a changed header, state root or branch, a wrong genesis
root, another network's fork versions, the mainnet preset and a 12 second clock each fail, and
each for the reason named in the test.

The built package was loaded in Node 24 outside Orivon. It started from a finalized root that
both servers agreed on, synced in 2.3 seconds, proved the head (block 49,124,999) and the code of
WXDAI against the state root, and refused a root 12 hours old with `checkpoint is too old`.
A build takes about 3.5 minutes and 1.3 GB on 8 cores (rustc 1.98.1, wasm-bindgen 0.2.100, wasm-opt
version_133). Two clean builds of the final tree, from fresh clones at different paths with their own
target directories, gave byte-identical files.

The first runs of the package inside Orivon against the live chain found that it refused the
receipts of every Gnosis block that holds a blob transaction, and (before the first fix) of every
block, so `eth_getLogs` and `eth_getTransactionReceipt` never answered over a window. Its check of
a receipt's metadata compared the `blobGasUsed` a server reports (a 0 in every receipt, on some
Gnosis Chain servers) with the absent field of a transaction that has no blobs, and it computed the
price of blob gas with Ethereum's floor of 1 wei where Gnosis Chain's is 1 gwei. A check of the
price also used Ethereum's update fraction (3338477 in Cancun, 5007716 in Prague) where Gnosis Chain's
blob schedule, with a target of 1 blob and a maximum of 2, has 1112826 in both (Nethermind's Gnosis
chainspec, `blobSchedule`; gnosischain/specs, `dencun.md` and `pectra.md`): once blob gas was in
excess, every receipt of a block that held a blob transaction would have been refused. The fork now
treats a 0 and an absent field alike for a transaction without blobs, since the field is not part of
the receipt the trie root proves, and takes the floor and the update fraction of each fork from the
chain's fork schedule, for the receipt check, `eth_blobBaseFee` and the EVM of a local call alike.
All have tests that run natively, among them a receipt with blob gas in excess that the earlier
tree refused. The package built from that tree has these SHA-256 values, which the pin file of the
browser lists: `index_bg.wasm` `034198debb695f2909bc328852d85e4cf53170b381c211b0a85ee5041ddc2576`
(3,191,186 bytes) and `index.js` `0dc3ab81a08156e12fdc79c5ef4d3261b8884f5932aad223db42dab4ecff92e2`.

A fork shipped as a second package leaves `.eth` untouched: if the Gnosis build is withdrawn, the
`.eth` light client is as it was.

## What the client proves, per method

The nine methods the Swarm node calls, as the patched Helios 0.12.0 implements them:

| Method | Proven by | Not proven |
|---|---|---|
| `eth_chainId` | A constant (100); the client accepts committee signatures only under Gnosis's genesis root and fork versions | Nothing about the execution server's answer: the chain check on the execution side stays, widened to chain 100 |
| `eth_blockNumber` | The number in the execution payload header of the committee-signed head | The head can reorganise; `finalized` lags about two epochs (160 seconds) |
| `eth_getBalance`, `eth_getTransactionCount`, `eth_getCode` | An account proof against the state root of a verified header; code against the proven code hash | `pending` (answered as `latest`); a block older than the execution server's proof window (32 to 750 blocks across the servers measured) is refused, and one older than 8191 blocks cannot be proven at all |
| `eth_call` | A local EVM run over proven account and storage state | That the local EVM equals Gnosis's for every contract (same opcodes since Shanghai; not measured) |
| `eth_getTransactionReceipt` | The receipts trie root equals the header's receipts root and the transaction is in the transactions trie | A transaction older than 8191 blocks (11.4 hours) |
| `eth_getLogs` | Every log returned is found in a proven receipt of its block | **Completeness**: a server can leave logs out and the client cannot tell. A balance that matters is read with `eth_call` and `balanceOf` |
| `eth_sendRawTransaction` | Only that the returned hash is the hash of the bytes sent | Whether the server relayed it: the receipt confirms |
| `eth_blobBaseFee` and the `BLOBBASEFEE` opcode | The excess blob gas of the proven header, priced by Gnosis's own floor (1 gwei) and update fraction (1112826) | Nothing here uses them; a blob-parameter-only fork Gnosis may schedule later changes the fraction, and the fork's schedule must then be updated |

## What a lying server is shown

Answers recorded once from the chain's servers (`test/fixtures/gnosis-chain/answers.json`, made by
`test/web3/record-gnosis-answers.test.ts`) are replayed to the shipped build, whole and then with one
field of one answer changed. The client's clock stands at the instant of the recording (a test build only), so the
checks that compare against the time are made, and the same recording is refused under the true time
because its checkpoint is past its age. Each row below is a unit test of the client
(`light-client/tests/gnosis-lying-server.test.ts`) that asserts the changed answer was served and the client's refusal is for
that change. Six of them (a balance, a node of a storage proof, a log, a field of a receipt, the hash of a block, the
signature of a finality update) are also run through the real shell, with a page reading
(`test/integrations/e2e-gnosis-net-lying-server.test.ts`).

| The server changes | A page reads | The client refuses with |
|---|---|---|
| A balance in an account proof | `getBalance` | `invalid account proof for address` |
| A transaction count in an account proof | `getTransactionCount` | `invalid account proof for address` |
| The code of a contract | `getCode` | `code hash mismatch for address` |
| A node of a storage proof | `call` (a token balance) | `invalid storage proof for address` |
| The value a storage proof is for | `call` (a token balance) | `invalid storage proof for address` |
| The data of a log | `getLogs` | `missing log for transaction` |
| A field of a receipt among a block's receipts | `getLogs`, `getTransactionReceipt` | `receipts root mismatch for block` |
| The hash of the block holding a transaction | `getTransactionReceipt` | `historical block does not match requested block` |
| A field of an older block's header | `getLogs` | `block validation failed: hash mismatch or invalid block structure` |
| The hash the history contract holds for an older block | `getLogs` | `invalid storage proof for address` (the history contract) |
| A field of the newest block's header | any, at start | `failed local hash validation` |
| The signature of a finality update | any, at start | `invalid sync committee signature` |
| The participation of a finality update | any, at start | `insufficient participation` |
| The state root a finality update names | any, at start | `invalid finality proof` |
| The execution block a finality update names | any, at start | `invalid execution payload proof` |
| A key of the sync committee the bootstrap names | any, at start | `invalid current sync committee proof` |
| A key of the next sync committee an update names | any, at start | `invalid next sync committee proof` |

A page is told `unavailable` in each case, in the wording every failed call has, and never the changed value; the
host's own reply carries the refusal. A log left out of an answer is not noticed, which the table of methods says
under `eth_getLogs` (a test asserts that limit). The receipt a page is given is the proven one:
a field the server changes in the receipt it was asked for is not in the answer.

## Measured against the chain

`src/packages/helios/e2e/e2e-gnosis-net-live.test.ts` (opt-in, `ORIVON_LIVE_ETH=1`) reads the live chain through a page's
`GNOSIS_NET_0_1` handle in the real shell, on a Linux x64 desktop on a home connection, the default servers
and a checkpoint fetched at the start. Each figure is the page's call from asking to answer, over four runs
(the range is the fastest and slowest):

| Call | Milliseconds | Notes |
|---|---|---|
| First read (fetch a checkpoint, start the client, sync) | 3700 to 4300 | The client waits for its sync inside the first call |
| `chainId`, `blockNumber` | 60 to 110 | |
| `getBalance`, `getTransactionCount` | 60 to 175 | |
| `getCode` | 160 to 230 | |
| `call` (`decimals()` of WXDAI) | 260 to 350 | |
| `getLogs`, 41 blocks of WXDAI `Transfer` | 2200 to 4100 | About 430 logs, each found in a proven receipt |
| `getLogs`, 1024 blocks of the postage stamp contract | 3300 to 5700 | 58 to 103 logs, checked in six pieces (five runs) |
| `getLogs`, 64 blocks of WXDAI `Transfer` | 3300 to 4200 | About 630 logs, checked in three pieces (two runs) |
| `getLogs`, 1024 blocks of WXDAI `Transfer` | 1300 to 2600 | (two runs) Refused with the code `limit` and words that ask for a smaller range of blocks: one block of these costs about 70 ms of checking, so the range needs about 70 s against the call's 30; the host reads the pace of each piece and refuses when the rest cannot be checked in time (its Design notes give the limits and how they were measured) |
| `getTransactionReceipt`, a transaction from those logs | 250 | Proven against its block's receipts root |
| `sendRawTransaction`, signed for chain id 1 by a key that holds nothing | 185 to 205 | The server refuses; the page is told `invalid`, the send is made once, and the transaction's receipt is not given afterwards |

The client cannot prove a transaction absent, so the receipt of the refused transaction is answered
`unavailable`, never as a receipt. Nothing here was measured on Windows or macOS; `docs/planning/integrations-practice-tests.md` asks for those figures.

## Trust model

- **No shipped root.** A checkpoint older than about 10 hours is unsafe on this chain, so no
  release can carry one. The client's `gnosis` network has no built-in checkpoint and refuses to
  start without one, and it refuses a checkpoint older than 10 hours instead of logging a warning.
- **The root is what two operators agree on at each start**: the verifier host asks the two
  keyless consensus servers measured (`rpc-gbc.gnosischain.com` and
  `gnosis-beacon-api.publicnode.com`, which are separate operators serving byte-identical
  light-client data) for the newest finalized root both serve, and starts only when they agree.
  This is weaker than a root shipped by a release and checked by reviewers, and the page that
  names the servers has to say so. The person's own consensus server replaces the
  two, and is the stronger root.
- **Both servers run one client, Lighthouse**, so a bug in it is a shared failure. No keyless
  Gnosis test network serves the light-client routes, so the live checks run on mainnet only.
- **After the root, the chain is checked by signatures**: the sync committee of 512 validators,
  period by period, under Gnosis's genesis root and fork versions. An offline gap longer than the
  weak subjectivity period forces a fresh root, because the client would otherwise follow a chain
  that old committees can no longer vouch for.

## Consequences

- **A second WebAssembly file in the install**: 3.19 MB (3,191,523 bytes), beside the npm package's 3.3 MB.
- **Every bump of the Helios base is a review of the patches** and a rebuild whose hash is
  compared with the recorded one. The patches are listed commit by commit so that a rebase shows
  what upstream absorbed. If upstream merges the slot time as a preset parameter, the first patch
  disappears.
- **Polling is faster**: one request a 5 second slot, about 63 MB an hour at the measured block and
  update sizes (an estimate, not a measurement), so the client is started when something needs Gnosis and
  stopped when it is idle.
- **A proof window the person cannot widen**: the execution servers prove state only for a few
  dozen to a few hundred blocks back, and the client fails over from one server to the next.
- **Receipts and transactions older than 11.4 hours cannot be authenticated** by the history
  contract the client uses (8191 blocks of 5 seconds).
- **A proposal can end the design for both chains**: EIP-8390 (Draft) removes the sync committee,
  and every Altair light client with it, `.eth`'s as well.

## Risks

- The build ran on one toolchain (rustc 1.98.1; the upstream tag pins 1.94.0 and its published
  package was built with that). A different compiler gives a different file: the recorded hash
  belongs to a toolchain version, which `orivon/README.md` names.
- Any Gnosis-only EVM difference beyond the blob price (made from the chain's own floor and update
  fraction) is unmeasured; an `eth_call` of a contract that depends on one could answer differently
  from the chain.
- The weak subjectivity period is computed from the specification's formula and live validator
  totals, not read from a client. The 10 hour limit is that number rounded down.
- The proof window of the execution servers is wide in range (32 to 750 blocks) and not
  guaranteed.
- Logs are proven present, never proven complete.

## Reversibility

- **Cost to reverse:** cheap. The Gnosis client sits behind one provider in the verifier host; the
  `.eth` light client does not share its WebAssembly file.
- **What would make us revisit:** upstream Helios merging Gnosis support (then Orivon moves to the
  published package and this build is dropped), a second light client that passes the same tamper
  tests on Gnosis, a rebuild that does not reproduce the recorded hash, or EIP-8390 (or any
  change of the light-client protocol) landing.
