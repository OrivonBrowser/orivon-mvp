# ADR-0172: Bitcoin reads go through a built-in Esplora node labelled Connection L1

- **Status:** accepted
- **Date:** 2026-10-29
- **Type:** product / architecture
- **Decided by:** owner

## Decision

`BTC_NET_0_1` is answered by a built-in network node, `mempool.space (Bitcoin)`, that asks the Esplora API of mempool.space and, when it cannot answer a read, of blockstream.info.

- **Reads fail over, a broadcast never does.** A read goes to the first server and moves to the second on a failed connection, a status other than a success (mempool.space answers some routes with 203), 400 or 404, a body that fails or stalls after its headers, an answer that is not what it should be, or more than 1 MiB. A broadcast is one POST of the signed transaction to the first server. The client's failure is `unavailable`; the node answers it `timeout` (the explorer's 400 stays `invalid`), because the router offers a call to the next provider on `unavailable` and the transaction may have reached the network. It is not repeated and not offered to another.
- **It is routed under an identity of its own.** The node's fetch is HTTPS over a SOCKS5 route signed in as `local-node:esplora` while the whole browser is on the tunnel and "Use tunnel to run network nodes" is on, as the local IPFS and Swarm nodes are, and it has no way out when that route is gone. Otherwise it leaves as the local nodes do beside the tunnel, in the session that follows the system's proxy alone, never around it. It never uses the shared identity of Orivon's own requests, nor a site's or an integration's.
- **It serves a site only where the verifier would.** A call made for a website on a tunnel of its own is answered only while the nodes may serve that tunnel's sites; one made for an app routed through a tunnel is `unavailable`. Both the integration that asks and the site or app it asks for are checked.
- **The label is Orivon's.** The row reads `Connection L1 · Orivon`: a public server answers and nothing checks what it says. A score provider's connection subject replacing it is *provisional*: a built-in has no content to publish one for, and a subject defined for a built-in node would settle it. A node a third party installs never labels itself.
- **The servers learn what is asked.** The addresses and transaction ids a site asks about, and so the balance and history of those addresses, are in the requests. The read group's `learns` line says so ("the addresses and transactions the site asks about"), and the privacy inventory and notice carry the row.
- **Where it lives.** `src/protocols/esplora/` holds the durable client over an injected `fetch`; `src/main/network-nodes/` holds the nodes the main process runs under their own names, with `builtins.ts` as the one list a later node appends to.

## Context

The owner's answer for `BTC_NET_0_1` was a built-in Esplora node, routed, labelled Connection L1. Bitcoin has no light client Orivon ships, and a wallet needs balances, history, fees and a broadcast before it can be useful. The Ethereum light client answers from a node Orivon runs; for Bitcoin, the practical first answer is a public explorer, and the person must be told plainly that it is one.

## Alternatives considered

- **A Bitcoin light client (Neutrino or a compact-filter client).** Rejected for now: no mature JavaScript or WebAssembly client exists that the build can pin without a native module, and it would delay every wallet feature. It can be added as a second node beside this one.
- **Asking the explorers with `ownFetch` or a site's route.** Rejected: both carry an identity that is not the node's (the shared one, or the site's), so the explorer could link the node's requests to a site and a site's to each other. A node has an identity of its own, as the local nodes do.
- **Failing a broadcast over to the second server.** Rejected: a second send of the same spend after an ambiguous failure could be a different outcome, and the page would have no way to tell which server holds the transaction.
- **Cutting an address's history short at the module's limit.** Rejected: a page adds a history up, so a history that stops early is a wrong balance. Past 1000 transactions the call is `limit`.
- **Letting the node label itself.** Rejected: a provider never says how well connected it is.

## Reasoning

A public explorer is the smallest thing that answers every function of the module and works on all three systems with no native code. Giving it a route identity of its own keeps the tunnel's promise (the person's address hidden, requests of different parties not linkable by the server), and the label states what is true of it, so a person can put a better node before it.

## Consequences

- A person with the tunnel on and the nodes following it reads Bitcoin through the tunnel; a person with the nodes outside it reads from this computer's address, which the explorer then sees with the addresses it is asked about.
- Two public services can see every Bitcoin address a wallet asks about. The label and the privacy rows say so; a node of the person's own placed first removes it.
- The server list is data (`endpoints.ts`); a third explorer is a line there.

## Reversibility

- **Cost to reverse:** cheap. The node is one entry of one list and one durable client; the module and the apps that call it are unchanged by replacing it.
- **What would make us revisit:** a Bitcoin light client the build can ship, or either explorer changing its API or its terms.
