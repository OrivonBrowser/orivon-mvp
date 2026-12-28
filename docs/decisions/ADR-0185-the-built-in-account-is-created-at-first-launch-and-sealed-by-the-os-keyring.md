# ADR-0185: The built-in Account is created at a profile's first start and sealed by the OS keyring

- **Status:** accepted
- **Date:** 2026-10-30
- **Type:** security / product
- **Decided by:** owner (created silently at first launch, only with a real OS keyring, never in a private window; every Account follows its Allow in private windows switch, off by default); AI recommendation for the file, the first-start rule and the writer
- **Builds on:** [ADR-0168](ADR-0168-accounts-crypto-and-address-lists-are-three-layers-over-the-integration-registry.md) (the Account is a layer over the registry); [ADR-0042](ADR-0042-each-profile-and-each-private-session-is-a-process-of-its-own.md) (the keystore is per profile)
- **Amends:** [ADR-0003](ADR-0003-local-first-storage.md), whose sentence "Identity export/backup is not in the MVP" holds for the identity seed only: a wallet account has a recovery phrase, which is its backup.

## Decision

The first time a profile starts, Orivon makes one account for it, `Main account`, of twelve words, without a question. It does
so only when a real OS keyring is behind `safeStorage`, and never in a private window. The phrase is kept in
`<userData>/wallet/keystore.json` (`{ version: 1, accounts: [{ id, label, createdAt, words, backedUp, sealed }] }`),
where `sealed` is the canonical phrase under `safeStorage`'s asynchronous calls and nothing else of the phrase is written.

- **No keyring, no wallet.** A Linux backend of `basic_text` or `unknown`, an `isAsyncEncryptionAvailable` that resolves false, or a
  keyring that is gone by the time of a later write: the account is not created, nothing is written, and the built-in Account
  reports `Needs setup: no OS keyring` on the Health view and the Available networks popup. A phrase the person imports
  with no keyring lives in memory until the process ends and is never written. The keyring is asked after the app is ready.
- **A first start is the absence of a keystore.** An account is made only when the wallet folder holds neither `keystore.json`
  nor a copy of one set aside. `accounts: []` is the person's doing and is not a first start. A file that cannot be parsed or has
  the wrong shape is renamed to a name of its own and never written over. A seal the keyring will not open leaves the file in
  place and marks the account locked; listing accounts never opens a seal.
- **One writer.** Every write (create, import, re-seal under a rotated key, and later rename and backed-up) is a job in one
  queue over the latest accounts, copies the other accounts' sealed bytes verbatim, and asks the keyring again.
- **A private runtime creates and imports nothing.** It makes no account, copies no key material into its own directory and
  refuses create and import. With the Account's switch on, it signs from the opening profile's keystore, wired by the signer
  package; until that lands the row is listed but cannot sign, and `phraseOf` refuses. The first-start decision is made from the process being private, before the test phrase and before the folder is looked at, never from what the
  keyring is like: a private process inherits the environment of the window that opened it. The Account's row follows the
  switch every Account has: a new row answers no, so a private window lists it only when the person turned that switch on in a normal
  window.

## Context

The owner wants a person to have a working wallet account without setting anything up, and wants it protected by the
operating system rather than by a password the person must remember. The identity seed already has the rule that a computer
with no keyring gets no persisted secret (ADR-0033); this applies the same rule to a secret the person can lose money with, and adds the one
question the seed never had: how to tell a profile that never had an account from one whose account cannot be read right now.

## Alternatives considered

- **Derive the wallet from the identity seed.** Rejected: the seed is not a BIP-39 phrase, so the person could never write it down or
  import it elsewhere, and a seed rotated for identity would move every address.
- **A keystore file protected by a password the person chooses.** Rejected: it asks a question at first launch, which the owner
  ruled out, and a forgotten password loses the account as surely as a lost keyring does.
- **Create the account on `basic_text` and warn.** Rejected: a phrase encrypted under a key stored beside it protects nothing, and a warning does not stop a copied profile folder from being a copied wallet.
- **Move a keystore aside whenever it cannot be read.** Rejected for a seal the keyring will not open: a locked keyring or a
  changed backend would look like a first start, and a new account would silently take the place of the person's own. Only a file that is not a keystore is moved aside.
- **Write the file as each caller finishes, as the identity seed does for its re-seal.** Rejected: each write replaces the whole file, so a re-seal racing an import drops the new account.

## Reasoning

The disk holds only what the keyring can open; the process holds a phrase only while a caller that signs or shows it has asked.
Every case that could look like a first start but is not (an emptied keystore, an unreadable one, a locked keyring) is a case where making an account would
hide the person's own, so the rule for a first start names the one thing that means it: no keystore and no copy of one. The private
decision rests on the process because the environment a private process inherits can make its keyring look real.

## Consequences

- A computer with no keyring shows an amber card on every start until the person imports a phrase (which then lives in memory) or sets up a keyring.
- Losing the keyring (a new operating-system account, a reinstalled system, a reset keychain) loses every account whose phrase was not written down. The `backedUp` flag records whether the person did.
- A phrase opened for signing or for showing is a JavaScript string in the main process and cannot be zeroed. The signer's process boundary is what keeps it from the rest of the browser.
- A test build gives a run an account in memory (`ORIVON_TEST_WALLET_MNEMONIC`) so that no run needs a keyring; it is compiled out of an ordinary build.
- The Account's row appears in Health and the popup of every profile, which is why the test launcher sets that phrase by default.

## Reversibility

- **Cost to reverse:** moderate. The file format carries a version; creating at first launch can be turned into an offer without touching the format.
- **What would make us revisit:** a platform whose keyring prompts the person at first launch in a way that reads as a fault, or a number of people losing accounts to a keyring reset that a prompt to write the phrase down would have prevented.
