# ADR-0217: The Swarm node reaches the chain through one import of the browser

- **Status:** proposed
- **Date:** 2026-11-05
- **Type:** architecture / security
- **Decided by:** owner (the Swarm node reaches the chain first, 2026-11-05); AI recommendation for the shape below
- **Relates to:** [ADR-0167](ADR-0167-a-signed-transaction-is-broadcast-once.md) (a signed transaction is sent once), and to
  the local-node host, which gives each kind its imports

## Decision

The Swarm node, which has no HTTP client under `wasm32-wasip2` and is given no `wasi:http`, reads and writes the chain
through one function the local-node host gives it and no other kind: `orivon:node/chain` `request` takes one JSON-RPC
request as text and answers the response as text, or a reason. The host answers it with a promise that the component's
glue lowers through JSPI.

- **The answer is a call of a standard code.** The node's nine methods (`eth_chainId`, `eth_blockNumber`,
  `eth_getBalance`, `eth_getTransactionCount`, `eth_getCode`, `eth_call`, `eth_getLogs`, `eth_getTransactionReceipt`,
  `eth_sendRawTransaction`) become the function of the same name of `GNOSIS_NET_0_1`, and
  the call is made through the standards' router as the browser itself. No address of a chain RPC is in the product; until
  a provider answers the code, every call is `unavailable`, which the node reads as "no chain configured".
- **Nothing else is served.** Another method, a malformed request or a batch answers a JSON-RPC error. No error the host
  makes is `-32000`, the code the node reads as "this source cannot cover the request" and answers by sending the same
  request to its own URL; for a transaction that is a second broadcast.
- **Each call is bounded and made once.** The node waits on one thread while a call is pending, so a call is stopped after
  twenty seconds (*provisional*; the answer times of the first provider settle it), by the process and by main, and an
  answer that comes later is dropped. `eth_sendRawTransaction` is asked once and never retried, and a timeout's reason
  says the transaction may have been sent.
- **Main treats the process as hostile.** It serves nine named functions, at most eight calls at a time, a function name
  and an argument list of bounded size, and stops every call when the process goes.
- **`eth_getLogs` is bounded by the node.** The code refuses a range over 1024 blocks and the host refuses it in words
  that name the range, so the node narrows its own window; the node's requests are not split. The browser checks a window
  of more than sixteen blocks in pieces and refuses with `limit` one it cannot check in the call's time, which the node
  reads as a window too wide.

## Context

Ant's chain client sends JSON-RPC with `reqwest`, which the WASI build drops, and answers only through an embedder's
transport that runs on a blocking thread this host does not have. Publishing to Swarm (buying postage, stamping) needs
chain reads and one transaction. Orivon refuses `wasi:http` to a component on purpose: a component reaches a network through
a standard code, as an integration component does through `orivon:integration/uses.call`.

## Alternatives considered

- **Give the node `wasi:http` and a list of chain RPC addresses.** Rejected: it puts an address of a third party in the
  product, bypasses the person's order of providers, the light client's proofs and the router's accounting, and widens the
  one thing a component is refused.
- **A begin-and-poll import (begin returns an id, poll returns the answer) instead of JSPI.** Not needed: a live run with a
  call held for two and for five seconds kept the node's peers, answered a page read in flight, and held `/health` until the
  call ended. It stays the way out if a longer hold ever costs peers.
- **A transport installed by the node's `main` that serves from the host.** Rejected: Ant runs it on a blocking pool, which
  traps without threads.
- **Split `eth_getLogs` in the host.** Rejected: the node already narrows its window on a refusal, and splitting would
  hold the node's thread for several calls at once.

## Reasoning

One import with the shape of the protocol the node already speaks keeps the node's change to one function, and the host's to
a pure mapper in front of the router. The router is where the person's providers, the light client and the rate limits
already are, so the node gets them without a second path to the chain.

## Consequences

- The node's thread is stalled for the length of every call. Its scan of the wallet's history asks for tens of thousands of
  1024-block windows one after the other if a chain endpoint is configured and the scan is not turned off; that load is the
  configuration's to bound.
- The router's bucket for the browser's own calls (eight a second) is what the node's rate meets; a provider of the code
  may raise it for this code.
- A build of the node that lowers the import synchronously does not start, and the host names the transpile command; a build
  from before the import starts and never reaches the chain.

## Reversibility

- **Cost to reverse:** moderate (one WIT function, the mapper and the answerer)
- **What would make us revisit:** a call longer than a few seconds that costs the node its peers, or a provider of the code
  that cannot answer within the bound.
