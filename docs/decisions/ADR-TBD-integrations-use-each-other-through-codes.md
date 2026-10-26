# ADR-TBD: Integrations use each other through codes

- **Status:** accepted
- **Date:** 2026-10-26
- **Type:** architecture / security
- **Decided by:** owner (an integration uses another through a standard code, answered by the browser's
  provider, never one it brings along); AI recommendation for the bounds below
- **Builds on:** [ADR-TBD](ADR-TBD-sites-reach-integrations-through-standard-codes.md) (sites reach integrations
  through standard codes), [ADR-TBD](ADR-TBD-pages-read-ethereum-through-the-verifier.md) (the verifier answers
  `ETH_NET_0_1_READONLY`)

## Decision

An integration that needs another type's work (the ENS resolver needs an Ethereum node) asks for it with the same
standard code a site uses and gets the answer of the provider the person set browser-wide for that code. It holds
no address, no socket and no say in which provider answers.

- **Whoever the person set answers.** The resolver walks the Ethereum nodes in the person's order, as a site's call
  does, and uses the first that answers. Moving another node above Helios changes the answer of the next name at
  once; a pin made earlier keeps the node it was made with.
- **The record says which node answered.** A record read from Ethereum names the node (its id and the name the person
  sees) and whether that node proves its answers. `Provenance.answeredBy` carries all three, and a pin keeps the id, so
  two nodes that show the same name stay apart. Only a proven answer counts toward
  the name's proof, so a name read from a node that cannot prove it is shown as "As dRPC said, not proven", the
  Delivery level is 1, and the Website level is unchanged, because it describes the files and not the name. A
  pin or a record that names no node was read by Helios, which proves every answer.
- **Whom a call serves, kept by the browser.** A call made inside another carries the party it serves ("load of
  bisq.eth"). The browser keeps it for the toolbar and the integration's page; the provider is told only what its
  own call carries. A call that serves a request is metered by that request, so a page cannot drive work to the
  person's node unmetered.
- **What is left of the caller's deadline.** A nested call gets what remains of its caller's deadline, never more
  than its own function's, so a slow node shows as "Asking your Ethereum node..." and never as a hung page.
- **Depth 4.** A chain of calls stops at four levels, for whatever the graph missed. *Provisional*: four covers a
  name, a node and a gateway with a level to spare; a measured chain that needs more settles it.
- **Cycles are refused when an integration is installed.** Declarations say what each integration provides and
  uses, so the browser draws the graph then (a node whose endpoint is a `.eth` name needs the `.eth` resolver, which
  needs that node) and refuses a cycle. The depth limit is the net under it.
- **Two built-ins may share a process while the person's order keeps them in a row.** ENS and Helios run inside the
  verifier host, and the resolver asks the light client there without a hop through the main process. The shortcut
  ends when the person puts another node first; the wait is still reported to the browser as a call of the code,
  with the party it serves, so the toolbar shows it.
- **CCIP-Read is followed by the node.** EIP-3668 puts the offchain lookup in the client that makes the call, and
  here that client is the one whose job is the network. The resolver never fetches a gateway: the request function
  it is handed passes the egress fence, and a resolution's lookups share one budget.
- **A reported wait is bounded.** The host reports a wait on `ETH_NET_0_1_READONLY` with the name it serves. Main
  accepts that one code and a party of the form "load of <name>", records at most 64 open waits, and drops what a
  host that went away left behind.

## Context

A resolver with its own RPC could bypass the person's choice of a verified node, and nothing would show it. The split
of jobs is enforced by what each type can reach, never by inspecting traffic (`docs/architecture/integrations.md`).
This build holds the built-in pair in one process for speed, so the seam between them had to be a selection the person
controls and a record that tells the truth about who answered.

## Alternatives considered

- **The resolver keeps an RPC list of its own.** Rejected: a second place to choose the node, and a bypass of the
  person's order.
- **Report every answer proven.** Rejected: the flag decides the Delivery level, and a name read from a node that
  cannot prove it would be shown as proven.
- **Route the resolver's reads through the main process now.** Rejected for this step: two or three messages per
  load for a result the shortcut gives; the hop cost is measured before it is promised.

## Reasoning

The person's order is the one control, a record's node is the one honest label, and the shortcut keeps the speed
of today's load while staying visible to the browser.

## Consequences

- A name read from an unproven node loads, with the Delivery level 1 and words that say who said it.
- A host that dies mid-resolution leaves no wait in the toolbar.
- The resolver's tests cover a second node; the first real second provider arrives with the built-in providers.

## Reversibility

- **Cost to reverse:** cheap for the shortcut (it is a selection in `src/protocols/ens/eth-net-selection.ts`);
  moderate for the record's `answeredBy`, which pins and the host's messages carry.
- **What would make us revisit:** a measured hop cost that makes the shortcut unnecessary; a chain that needs more
  than four levels.
