# ADR-0148: Pages read Ethereum through the verifier

- **Status:** accepted
- **Date:** 2026-10-23
- **Type:** architecture / security
- **Decided by:** owner (reads through `ETH_NET_0_1_READONLY`); AI recommendation for the bounds below
- **Amends:** [ADR-0031](ADR-0031-helios-is-the-light-client.md) (the light client also answers reads a page asks for,
  not only the proofs of `.eth` names)

## Decision

The verifier host answers a page's read of Ethereum, asked through `ETH_NET_0_1_READONLY`, with the light client it
already runs. Nothing in a page reaches an RPC, a gateway or the light client itself.

- **Reads only.** The host serves a closed list of methods (`eth_chainId`, `eth_blockNumber`, `eth_getBlockByNumber`
  and `ByHash`, `eth_getBalance`, `eth_getTransactionCount`, `eth_getCode`, `eth_getStorageAt`, `eth_call`,
  `eth_estimateGas`, `eth_gasPrice`, `eth_maxPriorityFeePerGas`, `eth_feeHistory`, `eth_getTransactionByHash`,
  `eth_getTransactionReceipt`, `eth_getLogs`, `eth_getProof`) and checks the shape of each one's parameters before the
  client is asked: a block is a number or `latest`, `safe`, `finalized` or `earliest`, never `pending`; a call carries
  no state override and at most 128 KiB of data; a log query covers at most 1024 blocks, 32 addresses and 4 topics, is checked in pieces, and is refused with words that ask for a smaller range of blocks when its logs cannot be checked in the call's time. A
  broadcast is not in the list: [`ADR-0167`](ADR-0167-a-signed-transaction-is-broadcast-once.md) is its own decision. `eth_feeHistory` is in the list, yet the light client
  has no case for it, so the host asks the execution servers for it through the light client's failover
  (`light-client/server-ask.ts`), as it asks them for a list of logs; the answer is a fee estimate nothing proves, as `eth_maxPriorityFeePerGas` is. The rest of the list is read from the light client's own method table.
- **The route decides the client.** A read for a website in a tunnel's profile is answered by that tunnel's light
  client (the one that proves its names), started at its first use, and leaves through that tunnel. Any other read is
  answered by the shared client. When the person runs the light client outside the tunnel, the shared client still
  proves names there, but a page's read never leaves from this computer's address: a tunnel-profile website's is
  answered by its tunnel's client, and with the whole browser on the tunnel every other website's by a client of its
  own that leaves by the tunnel, because the addresses and contracts a read names would otherwise be linked to the
  person's real address.
- **The answer says how it is known.** Each answer names who gave it, whether the light client checked it against the
  consensus it follows (`proven`), and the block it was read at when that is known. Only the methods whose answer the
  client checks are reported proven: a fee estimate, a log query and a proof are reported unproven.
- **CCIP-Read is followed in the host.** An `eth_call` that reverts with `OffchainLookup` is followed as EIP-3668
  says, through the fence a name's lookup already passes (`egress.ts`: https, port 443, public unicast addresses, no
  credentials, a size and a time cap, a redirect only within the origin), at most 4 lookups for one call, 30 seconds in
  all, every call of it pinned to the block the first was read at, and the sender checked. A call told not to follow
  answers the revert data of the lookup instead.
- **Test builds** may name a loopback JSON-RPC endpoint that answers in place of the light client. It proves nothing
  and says so in every answer.

## Context

A site that asks for `ETH_NET_0_1_READONLY` needs Ethereum state the person can trust without trusting a server it
chose. The host already proves state for names; asking it for a balance or a call is the same machinery, and the
alternative, a page reaching an RPC, would show the person's addresses and contracts to a server nobody chose and bypass
the tunnel choice.

## Alternatives considered

- **The page follows an offchain lookup itself.** Rejected: a gateway the resolver contract names would see the
  person's address and be reached outside the fence.
- **Any method passes, and the light client decides.** Rejected: a method that writes, or one that needs a block the client
  cannot prove, would reach a server the light client was only meant to follow the chain through.
- **Report every answer proven.** Rejected: a page that decides what to trust by the flag would trust an answer
  nothing checked.

## Reasoning

One list in one place, checked before the client is asked, keeps a hostile page from using the host as a proxy. The
proven flag is conservative on purpose: listing a method as unproven costs a page a warning, listing it as proven
when it is not costs a person their trust.

## Consequences

- A page's reads reveal to the execution RPC (or the tunnel's far end) the addresses and contracts it asks about, and
  to a CCIP-Read gateway the query an offchain lookup makes. `docs/privacy/outbound-requests.md` rows 4 and 9 say so.
- A tunnel-profile website's first read starts a light client, which takes as long to sync as a name does.
- Which methods the client checks is read from Helios by hand and kept in `eth-rpc-params.ts`; a bump of Helios
  re-checks the list.

## Reversibility

- **Cost to reverse:** cheap. The list, the bounds and the reply are in `src/protocols/verifier-host/eth-rpc*.ts`.
- **What would make us revisit:** a Helios release that proves more methods; a broadcast, which is its own decision.
