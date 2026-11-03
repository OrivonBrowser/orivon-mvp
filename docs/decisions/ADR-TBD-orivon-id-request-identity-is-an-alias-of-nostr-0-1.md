# ADR-TBD: `orivon.id.requestIdentity` and `window.nostr` are two doors onto the `NOSTR_0_1` code

- **Status:** accepted
- **Date:** 2026-11-03
- **Type:** architecture / security
- **Decided by:** AI recommendation accepted by default
- **Related:** [ADR-0067](ADR-0067-wallet-accounts-and-named-identities-connect-automatically-only-on-a-level-4-site.md) (a named identity
  connects by itself only on a Level 4 site), ADR-TBD wallet globals are compatibility shims over the wallet codes (the seam
  `window.nostr` is installed through)

## Decision

`orivon.id.requestIdentity({ kind: 'nostr' })` and `window.nostr` (NIP-07) are two ways into the one wallet code `NOSTR_0_1`, asked
under the calling origin. Neither holds a key, a grant or a ledger of its own.

- **One key.** An identity's key is the Account's NIP-06 Nostr key that `NOSTR_0_1.getPublicKey` answers for that origin: the same
  key on every site given the shared one, another on a site the person gave a key of its own. It is never a key derived from the app
  keys' seed.
- **One grant.** `requestIdentity` asks the ordinary code question for `NOSTR_0_1` `public-key` and `sign`, so the rows it makes are
  the rows `window.nostr` and `orivon.use('NOSTR_0_1')` read. A page connected through one is connected through all, and the
  switches on the site's Uses page end all three.
- **The handle is thin.** `publicKey()` is `getPublicKey`; `signEvent` takes NIP-01's `created_at`, `kind`, `tags` and `content` and
  no other field, so a page cannot name the key it signs as, and draws the confirmation sheet on every call. `nip44` is not a member
  of the handle: it stays on the code, where it has a right of its own (`encrypt`).
- **`denied` stays uniform.** A person's Reject, a function never given and a right taken back are all `denied`, as everywhere in the
  API, and a refused call leaves the handle open. The handle becomes `revoked` (`closed` rejects `revoked`, later calls reject
  `revoked`) only when the key itself is gone, which it tells from a Reject by asking `getPublicKey` again: that call draws no sheet
  and no question, so a person who rejected a signature is never asked twice and never loses the handle.
- **`window.nostr` is a handler behind `compat.nostr`.** `getRelays` answers an empty map. `getPublicKey` needs `public-key`.
  `signEvent` needs `public-key` and `sign`, asked in one question at the first call; the key is needed anyway to hold the page's own
  claim, and the signed event carries it back. `nip44.encrypt` and `nip44.decrypt` need `encrypt`, apart from signing. NIP-04 answers
  `unavailable` with words that name NIP-44, and is never answered with NIP-44's cipher.
- **The page's claim is held against the origin's key.** An event with a `pubkey` other than the key this origin was given is
  `invalid` before a sheet is drawn; an `id` or `sig` the page brings is ignored; the answer is checked field by field and by the
  NIP-01 hash before it reaches the page.
- **Concurrent first calls are answered as calls that waited.** A client that asks for the key and a signature at login is answered
  after one question at a time per tab and site, never refused for asking while the person reads.

## Context

Nostr clients find a signer through `window.nostr`, and Orivon's own contract promised named identities through
`orivon.id.requestIdentity`. Built apart, the second would need a key store and a connect prompt of its own, and the person would
see two connections to one npub with two ways to take it back.

## Alternatives considered

- **A separate identity store behind `requestIdentity`.** Rejected: a second key, a second prompt and a second revoke for the same
  npub, with an npub that would differ from the one `window.nostr` shows the same site.
- **Mapping every `denied` on a granted function to `revoked`.** Rejected: a person's Reject would end the handle, and a site could
  not tell which it was without a second kind of refusal that the API keeps uniform. The re-probe through `getPublicKey` separates
  the two without one.
- **Asking for `sign` alone at `signEvent`.** Rejected: the checks need the key, and the signed event reveals it, so the row
  discloses nothing the call does not.
- **Serving NIP-04 through NIP-44.** Rejected: NIP-04 messages are not authenticated, and a client that believes it spoke NIP-04
  would be reading and writing a different format.

## Reasoning

A single code is the seam where the site's trust, the Account's key and the confirmation are enforced. Everything above it is a
spelling of the same call, so the tests that prove the code also bind both doors, and one switch cannot leave one door open.

## Consequences

- Existing `window.nostr` clients work with a page-visible `denied` code on a decline and on a Reject, and cannot tell the two apart.
- A site that holds `NOSTR_0_1` rows through `orivon.use` is already connected for both doors, and the reverse.
- Relay lists are the client's to hold: the provider names none.
- A named identity of any kind other than `'nostr'` answers `null` until another kind has a code to alias.

## Reversibility

- **Cost to reverse:** moderate: apps that use the identity handle would need the code instead.
- **What would make us revisit:** a second identity kind whose key is not an Account key, which would need a store of its own and
  a rule for how it shares a grant.
