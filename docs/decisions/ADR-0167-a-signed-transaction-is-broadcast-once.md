# ADR-0167: A signed transaction is broadcast once

- **Status:** accepted
- **Date:** 2026-10-29
- **Type:** architecture / security
- **Decided by:** owner (a single send, with no failover of `eth_sendRawTransaction`); AI recommendation for the outcomes below
- **Amends:** [ADR-0031](ADR-0031-helios-is-the-light-client.md) (the execution RPCs are tried in turn for a read; a
  signed transaction is sent to one of them, once)

## Decision

A site granted the `broadcast` group of `ETH_NET_0_1` sends a transaction it signed through
`sendRawTransaction`, and the verifier host puts it on the network with one `eth_sendRawTransaction` request to one
execution RPC. The request is never repeated to another RPC, by the host or by the browser's providers, except once, for a
refusal that is a server's own policy (the second bullet below).

- **One server, chosen once.** The server is the first, in the person's order, that answered the light client within
  the last minute; when none did, the first of the list. The request goes by the route of the light client that answers
  that site's reads, so a site in a tunnel's profile sends through its tunnel (`light-client/single-send.ts`).
- **The failover refuses it.** `rpc-failover.ts` tries the first endpoint of any request that carries
  `eth_sendRawTransaction` and returns that outcome, so a send that ever reached the light client's own fetch is not
  repeated either. A unit test counts the requests.
