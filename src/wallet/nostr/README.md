# `src/wallet/nostr/`: the library of NOSTR_0_1: its checks, NIP-44, the decoder and `window.nostr` (NIP-07)

**What lives here.** The wallet's library of Nostr: what core's checks and the installed Crypto both read, and nothing that holds a key. The
Crypto of `NOSTR_0_1` itself (`crypto.ts`, the facts of a signature in `facts.ts`, the four functions of `CRYPTO_RULES_0_2` in `provider.ts`) is the
wallet package's, [`src/packages/wallet/nostr/`](../../packages/wallet/README.md). `nostr-code.ts` is the code, its scheme, the codes it requires, the
npub of a key (`nostrKeyAnswer`), `NOSTR_SPELLING`, the spelling core's address views use, and the check of a signature against the event id
(`nostrAnswerHolds`), which the signing flow runs on every Account's answer. `nostr-cipher.ts` is the two functions that turn `nip44Encrypt`
and `nip44Decrypt` into a request for an Account's cipher operation and its answer back into a result (`prepareNostrCipher`, `finishNostrCipher`).
`nip44.ts` is NIP-44 version 2 as pure functions over bytes, which the signer calls with a private key it holds (`cipher`) and the conformance run
needs. `nostr-decoder.ts` is the decoder `nostr-0-1` and the tone of a signature (`nostrTone`). `npub.ts` is the npub of NIP-19 and hexadecimal.
`conformance.ts` runs the behaviour vectors of the module against a Crypto through an Account that holds a published test key. `nip01.ts` holds the
event rules (the NIP-01 id), `bech32.ts` and `hex.ts` their encodings, `errors.ts` the error constructor they share, and `kind-screening.ts` the tone
of a signature's question. `nip07.ts` is the NIP-07 mapping behind `window.nostr`, backed by the Account's Nostr keys
(an npub must be the same on every client site, which a per-origin app key cannot give:
[`capability-api.md`](../../../docs/architecture/capability-api.md) section Two kinds of identity): it is pure, turns a request of the
page into a plan, and checks that what the Account signed is the event that was asked about, under the key the origin was given. The page-side
installer is [`src/preload/surface/nostr.ts`](../../preload/surface/nostr.ts) and the handler that carries a plan out as the origin's own
`NOSTR_0_1` calls is [`src/main/wallet/compat-nostr.ts`](../../main/wallet/compat-nostr.ts); `orivon.id.requestIdentity` asks for the same
code, so the two share their rows. The event payload an Account signs is
[`../sign-payloads/nostr.ts`](../sign-payloads/nostr.ts); the module is
[`nostr-0-1.json`](../../standards/official/nostr-0-1.json), registered with its decoder in
[`builtin-decoders.ts`](../../main/standards/builtin-decoders.ts).

**What it depends on.** [`../`](../README.md) (the Account, Crypto and address list types, the table its decoder declares its warnings into, the key layer in
[`../keys/`](../keys/README.md)), [`../../contracts/`](../../contracts/) for the error codes, the types of
[`../../standards/`](../../standards/README.md) (`BuiltinDecoder`, `ConformanceInvoke`), and the pinned noble and
scure packages. `nostr-decoder.ts` and the files it imports are read by `src/main/standards/builtin-decoders.ts`.

**What it must never import.** `electron`, `node:*`, anything in `src/main/`, `src/broker/`, `src/preload/` or `src/packages/`, any other
coin's folder, or a Nostr library. [`../keys/tests/imports.test.ts`](../keys/tests/imports.test.ts) refuses `node:*`, Electron and the
signing libraries anywhere in the wallet.

**Tied to Electron?** No: pure functions and plain data.

**Owner stream.** `broker`, as for [`src/wallet/`](../README.md).

## Design notes

**Every signature and every private message is confirmed.** The module puts `signEvent`, `nip44Encrypt` and
`nip44Decrypt` in the `account` section, which asks on every call, so a kind never makes a signature silent. The kind
only sets how the confirmation reads: `nostrTone` is high for a delegation and for kinds 0, 3, 5, 10002, 22242 and 27235
(who a key is, who it follows, what it deletes, where it publishes, a login to a relay, a login to a web address), medium for
4 and 14 and for a kind it does not know, and low for 1, 6 and 7. A login names where it works: the facts of a kind 22242
carry its relay and those of a kind 27235 its method and address, each as the host first and the whole address after it, quoted, and a login that does not name exactly one place,
names a place that is no `ws:`/`wss:` (relay) or `http:`/`https:` (address) URL, or hides a host behind a user name, reads as unreadable, so the person is never asked to sign a login without being told what it logs into. A test keeps the low kinds equal to the ones `kind-screening.ts` lets through.
`getPublicKey` is in the `addresses` section and is `local`, so reading the key asks nothing once the site holds the grant.

