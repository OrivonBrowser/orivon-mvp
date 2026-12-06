# ADR-TBD: A pin records the answer of a name resolver the build carries

- **Status:** proposed (provisional: built so the `.eth` sites install, owner not yet asked)
- **Date:** TBD
- **Type:** security
- **Decided by:** AI recommendation, pending the owner

## Decision
Installing a site from a name pins where its bundle came from. The pin records the answer of a name resolver when that resolver comes from a package the build itself carries: the name its row gives it, its word on whether it proved the answer, the block it named, and the handles of the nodes its own reads went through. The answer of an installed name resolver (one a person or a site added) is still never pinned, and a name it said is refused at install with the words it was refused with before.

## Context
The pin's old shape recorded the Ethereum node that answered and its block. Once `.eth` names are answered by a package that runs as an integration, the answer reaches the verifier as an integration's word, and the one check that decides what a pin may hold (`src/main/verifier/content-address.ts`) refused every answer of that kind. No `.eth` site installed from its manifest hint. The question is filed as the open question on pinning a carried resolver's answer.

## Alternatives considered
- **Keep refusing every integration's answer.** Rejected: no `.eth` site installs until a pin can record an integration's answer in general, and nothing a carried package says is less than what the browser's own code said before it was a package.
- **Record the carried resolver as if it were a node (`answeredBy`).** Rejected: a node's id is a handle the host's node list holds, so the page would be held to a node row nobody rated, and its words would call a resolver a node.
- **Pin an installed resolver's answer as well.** Rejected: an installed resolver is third-party code whose word the person judges by the level shown beside what it served; a pin outlives that judgement and would carry the word offline.

## Reasoning
"Carried" is one test with one reading, `isListedOrigin` on the origin of the registry row, as the carried Account's label and the offchain-lookup exemption read it: the build's own list pairs the origin with a package name, and no site chose what that record says. The row is named by the handle main gave it, so a mount that credits a row main gave no reply for never reaches the pin (`creditsUnaskedRow`). What a pin records is what a later check reads: the CID (a name that moves is an update or a refusal), `pointersVerified` and the resolver's word on its proof (the Website and Delivery levels, and an update offer's unproven-name reason), and the node handles (the rating the page is held to). Nothing is recorded that no reader uses.

## Consequences
- `ContentAddress` gains an optional `resolver`; a pin without one reads as before, and a pin never holds both `answeredBy` and `resolver`. A resolver that did not prove its answer cannot sit under a verified name, as a node cannot.
- A page loaded from a carried resolver's pin is held to the nodes the resolver read through. The row rating of the carried resolver itself is not recorded: the build ships that code, as it shipped the built-in resolver, which had no row.
- An installed resolver placed ahead of a carried one still cannot move a pinned name: the name check refuses its answer at the next load.
- The Web3 Score of a `.eth` page is looked up by the CID a carried resolver names, as it was before the move.
- The old words of a pin kept offline from a name an installed resolver said are unchanged (no such pin exists).

## Reversibility
- **Cost to reverse:** cheap: one optional field, read in four places; a pin that holds it would then read as one with no record of its resolver.
- **What would make us revisit:** the owner answering that no resolver's answer is pinned, or a package the build carries being installable by a person under the same origin (`PackageNames.paired` forbids it today).
