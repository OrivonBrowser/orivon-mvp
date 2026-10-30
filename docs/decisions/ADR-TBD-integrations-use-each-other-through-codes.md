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
  uses, so the browser draws the graph then and refuses a cycle. A node of Ethereum offered from a `.eth` name is one:
  its page can load only once a node has read its own name. The depth limit is the net under it.
- **Two built-ins may share a process while the person's order keeps them in a row.** ENS and Helios run inside the
  verifier host, and the resolver asks the light client there without a hop through the main process. The shortcut
  ends when the person puts another node first; the wait is still reported to the browser as a call of the code,
  with the party it serves, so the toolbar shows it.
- **A node main reaches is asked across the process boundary, one call at a time.** The host keeps the person's
  order of Ethereum nodes and walks it. Helios is asked in the host wherever it sits in the order; any other node is a
  `code-call` to main (`ETH_NET_0_1_READONLY`, the function and its arguments, a deadline, and "load of <name>"),
  which asks that node alone through the router as the verifier and answers with a `code-reply`. The host names a
  node by a short handle main made for the list it last sent, because an installed node's identity can be far longer
  than a message from the host may carry. The host is treated as a process that may lie: main accepts that one code,
  a party that is a load, a handle from its own list, and at most 64 calls open, and never answers for the light
  client or for a node it did not hand out. A new list from main (`eth-providers`) ends every mount resolved under
  the old order, so moving a node above or below Helios applies to the next load of a name already open.
- **Each node in the order gets a share of the resolution's time.** A node that never answers leaves the next one the
  rest, so a first node that is down costs the person the time of its share and not the load.
- **CCIP-Read is followed by the node.** EIP-3668 puts the offchain lookup in the client that makes the call, and
  here that client is the one whose job is the network. The resolver never fetches a gateway: the request function
  it is handed passes the egress fence, and a resolution's lookups share one budget. For a node main reaches the
  resolver turns its own CCIP-Read off and tells the node to follow: it asks for all the records in one call that
  follows nothing, and when that call needs a lookup, for each record in a call of its own that follows, so that no
  call needs more of the module's four lookups than it allows. A lookup naming `x-batch-gateway:true` is ENSIP-21's
  local batch: the node reads the lookups inside it, never fetches that address, and fetches each under the module's
  fence.
- **A load a node's unproven answer pointed at is a load from a source nothing can check.** Whatever the files can
  be checked against, the node chose it. A site holding broad grants not yet confirmed for that source is asked again
  before it loads, in a question that names the node.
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

## Amendment: ENS reads through the person's first Ethereum node

- **Date:** 2026-10-29
- **Decided by:** AI recommendation, built on the owner's answers that the person's order decides which node answers
  and that a grant given under a checked source is asked about again on the first unchecked load.
- **What changed:** the cross-process hop (`code-call` and `code-reply`), the handle that stands for a node, the
  sub-deadline of each node, the node's own following of CCIP-Read including the local batch, and the rule that a
  load an unproven node pointed at counts as unchecked. The decision above says the person's order decides which
  node answers; this says how the order reaches a resolver that runs in another process.
- **Why the handle:** a pin and a record carry a node's id, which is capped; an installed node's id is the origin
  and the declaration's id, which is not.
- **Why a load from an unproven node is unchecked:** with a proven first hop, checking the files against the CID
  the name gives proves the files belong to the name. With an unproven first hop the node chose the CID, so the same
  check proves nothing about the name; counting it as checked would hand the grants a site was given while its files
  were checked to content any node chose.
- **Alternatives rejected:** letting main walk on from a named node to another (a node that did not answer would
  be replaced silently, and the record would name the wrong one); a public batch gateway for ENSIP-21 (a party that
  learns every offchain name); more lookups per call (widens the fence for every page).