- **A refusal that is the server's policy goes to one other server, once.** A server refuses a transaction for a reason of the
  transaction (its funds, nonce, gas, sender, chain or type) or for a reason of its own: a pool that holds no transaction at
  that fee, or a quota. Only the second says nothing of what another server would answer, so for `underpriced`,
  `rate-limited` and `other` (`light-client/send-refusal.ts` reads a refusal into one word of a fixed list, a server too busy to
  read the request, status 429, is `rate-limited`, and `other` is a refusal no pattern names, which may be one server's quirk) the
  same signed bytes go to the first other server that answered lately, or the first of the others. Nothing is sent a third time,
  a refusal that is the transaction's own (funds, nonce, gas, sender, chain, type, a fee over what a server lets one transaction
  cost) is never sent again, and a send that left and got no answer is never sent again. It is safe for the reason a send is safe
  at all: the bytes and their hash are the same, and a server that has them answers `already known`. The word of the refusal,
  never the server's text, reaches the log, the page's error (EIP-1474's -32003, "Transaction rejected") and the report. A refusal
  read as `other` also keeps what the server said, in the log and the report and never in the page's error, with every `0x` run
  and every run of more than six digits taken out and the rest cut at 120 characters, so an address and an amount never reach
  them and a person can say what the server said.
- **Each outcome says what it is.** The answer is the keccak-256 hash of the raw transaction, which the browser computes
  itself. A server that already has the transaction (`already known`) is a success with the same hash. A `nonce too
  low` is checked once against the receipt of that hash at the same server: a receipt means the transaction was mined
  and the answer is its hash, none means another transaction took the nonce and the send is `rejected`. Any other
  error of the server is `rejected`. A request that left and got no usable answer (a dropped connection, a status, text
  that is not JSON-RPC) is `undetermined`: the network may hold the transaction.
- **A provider that may have sent never lets another send.** The built-in provider answers `invalid` for a `rejected`
  or `refused` send, `unavailable` only when the host says nothing was sent, and `timeout` for anything else, because
  the router tries the next provider after an `unavailable`. The page reads the transaction by its hash and sends it
  again only if it is not there; sending the same bytes again is safe, since a server that has them answers `already
  known`.
- **Bounds.** The transaction is at most 128 KiB of hexadecimal, at least one byte, and is checked before any server is
  asked. The send is not an answer the light client proved and says so.
- **Who may.** The group is risk 4, section write: the person is asked in the code-grant question like any other write,
  and a website in a tunnel profile or an installed app on a tunnel sends only through that tunnel or not at all.
- **The light client provides the code.** `builtin:helios` provides `ETH_NET_0_1` as well as its `READONLY` profile, so a
  site that asks for the whole code finds a provider. No module changes.

## Context

A signed transaction moves money, so sending it twice is a different harm from reading twice. The light client's
failover exists so a read survives an RPC with a short proof window; a transaction that an RPC answered with an error
may still have been accepted (a reply lost on the way), and the next RPC would then hold the same transaction, or a
replacement of it. The owner's rule: one send, no failover.

## Alternatives considered

- **Let the failover send to every RPC.** Rejected: it repeats the send of the same money to servers that do not share a
  pool, and a lost reply would hide that one of them had it.
- **Send to several RPCs at once for reach.** Rejected for the same reason, and it shows the transaction to more
  servers than necessary.
- **Answer the server's hash.** Rejected: a server that answers another hash would hand a page a hash it can wait for
  for ever. The hash of the bytes is known without asking.
- **Send through Helios's own `eth_sendRawTransaction`.** Rejected: it goes through the failover, and Helios checks
  nothing about a send.
- **Retry the same server on a timeout.** Rejected: the page can do it knowingly, by its hash; a retry here is a second
  send the person did not see.
- **Send to another server after any refusal.** Rejected: a refusal that is the transaction's own is the same at every
  server, and one that left no answer may have been taken. Only a refusal the server chose for itself is sent on.

## Reasoning

One request and a closed list of outcomes leave a transaction sent at most once by the browser, and the page with
enough to know whether to try again. The cost of a lost reply is a page that asks the chain, which it does anyway.

## Consequences

- The execution RPC that takes the transaction sees it, the address it comes from and the time before the network does.
  `docs/privacy/outbound-requests.md` has the row and `docs/privacy/notice.md` the line.
- A send fails `timeout` rather than `unavailable` once it may have left, so a second provider the person ordered after
  Orivon's never gets a chance to send it. A person who prefers another provider puts it first in their order.
- The receipt a server shows for a `nonce too low` is not proven by the light client; it only decides which error the
  page is told, and the page can prove the receipt itself with `getTransactionReceipt`.

## Test networks

Sepolia and Hoodi are read and sent to through the same codes, behind Settings, Developer, "Ethereum test networks in the
wallet" (`developer.ethTestnets`, off as it starts). It is a developer setting and not a feature of the wallet: a test
network holds no value, and its light clients cost memory and connections a person who never builds an app should not
pay.

- **One lazy Helios for each network and route.** A client starts at the first read of its network, with its own
  endpoints (`TESTNET_ENDPOINTS`), its own lane names (`https://direct-sepolia-execution.orivon.invalid`, so the
  dispatcher keeps the lanes apart) and its own shipped checkpoint (`sepolia-checkpoint.json`, `hoodi-checkpoint.json`).
  A test network's client reports nothing to the shell's status, so its sync and checkpoints are never shown as
  mainnet's. Switching the setting off restarts the host, which frees them.
- **A page names no network.** The wallet asks the host for a read with a network, and an answer for a test network says
  so in `answeredBy.network`, so a read of a test network cannot be shown as a mainnet read. An unknown network is
  refused before any server is asked, and with the setting off the answer is `unavailable`, "test networks are off".
- **A send is as on mainnet.** One request to one server, never repeated, by the route of the client that reads that
  network.
- **A checkpoint is part of a release.** A shipped checkpoint older than the light client accepts, or a clock behind it,
  leaves that network off with the reason, as on mainnet, and `node scripts/data/refresh-eth-checkpoint.mjs --network
  <sepolia|hoodi> --write` makes a new one at release. The script asks the same servers the browser does.
- **Provisional: Sepolia's light client syncs only in the minute after its server publishes a finality update.** Helios 0.12.0
  syncs Hoodi in about a second, from the shipped checkpoint or a fresh one, and Sepolia in about a second from a checkpoint
  fetched a moment before. Helios refuses a newest block over 60 seconds old, and its newest block is the attested header of the consensus
  server's latest finality update. Hoodi's server (publicnode) publishes one every slot. Sepolia's (Lodestar, the only servers
  found that serve light client data over https) publish one when finality moves, once an epoch of 6.4 minutes, so a client
  started in the other five minutes fails with "out of sync" and starts again, within thirty seconds. The same server bootstraps
  only the checkpoint finalized last ("syncCommitteeWitness not available" otherwise), so a client asks the shell for a new
  checkpoint each time it starts or starts again, fetched by the rule that chose the config's, and a try in the minute after an
  update can succeed. A test network's client on a tunnel route keeps its config's checkpoint, since the ask carries no route. A Sepolia read can therefore answer `unavailable` with the light client's reason for up to about six minutes.
  What would settle it: a Sepolia consensus server that publishes every slot over https
  (Nimbus' `unstable.sepolia.beacon-api.nimbus.team` does, over plain http only).
- **Tested with a local chain.** The end-to-end specs answer a network from fixture endpoints, and an opt-in spec
  sends a signed transaction to anvil in Docker (`test/support/devnets/`), which is a real node that mines.

## Reversibility

- **Cost to reverse:** cheap. The method, its bounds and the outcomes are in `src/protocols/verifier-host/eth-rpc*.ts`,
  `light-client/single-send.ts` and `src/main/standards/builtin-providers/eth-net.ts`.
- **What would make us revisit:** a second broadcast path (a Bitcoin send has its own), or an RPC that is found to drop
  transactions it answers `already known` for.
