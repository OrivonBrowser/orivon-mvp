# ADR-0229: The account a name is paid to is a names code of its own

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-13
- **Type:** architecture / security
- **Decided by:** AI recommendation accepted by default. The code's place, a sibling of the lookups and not a new version of `NAMES_0_3`, is *provisional* until the owner confirms it at the release
- **Builds on:** [ADR-0145](ADR-0145-standard-codes-and-the-standard-boundary-module.md) (codes and their modules), [ADR-0144](ADR-0144-sites-reach-integrations-through-standard-codes.md) (a site asks for a code and an integration answers it)

## Decision

A new official standard, `NAMES_PAY_0_1`, of kind `name-resolution` and keyed by namespace, answers which account a name is paid to.

- **The function.** It has one group, `pay-to`, with one function:

  ```
  payTo(name, coinType) -> { recipient: string | null, provenance: { by, proven, block? } }
  ```

- **The coin.** `coinType` is ENSIP-9's number:
  - `0` is Bitcoin and `60` is Ethereum;
  - `0x80000000 | chainId` is an EVM chain, ENSIP-11's number, for a chain id from 2 to `0x7FFFFFFF`;
  - every other number, `0x80000000` and `0x80000001` included, is `invalid` before any resolver is asked.
- **The recipient.** It is an account of that coin, and the browser checks its form:
  - for Ethereum and an EVM chain, `0x` and 40 hexadecimal digits in EIP-55 case;
  - for Bitcoin, a mainnet address in base58check, bech32 or bech32m, in lower case.

  The zero EVM address reads as `null`. Any other value ends the call `invalid`. Only the letter case is corrected.
- **Null.** `null` means the name holds no account for that coin, and nothing fills it: not another resolver, not another coin, not another chain.
- **One answerer.** The first resolver of the name's namespace in the person's order answers. A failure ends the call, and no other
  resolver is asked. A resolver that is revoked, passed over for failing, asking, stopped or without a provider running is still the
  first: the call ends `unavailable` at it. Only a row the person turned off is skipped.
- **Proof.** An installed resolver's answer is never proven and is credited to its row's name. Orivon's own `.eth` answer is proven
  when the light client read it at a block it verified.
- **Who may provide it.** A name-resolution integration lists the code in `codes` beside a code that looks names up (`NAMES_0_1`,
  `NAMES_0_2` or `NAMES_0_3`), and the manifest refuses a list that holds it without one: a row that answered payments and nothing
  else would leave every name of its namespace unloadable. Its install prompt says it "says which account a name is paid to". The site's grant is the
  `pay-to` group (section `name-resolution`, risk 2, words "Find which account names such as alice.eth are paid to").
- **Reach.** The function's reach is `sends`, as `resolve`'s is.

## Context

Names of any system can open sites, but there is no way to ask which account a name is paid to. Sites can ask the wallet to pay an
account, and a send composer may come later. A name resolver for a name system of its own asked for the question, answered by the
integration that answers the name. Nothing in this build reads an ENS address record either.

## Alternatives considered

- **A function in `NAMES_0_3`.** `provide` refuses an implementation that lacks a function the module defines, and install
  conformance runs each provided code's vectors. Every integration that provides `NAMES_0_3` would break, which makes it a new
  version under the code grammar.
- **`NAMES_0_4` = `NAMES_0_3` plus `pay-to`.** This ties the power to name a payment account to the power to send a name to a server.
  A resolver that wants only the first would have to take and show the second, and every place the host reads `NAMES_0_3` as the
  address code would change.
- **A profile of a names code that keeps only `pay-to`.** Every place that reads a row's names codes would have to read groups as
  well, the host's choice of which code to resolve over included.
- **A plain Ethereum address, with no coin.** A contract account at one address on Ethereum may belong to nobody on another chain,
  so an answer for one chain paid on another can lose the money. The coin type is the numbering ENS and wallets already use.
- **A code with no lookup beside it.** A row that lists only the pay code answers no page: the names of its namespace would not
  load from it, and it could end the walk of its group. The loader requires a lookup code beside it instead.

## Reasoning

A sibling code makes each power of a resolver one declared line: loading content, sending a name to a server, and naming a payment
account. It leaves the host's lookup codes untouched. Money makes the answer strict: a checked form, no fill-in for `null`, one
answerer, and proof stated, never claimed by a third party.

## Consequences

- A resolver that answers both lookups lists two codes, and a site that wants both asks both.
- The loader's list of names codes, the `codes` comment in `src/contracts/integrations.ts` and the install row of a resolver grow,
  and the loader refuses the pay code listed alone.
- The router gains a rule for one function: one answerer, and a check of the coin type and of the answer.
- Every caller must pass a coin type.
- A coin whose form this build cannot check needs a new version.
- `.eth` answers ENS's record as ENS holds it: a record that outlives a sale pays the old account until the buyer changes it, as in
  every ENS wallet.
- This decision adds the question, not a way to ask it from the browser: a send composer that takes a name, and a payment sheet that
  names it, are separate work.

## Reversibility

- **Cost to reverse:** expensive once public: apps write `NAMES_PAY_0_1` and resolvers declare it. It is cheap before the
  Integrations release.
- **What would make us revisit:** the owner choosing one names line (`NAMES_0_4`); a coin a wallet adds
  whose form this standard cannot carry; ENS changing what a record means after a transfer.
