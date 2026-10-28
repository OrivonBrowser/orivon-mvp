# ADR-TBD: The browser calls a hosted integration over a port of its own, and checks every request it makes back

- **Status:** accepted
- **Date:** 2026-10-28
- **Type:** architecture / security
- **Decided by:** AI recommendation, from the rules that who is speaking is never read from a message and that a provider the browser does not ship is told what its own call carries and nothing more; the *provisional* parts are named below
- **Builds on:** [ADR-TBD](ADR-TBD-integration-hosting-and-reach-classes.md) (one sealed host and one session for each declaration), [ADR-TBD](ADR-TBD-integrations-use-each-other-through-codes.md) (an integration reaches another only through a code), [ADR-TBD](ADR-TBD-integration-grant-and-per-profile-registry.md) (an integration acts as `integration:<origin>#<declarationId>`)

## Decision

The browser asks a page-hosted integration to answer a call, and answers the requests it makes while it does, over one `MessageChannelMain` port for each host document. The channel is the browser's end of a port the pool made for one declaration.

- **The port names the speaker.** The pool binds the port to `integration:<origin>#<declarationId>` when it forks the host, and the channel takes the principal from that record, never from a message and never from the frame's origin. A document holds one port. A message that carries a name for a caller, an origin, a declaration, a depth, a deadline or a party is refused `invalid` and struck. A message that carries a port is dropped and its ports are closed: the channel reads plain structured clones only.
- **The protocol is seven messages** ([`host-protocol.ts`](../../src/integrations/host-protocol.ts)). To the document: `call { id, code, fn, args, depth, deadlineAt }`, `cancel { id }`, `answer` and `tunnel-open`. From it: `ready { provides }`, `reply`, `use`, `call-code { …, serving? }` and `tunnel-opened`. A call names its depth and deadline and nothing of whom it serves; the document learns what `IntegrationCallContext` holds.
- **A request is nested only inside a call the channel is answering.** `serving` is honoured when it is the id of a call this channel sent and has not finished; any other value makes a call on the integration's own behalf, at depth 1, with a fresh deadline and no party. A nested call takes the depth plus one (refused `limit` past 4) and the deadline less 250 ms, never more than its function allows, and serves the root of the chain: `parent.onBehalfOf ?? parent.caller`.
- **The broker's check wraps every request.** Two doors beside `grant`, `handleForPrincipal` and `authorizePrincipal`, throw `internal` for any principal that is not an integration's and otherwise run the ledger's checks on the integration's own grants. The channel authorizes, routes with the depth and deadline `nested()` gave (capped at the authorization's), checks that the grant still stands, checks the answer, and releases the slot in `finally`. A nested call's slot belongs to the integration and the root of the chain, and so does the router's meter, so one site looping lookups through a resolver cannot empty the bucket and the slots another site's nested reads need.
- **Every reply is checked before the router sees it.** The adapter checks a reply's shape and the exactly-one rule of `ETH_NET_0_1.call`; a failure becomes `unavailable` and a strike, because the router ends its walk with `invalid` for an answer that breaks a rule the shape cannot state, and a provider first in the person's order could block every fallback.
- **The code a function threw reaches the channel.** The preload reads it in the document's main world, through a function handed to `contextBridge.executeInMainWorld`, because the bridge copies an Error without its own properties and an `AbortSignal` without its prototype. The channel carries it as one of `OrivonError`'s spellings (`unavailable` for anything else). Only the provider adapter collapses it to `unavailable`, just before the router, so the vectors a node runs at install read `invalid` and `limit` as the function reported them while an asker only ever reads `unavailable`.
- **`ETH_NET_0_1.call` never follows an off-chain lookup.** The channel sets `options.ccipRead` to `false` whatever the integration wrote, so the verdict that reading the chain is free for any consumer holds.
- **Every wait ends.** A call to the document has a timer at its deadline that ends the wait and sends `cancel`; a request of the integration is withdrawn when the call it serves ends in any way; at most 32 calls are in flight each way; the integration's requests are metered with a burst of 128 and 64 a second; a duplicate id in flight is struck; and a host that exits ends every call in either direction.
- **The router's provider for a hosted integration is built from the pinned declaration.** A row that runs as a page answers through [`createIntegrationProvider`](../../src/main/standards/integration-provider.ts), made once for the declaration the person accepted. Its codes and keys come from that declaration; `ready` can only narrow them. The channel of a host is made when the pool forks it, before the document runs, so the first `ready` is read.

## Context

[ADR-TBD](ADR-TBD-integration-hosting-and-reach-classes.md) gives each declaration a sealed host and one channel. The contract in `src/contracts/integration-host.ts` says what a function is handed and what `provide` and `use` do; it does not say how a call crosses from the browser into a document that has no network, no storage of the site's and no ambient authority, or how a request crosses back. Two properties of the setting decide the design. A host document's frame is the offering origin's, so anything that names a sender by frame (`callerKeyFromSenderFrame`) names the site and not the declaration. And `contextBridge` copies, without prototype or own properties, the Errors and `AbortSignal`s a function would use to say why it failed and when to stop.

## Alternatives considered

- **Requests as IPC from the host's preload, through the control channel a page uses.** Rejected: the broker derives the caller from the sender frame, which for a host is the offering origin, so every declaration of a site would act as one principal and a hostile entry could use a grant of its sibling. A port bound by the pool names the declaration.
- **A port for each call.** Rejected: it costs a port to make and transfer for every request, and the channel's rule that a message carries no port is what keeps a document from handing the browser one.
- **Telling the integration whom a call serves, so it can attribute nested calls itself.** Rejected: it would teach a provider the browser does not ship what the person browses, and a document could then name any party. The document names the call it is serving by id, and the browser keeps the party.
- **Trusting `serving` as given.** Rejected: a hostile entry could cite the id of a call another declaration is answering, or of one that ended, and borrow its depth, deadline and party. An id the channel did not send makes a call on the integration's own behalf.
- **Throwing the code across the bridge.** Rejected: the copy of an Error has no `code`, so every refusal would read as `unavailable` and a node could never pass the vectors that expect `invalid`.
- **Counting a nested call against the integration's own bucket.** Rejected: one site's flood of lookups would empty the bucket and the slots every other site's nested reads share.
- **Collapsing errors in the channel.** Rejected: conformance at install runs beneath the adapter and compares the code to the vector's. The channel is below the collapse so that one function reads what a function said.

## Reasoning

The channel keeps what a page cannot be trusted to say out of every message and takes it from three places only: the pool's record of the port (who), the call the channel itself sent (what it serves), and the pinned declaration (what it may provide and use). The broker's checks run for the integration's principal exactly as they run for a page's, so a consumed code is reach the person saw at install, and a revoked or declined code stops a call that is already out. Putting the code a function threw into the message at the one place it can still be read keeps a node's refusals meaningful; collapsing it at the adapter keeps the asker's view what the contract says.

The hop costs what a message pair between two processes costs. Measured with the e2e build on an idle machine, one thousand calls one after the other from the browser to a hosted page and back took a median of {{HOP_CHANNEL_MEDIAN}} ms and a 95th percentile of {{HOP_CHANNEL_P95}} ms straight to the host's channel, and {{HOP_ROUTER_MEDIAN}} ms and {{HOP_ROUTER_P95}} ms through the router, none dropped (`test/integrations/e2e-channel-roundtrip.test.ts`). A resolver that asks a few lookups for each page load adds a few milliseconds to the load, not a visible delay.

## Consequences

- A page-hosted node, resolver or score provider is called as any other provider is, in the person's order; a function that throws or answers wrongly is walked past, and the integration is struck.
- The conformance that runs at install for a page node is meant to invoke through this channel, beneath the adapter. Until it does, the test build's seam stands in for it with an invoker that answers each vector that expects a refusal with that refusal, so a spec can install a page node.
- Strikes are logged. Counting them against the integration's health is provisional: it waits for the lifetime manager that owns the health record.
- A function that ignores its signal still runs until the host ends. The browser stops waiting for it and frees what it held.
- `standard-router.ts` and `use.ts` gain code that treats an integration's call differently from a page's, for the metering and the slots by the root of a chain.

## Reversibility

- **Cost to reverse:** moderate. The messages are a private protocol between the browser and its own preload, so changing them touches this directory and the preload; the doors and the metering are small.
- **What would make us revisit:** a measured hop cost that makes a resolver's lookups visible in a page load, or a platform where the bridge keeps an Error's own properties and the main-world wrapper is no longer needed.