**No raw signing oracle.** `signEvent` takes a structured object; the Account serialises it, computes the NIP-01 id and signs, and
every signature asks the person (the first note above says how loud). Check the injection against real clients before relying on it
([`open-questions.md`](../../../docs/open-questions.md) C4).

**The module says `createdAt`.** A name in a module's type language is camelCase, so `created_at` cannot be a field of
the event. `signEvent` takes and returns `createdAt`, and `prepare` writes the event with NIP-01's `created_at` into the
payload. `window.nostr` speaks NIP-07's `created_at`, so whatever carries a NIP-07 call to this module renames the field in
both directions.

**One event, one payload.** The payload is the four fields as JSON in a fixed order with no whitespace, and `readNostrEvent`
accepts only bytes equal to what `encodeNostrEvent` writes for the event it read. The decoder, the tone and the Account's
hash therefore describe the same event, and a duplicated key or a second spelling cannot show one thing and sign another.
The Account takes the public key from its own key and computes the NIP-01 id from the payload, so the Crypto cannot choose
the key an event is signed under. `finish` verifies the signature against that id and key before returning the event.

**Characters NIP-01 leaves to the library.** NIP-01 escapes seven characters in `content` and writes every other one as it
is, while a JSON library escapes the rest of the control characters and a lone surrogate has no UTF-8 at all. Clients that
differ there would compute another id for the same event, so an event holding one is refused in `content` and in a tag.

**The Crypto builds no cipher key and sees no secret.** `prepareNostrCipher` checks the shape of the call and writes the
`CipherRequest`; the Account computes the conversation key from its own private key, with `cipher`, and returns only the
text. `finishNostrCipher` checks that the answer is a NIP-44 payload or UTF-8 text before it goes to the page. These two
are the browser's, not the Crypto's: a Crypto offered by an integration has nothing to add to a private message, because
the Account does the work, and the wallet package's Crypto answers `unsupported-operation` to the cipher calls.

**Text from an event is never drawn as blank space.** The text of a note, a tag name and a login's address are quoted and cut to what they draw: a line break is a space, and every other character that draws as nothing or as a blank (the Braille blank, the Hangul fillers, the variation selectors, zero-width and bidirectional marks) is written `\u{...}` and counts as its spelling, so padding shows as what it is and a cut says it cut (`...`). The list is `../../standards/decoders/hidden-characters.ts`, the one the other coins and the sheet use.

**The private-message facts have their own bytes.** A private-message call has no signed payload, so
`nostrCipherFactsPayload` builds the bytes the decoder reads: the byte 1 or 2, the other party's 32-byte key, then the text
or the payload. A signing payload begins with `{`, so the two never read alike, and a text that looks like an event is
shown as a message.

**NIP-44 stays at the 2-byte length prefix.** Plaintexts run from 1 to 65535 bytes, which is the limit every published
vector assumes and the limit of the reply an Account is allowed to give. The 6-byte prefix a later revision of the standard
adds is refused as bad padding. NIP-04 is not offered at all.

**The vectors are published values, read by two stacks.** [`nip44.vectors.json`](nip44.vectors.json) is the NIP-44 file byte
for byte, pinned by the checksum the standard prints; [`nostr-0-1.vectors.json`](../../standards/coins/nostr-0-1.vectors.json) holds the NIP-06 and
NIP-19 rows copied from their standards and signed events written once with the BIP-340 reference algorithm. Each is run
over the wallet code by [`tests/`](tests/) and recomputed from the specifications with `node:crypto` and BigInt by
[`scripts/guards/vectors/nostr-vectors.mjs`](../../../scripts/guards/vectors/nostr-vectors.mjs), through `npm run check:vectors`, whose
floor of rows is never lowered. Never replace a value with what the code printed: a failing row means the code is wrong.
