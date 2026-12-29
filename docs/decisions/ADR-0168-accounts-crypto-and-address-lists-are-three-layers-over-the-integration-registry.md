# ADR-0168: Accounts, Cryptos and Address lists are three layers over the integration registry, and the wallet keeps only derivation state

- **Status:** accepted
- **Date:** 2026-10-29
- **Type:** architecture / security
- **Decided by:** owner (three layers; exactly one Crypto per code; identity and credentials are the triage, not stores of their own); AI recommendation for the interfaces and the threat rules below
- **Builds on:** [ADR-0157](ADR-0157-integration-grant-and-per-profile-registry.md) (the registry holds which integration is active, default or idle)

## Decision

The wallet is three layers, each an integration type that plugs into the one registry, and a pure view that joins them.

- **Account** holds keys and signs what its `AccountDescriptor` lists. Several can be on at once. It performs two
  operations with a secret: `accountOperate` signs a `SignRequest`, whose payload it hashes itself, and `accountCipher`
  encrypts or decrypts a NIP-44 v2 payload with a conversation key it computes inside itself. It answers
  `accountCipher` only when a descriptor lists `nip44-v2`. Everything else it offers answers about identity: its types,
  a list of summaries, its descriptors, **a public key and never a private one**, and removal.
- **Crypto** implements one crypto code and holds no key. It names the keys it needs (`requires`: scheme, capabilities,
  a key list of its coin's own subtree, and a chain or network when it has one), turns a public key into an address, and
  turns a site's call into a request for the Account (`prepare`) and the
  signature back into an answer (`finish`). The facts a person confirms are the Crypto's reading (`read`) of the bytes the Account is handed
  ([ADR-0288](ADR-0288-the-installed-crypto-reads-and-checks-a-request-and-core-does-not.md)).
- **Address list** turns an Account and a Crypto into addresses by index and holds no key. A *derivation* list is a path
  template with one `{i}`; a *fixed* list names addresses and is for viewing only.

**The registry owns what is active.** Which Crypto answers a code, which list is a code's default, and what is idle or
off are rows of the registry. The triage is a view over those rows and the plain data each provider reported; it
copies none of it. The only state the wallet keeps is `TriageState`: address groups, the per-site choice, and one
counter per code. It is derivation state, and a file with any other key is refused.

**A choice is keyed on the calling Principal**, a site's origin or `integration:<origin>#<id>`, never on the site an
integration was called on behalf of. An integration called inside `bank.eth` has a choice of its own and is never handed
`bank.eth`'s separate address.

**One counter per code, shared by every account and list.** An index belongs to one group only. A site that changes list
or account keeps its group's index. No counter is lowered or reset: not when a site is forgotten, a list is removed or
installed again, or an account is removed and imported again. The main group takes a code's first index before any other
group. Reading one index on a second list (a Taproot address beside a SegWit one) stores nothing.

**Only derivation lists reach a site.** `siteAddressFor`, `listsFor` and the per-site choice use derivation lists whose
template, with `{i}` read as `{0-*}`, sits inside the active Crypto's key list and inside the chosen Account's. A fixed
list is skipped as a default and shown only in views. A descriptor missing a field the Crypto names (its chain, its
network) is refused with its own reason. An Account with no key path, such as a password vault, is never placed under a
coin.

**One path grammar.** `{*}` as the last segment spans one or more segments of either kind; `{a-b}` and `{a-*}` are one
segment; a hardened range is written `{a-*}'`; an unhardened index of 2^31 or more, leading zeros, signs and `h` are
refused, so one key has one spelling.

## Context

The old wallet page kept one list of accounts and derived addresses itself. The integration registry now lets a person
replace a coin's support, add an Account such as a hardware wallet, and add another way to list addresses, so the wallet
has to be parts that can each be replaced, with the one rule that decides whether a part can hold or reveal a key.
Identity (a Nostr key, a sign-in with Ethereum, a persona) and credentials (passwords, passkeys) are addresses in a
list of an Account for a code, so the wallet needs no identity store of its own.

## Alternatives considered

- **One wallet component that does all three.** Rejected: an address list or a Crypto from a third party would run in the
  same place as the keys, so the frame that protects a person from a site would have to protect them from every part.
- **The triage keeps its own copy of the active Crypto and the default list.** Rejected: two records of one fact drift,
  and a registry change (a replacement, a revocation, Make default) would not reach the wallet.
- **A counter per account and list.** Rejected: a group's index names no account or list, so a counter for each would
  hand the same index to two groups, and a site that changes list or account would land on another site's address.
- **`prepare` returns the facts for the confirmation.** Rejected: facts the Crypto states are the Crypto's words. The
  confirmation reads them from the payload the Account will hash.
- **A key list read as a union when it holds a template.** Rejected: it makes the answer depend on how a list was split.
  A template sits inside one pattern or is refused.

## Reasoning

Only the Account sees a secret, so the interfaces are drawn to make that impossible to forget: no member of a Crypto or
a list takes or returns a private key, a request carries the whole payload and its type so the Account can hash what the
person saw, and the one place a secret is used for something other than a signature, the NIP-44 conversation key, is an
operation of the Account too. A pure view over registry rows cannot disagree with the registry. Keying every choice on
the calling Principal and every index on one counter turns the "two sites cannot be linked" property into a thing a test
can check over all groups at once.

## Consequences

- With several accounts or lists in use, one account's used indexes have gaps, so another wallet restoring the phrase may
  need a gap limit above 20.
- A third-party Account must list `nip44-v2` to be offered a cipher call, and every cipher call is confirmed like a
  signature.
- Every package that adds a payload type adds a word to `src/packages/coin-lib/sign-payloads/index.ts`; a request naming one that is
  not there is refused.
- Removing a Crypto or a list from the registry never frees an index.

## Reversibility

- **Cost to reverse:** moderate for the interfaces (a change to `AccountProvider` or `CryptoProvider` is a change to every
  Account and Crypto, built in and third-party); expensive for the counter rule, since an index handed out cannot be
  taken back without linking two sites.
- **What would make us revisit:** a coin whose addresses are not derived from one index, or an Account type whose
  secret use is neither a signature nor a cipher call.
