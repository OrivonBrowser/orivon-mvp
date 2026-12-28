# `src/packages/coin-lib/keys/`: the key layer, and the published vectors it must reproduce

**What lives here.** Everything that turns a recovery phrase into a key and a key into a signature, and nothing else.
`mnemonic.ts` makes a phrase (`newPhrase`, 128 or 256 bits), reads one in its canonical form (`canonicalPhrase`) and seeds it
(`seedFromPhrase`, which also returns the phrase to seal); `entropyFromPhrase` and `mnemonicFromEntropy` convert a phrase to the bytes it encodes and back, which is what the signer is sent. `hd.ts` derives a private key (`derivePrivateKey`) or a 33-byte public
key (`derivePublicKey`) at a path. `secp256k1.ts` signs a 32-byte digest with ECDSA (`signEcdsa`, with a recovery id) or BIP-340
(`signSchnorr`), and gives the compressed and x-only public keys. `key-vectors.json` is the table of published values the layer must
reproduce. The design is in [`ADR-0186`](../../../../docs/decisions/ADR-0186-wallet-cryptography-is-pure-js-from-noble-and-scure-pinned-as-direct-dependencies.md).

**What it depends on.** `@noble/curves`, `@noble/hashes`, `@noble/ciphers`, `@scure/base`, `@scure/bip32`, `@scure/bip39` and
`@scure/btc-signer`, each an exact direct dependency of `package.json`, and [`../../../wallet/key-list.ts`](../../../wallet/key-list.ts) for the path
grammar. Nothing else.

**What it must never import.** `electron`, `node:*`, `elliptic`, `crypto-browserify` or any other signing library, anything in
`src/main/`, `src/broker/` or `src/preload/`, or a coin's own folder. A test reads every import of this folder
([`tests/imports.test.ts`](tests/imports.test.ts)). The packages above are the only ones that sign.

**Tied to Electron?** No: pure functions over bytes. Its caller holds the seed; no function here keeps a
key between calls.

**Owner stream.** `broker`, as for [`src/wallet/`](../../../wallet/README.md).

## Design notes

**A signature takes a digest, never a message.** `@noble/curves` cuts any message up to 8192 bytes to its leftmost 256 bits, so a
caller that forgot to hash would let a page choose a message that begins with another request's digest. `signEcdsa` and
`signSchnorr` refuse anything but 32 bytes. Prehash is off and low s is on; the nonce is RFC 6979, so a signature is the same
each time (BIP-340 draws fresh auxiliary randomness unless it is given).

**One grammar for a path.** `hd.ts` calls `parsePath` of `key-list.ts` and steps with `deriveChild(number)`. The library's
string `derive` accepts `044'`, and an index of 2^31 or more would reach the hardened index it aliases. A test feeds the same
refused and accepted spellings to derivation and to `keyListMatches`.

**No node outlives a call.** The private key is copied out before `wipePrivateData`, because the library's getter returns the
node's own buffer. Each parent is wiped as soon as its child exists, the account node included, and a thrown step wipes the node
it stopped at. The big-integer form of a scalar inside the library cannot be zeroed. `derivePublicKey` returns the key only:
a chain code or an extended key would link every per-site address of an account.

**A phrase has one canonical form.** NFKD, lower case, trimmed, single spaces, then the checksum against the word list. The library's
seed function checks only the word count, so a phrase with one wrong word would seed an empty wallet, and validating a cleaned
string while seeding the raw one would make `Abandon ...` a second wallet. `seedFromPhrase` validates, seeds and returns the same
string. The passphrase is NFKD and otherwise as typed. Import accepts the 12, 15, 18, 21 and 24 words BIP-39 defines; a new
phrase is 12 or 24.

**The vectors are published values, read by two stacks.** [`key-vectors.json`](key-vectors.json) holds BIP-39 (Trezor's English
rows and bip32JP's Japanese rows, whose phrases and passphrases change under NFKD), BIP-32 test vectors 1 to 4, BIP-84 and
BIP-86 for "abandon ... about", NIP-06, BIP-340 rows 0 to 3, the RFC 6979 rows for secp256k1 that Trezor, CoreBitcoin and btcd
share, and the Hardhat default accounts. Each row names its source and none was computed. Never replace a value with what the code
printed: a failing row means the code is wrong. [`tests/key-vectors.test.ts`](tests/key-vectors.test.ts) runs the wallet code over
every row; [`scripts/guards/vectors/key-vectors.mjs`](../../../../scripts/guards/vectors/key-vectors.mjs) recomputes every row with `node:crypto`
and BigInt, transcribed from the specifications, and `npm run check:vectors` runs it with a floor of rows that is never lowered.

**One curve copy.** `viem`, `ox`, `@scure/bip32` and `@scure/btc-signer` resolve the root `@noble/curves` 1.9.1 and the root
`@noble/hashes` 1.8.0. `@libp2p/crypto` (for IPNS) and `app-builder-lib` nest the 2.x majors under themselves and are not reached
from here. [`scripts/guards/tests/noble-copies.test.ts`](../../../../scripts/guards/tests/noble-copies.test.ts) fails on a second path or version.
