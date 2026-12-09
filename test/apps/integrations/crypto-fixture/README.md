# `test/apps/integrations/crypto-fixture/`: a Crypto of Nostr that holds no key

**What lives here.** `files/` is the bundle of a site that offers one Crypto, `Test Nostr`. Its hidden host (`crypto.js`) answers
`CRYPTO_RULES_0_2` for `NOSTR_0_1` as the browser's own Crypto of the code does: the `npub` of an x-only key, the signing request of a
`signEvent` call (the event as the canonical JSON the Account signs) and the signed event built from the signature. The bech32 and the
event id are written out in the page, so the fixture needs nothing from `src/`. `window.cryptoState()` counts what it was asked and
`window.cryptoBehaviour({ wrongAddress, otherPath, extraField, noFacts, chips })` makes it dishonest or unable to read, for a spec that watches an install
refuse it or the browser refuse what it answers; `chips` (off unless asked) makes `read` answer four danger chips, for a spec that watches how the sheet draws them.
The Account signs and the browser checks the signature against the key before the Crypto is asked to finish, so the fixture only builds the signed event from a signature it is given.

`site.mjs` returns the files as a map and as the files of a site that offers the Crypto, with the options a spec varies: the starting
behaviour (written to `behaviour.js` as `window.cryptoDefaults`), the id, the name and the codes the declaration names.
`test/integrations/nostr-crypto-support.ts` gives a spec the site, its install and Replace (the Crypto made the one that answers Nostr, as a person does it on Integrations > Crypto), and the
reads of what its host was asked; `launchNostrRig({ fixtures: true })` in `nostr-provider-support.ts` is the shell of the `window.nostr` specs on this Crypto and the fixture Account.
`src/main/wallet/tests/nostr-crypto-fixture.test.ts` holds the fixture to the vectors of the interface and of `NOSTR_0_1`.

**What it depends on.** Nothing at runtime beyond the pages' own files.

**What it must never import.** Anything under `src/`.
