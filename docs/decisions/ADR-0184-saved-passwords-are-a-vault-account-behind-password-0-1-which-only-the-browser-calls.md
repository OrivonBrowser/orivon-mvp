# ADR-0184: Saved passwords are a vault Account behind PASSWORD_0_1, which only the browser calls

- **Status:** accepted; amends [ADR-0050](ADR-0050-saved-passwords-stay-in-a-local-file-each-encrypted-by-the-os-keyring.md) on how the browser reads a saved login, and on who else may hold logins
- **Date:** 2026-10-30
- **Type:** security / architecture
- **Decided by:** owner (the built-in password store is a vault Account, and `PASSWORD_0_1` is browser-only); AI recommendation for the shape below, *provisional* where marked
- **Builds on:** [ADR-0168](ADR-0168-accounts-crypto-and-address-lists-are-three-layers-over-the-integration-registry.md) (Accounts), [ADR-0145](ADR-0145-standard-codes-and-the-standard-boundary-module.md) (browser-only codes)

## Decision

The logins a person saves stay where ADR-0050 puts them: `passwords.json`, each password encrypted by the system keyring. What changes
is how the browser reaches them. The store is wrapped as the built-in **vault Account** "Saved passwords (this computer)", and the
chooser and the fill ask for logins through the standard code `PASSWORD_0_1`, a module marked browser-only as a whole.

- **Only the browser calls it.** The module is browser-only at its top level, never per group, so a page asking for
  `PASSWORD_0_1` is planned, asked and answered as for a code that does not exist, and an integration has no door to it. The
  provider answers one caller, the browser's password code (`internal:passwords`), and refuses the other internal names, which the
  router would otherwise let reach any browser-only code.
- **Four functions.** `listForSite(origin)`, `reveal(accountId, origin, id)`, `save(accountId, origin, username, password)` and
  `remove(accountId, id)`. A login is named by the Account that holds it and the id it has there; every vault Account of the
  registry is asked to list: the built-in one first, then each installed Account that is switched on and declares a symmetric
  descriptor with `password-entry`, in the person's order. Each is asked alone, its list waited for a few seconds at most, and the
  installed ones are looked for while the built-in vault is asked, so one that does not answer holds none of the others.
- **A vault Account cannot be mistaken for a wallet Account.** Its descriptor is symmetric, scheme `os-keyring`, capability
  `password-entry`, with an empty key list and no derivation path, so the wallet never places it under a coin. It signs nothing,
  gives no key, refuses every request but its four operations, refuses to be removed (logins are removed one at a time in
  Settings, Passwords) and reports itself backed up, since it holds no recovery phrase.
- **The Account is named on every call that writes or reveals, and a failure never moves on.** The router continues to another
  provider only after `unavailable`; an Account that cannot be used now, such as the built-in vault in a private window or on a
  computer with no real keyring, is refused as `denied`, so a typed password is never offered to another vault unasked and a
  chooser opened in a private window asks no vault at all.
- **A reveal stays bound to the page.** Main reads the origin from the tab's top frame, never from the request. The vault refuses a
  login saved under another origin, the chooser fills only an Account and id pair it listed itself, and the frame is checked again
  at the moment the value is sent, as before.
- **Third-party vaults are asked only when the chooser opens.** The password button's count and the decision to open the chooser
  under a focused box read the built-in store alone, so an installed vault does not learn each sign-in page that was visited.

## Context

ADR-0050's rule "No page-visible API" was written when the store had one reader. The wallet layers (Accounts, Cryptos) give a
person's keys the same structure: one place that holds a secret, a typed door to it, and a registry row each. Logins are secrets of
the same kind, and a password manager the person already uses should be able to stand beside the built-in store in the chooser
without a second fill path. A browser-only code is the existing way to give the browser a typed door that no site holds.

## Alternatives considered

- **Leave the store a private service and add the third-party vault later behind a different door.** Two fill paths, one of which
  never gets the origin binding the first one has. Rejected.
- **A page-callable `PASSWORD_0_1` behind a grant.** ADR-0050 rejects a page-visible credential API outright; a grant is one
  click away from a hidden form harvesting a password. Rejected.
- **The router picks the first vault that answers.** A built-in vault that is unavailable would fall through to a third-party one
  with the password the person just typed. Rejected: the Account is named.
- **Mark only `reveal` browser-only.** The other groups would be grantable to pages and a page could tell the code exists.
  Rejected.

## Reasoning

The browser already trusts its own process with the passwords; what it gains is that the trust is expressed once, in a caller name
the router checks, and that a vault from elsewhere has to meet the same typed surface and the same origin rule as the built-in
one. The costs are an extra hop inside the process on each chooser open and each fill, which the measurement in the practice test
watches.

## Consequences

- The chooser and the fill ask the standards, not the store. The store's own methods remain for Settings, the save prompt and the
  password button, which read the built-in store alone.
- A third-party vault Account is an integration the person installs and turns on; the chooser shows the name of the Account that holds
  each login on a dim line under it, with the host of the site the Account came from when it is an installed one.
- `PASSWORD_0_1` has no app-behaviour catalogue row to cover: no page reaches it. The catalogue says so on its coverage line.
- *Provisional:* the save prompt and Settings still write the built-in store directly. Moving them behind `save` and `remove`
  waits for a choice of where a new login goes, which an installed vault Account makes possible and no flow asks for yet.

## Reversibility

- **Cost to reverse:** cheap. The module, its provider and the adapter are additive; the chooser and the fill would read the store
  again.
- **What would make us revisit:** a measured delay in opening the chooser that a person notices, or a vault design that cannot
  answer `listForSite` without learning the page's address.
