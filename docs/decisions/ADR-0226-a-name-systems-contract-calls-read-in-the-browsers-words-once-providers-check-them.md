# ADR-0226: A name system's contract calls are read in plain words, once the person's providers check the description

- **Status:** proposed
- **Date:** 2026-11-13
- **Type:** security
- **Decided by:** AI recommendation accepted by default

## Decision
A `name-resolution` integration may declare the contracts of its name system (`contracts`, in `src/contracts/integrations.ts`):
each contract's chain, address, code hash (and, for an ERC-1967 proxy, its implementation and that code's hash), the namespace
its names belong to, and for each function it declares, its signature, one of a closed list of shapes the browser words
itself (register, give, set or clear a record, set or clear the manager, set or clear the primary name, wrap, unwrap), the
role of every argument, and the view function the browser calls to read what the call changes. The browser refuses at
install a declaration that claims a selector any of its own readers or a forwarding or authority function owns, a contract it
pins, a contract another integration declared, an argument with no role or a type outside the closed set, or code that does
not match (hash, proxy slots, `DELEGATECALL`, selectors absent from the code). The sheet's words for a declared call are the Ethereum Crypto's reading, under its
name: the browser hands it the declaration and the providers' verdicts in the second `read` (`told`), and it draws the call, with the name, what it holds now (its own
read through the person's Ethereum node) and the new value, only while every Web3 Score provider the person uses lists the declaration's hash under the contract's
operation evaluation (`nameCalls`), the code still matches and the integration is the answerer of the name's ending. The declaration never changes the risk.

## Context
Every call a site makes to a name system that came as an integration (its registry, resolver and wrapper contracts) reads
`Contract call (unknown function 0x...)`, High, with a byte count, while the same change of a `.eth` name reads `Change where
site.eth points` with Name, Now and New. People learn to press through warnings. The wallet's readers are pinned by the browser
(Uniswap, THORChain, EthFS, the ENS resolver); nothing lets a name system added later say what its calls do.

## Alternatives considered
- **The integration's declaration alone.** A hostile or captured integration could declare a token, a vault or a smart account
  so that a drain reads as a record change, or declare its own contract whose "set record" also spends an approval. The browser
  cannot prove that a contract belongs to an integration, nor what a function does.
- **Decoders for one name system shipped in the browser.** As safe as the chosen option (both rest on one reading of the verified
  source), but it serves one system, needs a browser release for each next one, and puts a third party's contracts into browser
  source for a gap that is general.
- **The person approves the contracts at install.** Nobody can judge an address.
- **An integration verdict as the confirmation.** A provider's rating of the whole bundle does not say it read the declaration:
  a rubric that does not know declarations could rate a bundle that carries one.
- **A third party's WebAssembly decoder.** Its output is the third party's own text, it has no chain reads for the value now,
  and `ETH_0_1` is answered by the core.
- **Applying a declaration only to its integration's own site.** The hostile case sends from its own site; the benign case
  needs no limit, since its words are true.

## Reasoning
The words stay the browser's, so a declaration cannot write a reassuring sentence. What the browser can check by itself (the
selector, the argument types, the code, the proxy slots, the namespace of the name) bounds the shape of a claim, and an
independent reading of the verified source bounds its meaning. The person's Web3 Score providers already supply that reading
for a call's function, and their facts already lower a call's risk under `src/packages/wallet/eth/told/call-risk.ts`; asking them to
confirm a declaration adds no new party to trust. Keeping the risk out of reach, structurally, means a wrong confirmation can
mislabel a call but can never remove the High label or its two presses that the browser's rule sets.

## Consequences
- A new optional key in the Web3 Score provider format, `nameCalls` on an `operation` evaluation; a provider that does not
  publish it leaves every declaration dormant, which is the sheet of today.
- A name system's description reads on the sheet only once a provider the person uses has checked it, and stops when its
  code, its implementation or the declaration changes.
- A contract that delegates calls through anything but an ERC-1967 slot, or whose code holds a `DELEGATECALL` or `CALLCODE`
  instruction that can run (past PUSH data and code nothing can reach, the metadata trailer among it), cannot be declared, even
  when it is honest.
- The shapes are the browser's; a name system with an operation outside them waits for a browser release.
- A name given only as its hash is not read in this version.

## Reversibility
- **Cost to reverse:** moderate: `contracts` is an optional field of `src/contracts/integrations.ts` and `nameCalls` an optional
  provider key; removing the reader leaves declarations ignored and every sheet as it was.
- **What would make us revisit:** a light client that simulates a call with its state changes and events, which would let the
  browser check a declaration's effect itself; or a provider confirming a declaration later shown false.
