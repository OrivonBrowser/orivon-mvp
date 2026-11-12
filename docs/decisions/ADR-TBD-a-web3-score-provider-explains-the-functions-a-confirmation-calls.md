# ADR-TBD: A Web3 Score provider explains the functions a confirmation calls, and the sheet shows its words as its own

- **Status:** proposed
- **Date:** set when accepted
- **Type:** product
- **Decided by:** set when accepted

## Decision

An `operation` evaluation of `orivon-web3-score/1` may carry `functions`: for each function the provider explains, its
selector, its canonical signature, its parameter names from the verified ABI, a sentence of at most 100 characters with
placeholders for decoded arguments, an optional note, and two flags, whether it moves value and whether it grants power.
When a confirmation asks to sign a call that none of Orivon's own readers claims, Orivon takes the words of the first
provider in the person's order that explains the selector, checks that the signature hashes to the selector, decodes the
calldata itself with that signature, and shows the result in a framed block headed "<provider> explains". The title stays
Orivon's. The risk label stays Orivon's too, derived by Orivon's rule from what the providers say: Low when every
provider the person uses explains the function with the same signature, none flags it, the call sends no coin and the
lowest level is 3 or more; Medium when they agree but a flag is set or the level is 2; High otherwise. A kind Orivon
reads itself keeps the risk its own decoder sets. An operation identifier is written
`caip10:eip155:<chain>:0x<40 lowercase hex>`, as every other identifier carries its type.

Three further parts of the format are optional and read only on `operation` evaluations. A contract that one factory
copies once for each person may be filed by its code: `evmcode:eip155:<chain>:0x<keccak-256 of its code shape>`, then
`:0x<implementation>` when its ERC-1967 slot holds an address. The code shape is the 45 bytes of an EIP-1167 minimal proxy
when the code starts with one (bytes appended to it are per-copy data and left out), and the whole code otherwise. The
identifier is made only from the code and the slot as the light client proved them, and a slot word that is not an address
gives none. An entry under a contract's own `caip10` identifier is read before one under its `evmcode` identifier. A function
may name a `bytes[]` parameter as `calls`, whose items are calls to the same contract, explained one level deep and all or
nothing, with the flags of the outer function and every item together. It may mark a `bytes` parameter `dns-name`, so that a
name in DNS wire format (ENS's encoding) is shown as a name and a sentence may name it.

## Context

A contract call Orivon has no reader for reads "Contract call (unknown function 0x...)", rated High, which tells a
person nothing about what they sign and puts a harmless call and a costly one behind the same two presses. Writing
descriptions of particular contracts into the browser would make the browser the judge of every contract and could not
keep up; text a site supplies about its own calls is the claim being checked. Web3 Score providers already judge the
contract an operation calls (section Operation scores of `docs/architecture/web3-score-provider.md`), from its verified
source, so they hold the ABI the explanation needs.

## Alternatives considered

- **Descriptions written into Orivon for known contracts.** Lost: the browser would vouch for every contract it
  describes, and the list would never cover the long tail.
- **The site describes its own calls** (a manifest field or a call option). Lost: the party asking for the signature
  would write the words the person reads before signing.
- **A public signature database** (4byte-style). Lost: four bytes collide cheaply, the database knows names and not what
  a contract does, and a lookup would reveal the function to a third party.
- **A separate request per function** (`operation/<bucket of contract and selector>`). Lost: it tells the provider which
  function the person is about to call; the words ride in the contract's entry instead.
- **The provider's sentence as the title.** Lost: the title and the risk label are the browser's voice, and a provider's
  sentence there reads as the browser's own statement.
- **A risk word per function, set by the provider.** Lost: it would let a provider write the browser's label directly.
  Flags are facts the label is derived from, one provider's flag outweighs another's silence, and a key a reader does not
  know caps the call at Medium, so a flag added later is never ignored into Low.
- **Words only, every contract call High.** Lost: a label that never moves teaches people to press through it.
- **One entry for each copy's address.** Lost: a factory makes one contract for each person, so a provider cannot list
  them before they exist.
- **The hash of the whole code for every contract.** Lost: a minimal proxy's appended bytes differ in each copy, and so
  would the hash. The 45 bytes name the contract it delegates to and are all that runs.
- **Explaining a `multicall` by its outer sentence alone.** Lost: the sentence would say nothing of the calls it carries,
  and a call that moves value could ride inside one that reads as harmless.
- **Rejecting the whole evaluation when one function is malformed.** Lost: a function form added later would hide the
  level from an older client; a skipped function only leaves that call unexplained.

## Reasoning

The provider already carries the trust for the level; the words are the same provider's claim, from the same evidence,
named the same way, and mixed by the same rule as everything else a provider says: one voice for words, the lowest voice
for the level, the union for flags. Lowering the label needs every provider the person uses to agree, as loosening a
page's colour does, and never reaches below what Orivon's own decoder says of a kind it reads. Orivon decoding the
arguments itself keeps the values the browser's, whatever the provider wrote. The field is optional in version 1, so an
older client and a provider that omits it keep today's behaviour.

## Consequences

- The confirmation of an explained call names the function, its arguments and the provider's sentence; a call with no
  agreeing explanation reads, and is rated, as it is now.
- One provider alone, when it is the only one the person uses, can bring a call to Low or Medium: the person's choice of
  providers is the trust the label rests on.
- A provider's bucket files grow with the functions it explains; the 1 MiB file cap is unchanged.
- The selector check proves only that the signature is consistent; a provider can still explain a function wrongly, and
  is named for it.
- Contracts deployed as one copy per person, such as a resolver each account makes, are recognised by their code, read
  through the light client, under an identifier of their own. With the light client off or unreachable there is no
  `evmcode` lookup, and such a contract reads as not rated.
- A provider asked for an `evmcode` bucket learns which codes may be in view, never an address; the node had already seen the address in the site's own reads.
- A client that does not know `calls` or `show` marks the function as holding an unknown key, so it earns Medium risk at
  most.

## Reversibility

- **Cost to reverse:** moderate. Providers that published `functions` keep valid files (a reader ignores the field);
  removing the sheet's use or the risk rule is a client change.
- **What would make us revisit:** a provider found explaining a function in words its verified source contradicts, with
  people signing on those words; a call brought to Low that took what it did not flag; or bucket files nearing the
  1 MiB cap for providers that explain many contracts.
