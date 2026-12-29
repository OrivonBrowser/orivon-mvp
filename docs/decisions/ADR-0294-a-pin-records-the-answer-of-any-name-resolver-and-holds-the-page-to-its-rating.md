# ADR-0294: A pin records the answer of any name resolver and holds the page to that resolver's rating

- **Status:** accepted (owner's ruling: "Pin any resolver's answer, capped by that resolver's rating")
- **Date:** 2026-12-07
- **Type:** security
- **Decided by:** the owner

## Decision
Installing a site from a name pins where its bundle came from. When a name resolver (an integration that answers names) said where the name points, the pin records that answer whichever resolver it was, one of a package the build itself carries or one a person or a site installed: the registry id of the row that said it, the name the row gave it, its word on whether it proved the answer, the block it named, and the handles of the nodes its own reads went through. A page kept offline from such a pin is held to the rating of that row, read each time the page is shown, as a live mount of the name is held to the rating of the row that chose its record. A pin that records a row the browser no longer holds, or a resolver and no row, holds the page at Level 1, as a resolver nobody can check. A pin that records no resolver (a node or the light client said the name) reads as it always did.

## Context
A pin records who answered the name, so that a page installed from it reads offline as it read when it was installed. Once `.eth` names are answered by a package that runs as an integration, the answer reaches the verifier as an integration's word, and the check that decides what a pin may hold refused every answer of that kind: no `.eth` site installed from its manifest hint. The first fix kept the answer of a resolver from a package the build carries and refused an installed one's, and held the page only to the nodes the resolver read through; it left the carried resolver's own rating out of the page's level, where a live mount of the same name is capped by it. Two kinds of resolver in the pin meant a test for "carried" in the verifier and a pin that read more leniently than the live page.

## Alternatives considered
- **Keep refusing an installed resolver's answer.** Rejected: a person who places an installed resolver first in their order for a namespace could then install no site that resolver names, and could not see an update of one; and the refusal protects nothing the rating does not, since the page is held to the row's rating whichever resolver it is.
- **Record the resolver as if it were a node (`answeredBy`).** Rejected: a node's id is a handle the host's node list holds, so the page would be held to a node row nobody rated, and its words would call a resolver a node.
- **Record the handle main gave the verifier host instead of the registry id.** Rejected: the handle is a name for this run's list, made from the id and the namespace; the registry id is what the Web3 Score providers rate the integration under, so a pin that holds it is read by the same rule as the live path with no translation.
- **Hold an unrated row of a pin at Level 1.** Rejected: a live mount of a name an unrated row chose is held at Level 2, the level a source nobody has judged lends, and a pin that read lower would drop every installed `.eth` site to Level 1 whenever no provider has rated the resolver yet.

## Reasoning
The rating of the row that said a name is what a page's trust rests on, and it is read afresh at each question because a provider's verdict moves; nothing of it is recorded in the pin. What the pin records is who said the name, which is a fact of the install; what holds the page is what that row is rated at now. A row the browser no longer holds has no rating to read, and a pin cannot say it was fine when it was installed, so it is held at Level 1, below any rating. A pin from before it recorded rows (a resolver with no row) is held there as well, for the same reason. The verifier host is treated as one that may lie, so the row is main's word: it comes from main's list for the handle the mount names, and a mount that names a row main gave no reply for, or none, never reaches the pin (`creditsUnaskedRow`), and a name no row of the list can be tied to is refused rather than recorded without a row.

## Consequences
- `ContentAddress.resolver` gains an optional `row` (the registry id). A pin never holds both `answeredBy` and `resolver`. A resolver that did not prove its answer cannot sit under a verified name, as a node cannot.
- A `.eth` site installs from its manifest hint whichever resolver answers, and a name moved by an installed resolver is offered to the person as an update, with the resolver worded by its own name and mark (`unprovenBy`), never as one of the build's. The offer is still a question: nothing installs unasked, and the evaluation of the offered content by a Web3 Score provider is still what makes an offer verified.
- A resolver of a package the build carries is worded by the nodes its unproven reads went through, or by its own name when its row opens a connection of its own, since what it did not prove may have come over that connection; an installed one by its own name with its mark, whether its row is still held or not.
- An installed resolver's lie about its proof (`proven: true`) is recorded as its word and shown as its word; the page's level is held to the row's rating, which is what stands between the lie and the page.
- The Web3 Score of a `.eth` page is looked up by the CID the resolver names, as it is for any name.

## Reversibility
- **Cost to reverse:** cheap: one optional field in the pin, read where a pinned page's evidence is made; a pin that holds it would then read as one with no record of its resolver.
- **What would make us revisit:** a resolver's answer proving worth less than its row's rating says, or the registry giving rows an identity that outlives their removal, which would let a removed row's pin be held to the rating it had.
