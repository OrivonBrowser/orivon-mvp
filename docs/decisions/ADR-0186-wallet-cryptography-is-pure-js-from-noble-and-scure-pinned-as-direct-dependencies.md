# ADR-0186: Wallet cryptography is pure JavaScript from noble and scure, pinned as direct dependencies

- **Status:** accepted
- **Date:** 2026-10-30
- **Type:** security / architecture
- **Decided by:** owner (the wallet's standards: BIP-39, BIP-32, BIP-44, BIP-84, BIP-86, NIP-06 and BIP-340; no native modules, `CLAUDE.md` Rule 8); AI recommendation for the pins, the key-layer rules and the vector checks below
- **Builds on:** [ADR-0168](ADR-0168-accounts-crypto-and-address-lists-are-three-layers-over-the-integration-registry.md) (the Account holds keys and signs), [ADR-0010](ADR-0010-key-derivation-frozen-at-v1.md) (a frozen table checked by a second implementation)

## Decision

Every key the wallet derives and every signature it makes comes from one small layer, `src/packages/coin-lib/keys/`, built on the
pure-JavaScript packages `@noble/curves`, `@noble/hashes`, `@noble/ciphers`, `@scure/bip32`, `@scure/bip39`,
`@scure/base` and `@scure/btc-signer`. Each is a direct dependency pinned to an exact version, at the versions `viem`
already resolves (`@noble/curves` 1.9.1, `@noble/hashes` 1.8.0, `@noble/ciphers` 1.3.0, `@scure/bip32` 1.7.0,
`@scure/bip39` 1.6.0, `@scure/base` 1.2.6) and `@scure/btc-signer` 1.8.1, the last release that wants `@noble/curves`
1.9. The layer has four rules.

- **A signature takes a digest.** ECDSA and Schnorr take exactly 32 bytes, with the library's prehash off and a low s.
  `@noble/curves` signs any message up to 8192 bytes by keeping its leftmost 256 bits, so a handler that forgot to hash
  would let a page choose a message whose first 32 bytes are another request's digest and receive a signature for that
  request. Hashing is the payload handler's job and the layer refuses what it was not done to.
- **One grammar for a path.** A path is read by `parsePath` of `src/wallet/key-list.ts`, which every reader of a path in the
  wallet uses. Derivation steps with `deriveChild(number)`, never the library's string `derive`, which accepts `044'`;
  an unhardened index of 2^31 or more, a leading zero, whitespace and a depth over 255 are refused, so one key has one
  spelling and the signing log and the never-reused index see one key.
- **No node outlives a call.** Derivation steps once at a time and wipes each parent when its child exists, the account
  node included. A private key is copied out before its node is wiped, and the public side returns the 33-byte key
  only: an account-level extended public key would link every per-site address of the account.
- **One canonical phrase.** A recovery phrase is NFKD, lower case, trimmed and single-spaced, checked against its word
  list and checksum by the layer itself (the library's seed function checks only the word count), and that one form is
  validated, seeded and handed back for sealing. A new phrase is made at 128 or 256 bits; import accepts every size
  BIP-39 defines.

Two checks keep the layer true. `src/packages/coin-lib/keys/key-vectors.json` holds only published values (BIP-39 from Trezor's and
bip32JP's files, BIP-32 test vectors 1 to 4, BIP-84 and BIP-86 for the "abandon ... about" phrase, NIP-06, BIP-340
vectors 0 to 3, RFC 6979 vectors for secp256k1, and the Hardhat default accounts). The wallet code reproduces every row,
and `scripts/guards/vectors/key-vectors.mjs` reproduces every row again with `node:crypto` and BigInt alone, from the
specifications. `npm run check:vectors` runs every `scripts/guards/vectors/*-vectors.mjs`, keeps an append-only list of the
modules that must exist with a floor of rows for each, and refuses a module that imports anything but `node:*` and its
own folder. And one copy of `@noble/curves` serves every wallet import: a test resolves it from the root, `viem`, `ox`,
`@scure/bip32` and `@scure/btc-signer` and fails on a second path or version.

## Context

The wallet needs BIP-32 derivation, secp256k1 ECDSA with recovery for Ethereum and Bitcoin, BIP-340 for Nostr and
Taproot, and PSBT signing, in the signer process, with no native module (Rule 8). `viem` is already a dependency and
resolves the noble and scure versions above, so pinning them adds no second copy. `@libp2p/crypto`, which `ipns` needs at
run time, wants the 2.x majors and keeps them nested under itself, as `app-builder-lib` does for `@noble/hashes`; those
copies serve IPNS and packaging and are not reachable from the wallet. The root `@noble/hashes` therefore moves from 2.4.0
to 1.8.0, and its one importer outside the wallet, the Swarm chunk hash, uses a subpath both majors export.

## Alternatives considered

- **Caret ranges on the direct dependencies.** An `npm install` could move a signing path to a version nobody reviewed,
  and could split the one curve copy. Exact pins make a change of version a commit.
- **`viem/accounts` as the key layer.** It is Ethereum's: Bitcoin and Nostr need the same keys, and its account objects
  derive from a path string with the library's `derive`. `viem` stays in a coin's own folder for what is Ethereum's.
- **`bitcoinjs-lib` with `tiny-secp256k1`.** Version 2 of `tiny-secp256k1` is WebAssembly loaded by a path that differs
  per runtime and version 1 is a native addon. `@scure/btc-signer` is pure JavaScript from the author of noble and shares
  its curve copy.
- **`elliptic` through `crypto-browserify`.** It is in the tree for Node shims. It is not constant-time and not
  maintained, and is never used to sign.
- **`node:crypto`.** It has no BIP-340, takes a random nonce for secp256k1 ECDSA, and `src/wallet` runs where `node:*` is
  not imported.
- **`@noble/curves` 2.x.** `viem`, `ox` and `@scure/btc-signer` resolve 1.9, so 2.x would be a second copy under every
  wallet import. Revisit when `viem` and `@scure/btc-signer` move.

## Reasoning

The layer is small enough to read whole, and the four rules close the four mistakes a caller of these libraries can make
without noticing: a message that is not a digest, a path spelled two ways, a node left holding a key, and a phrase that
seeds a different wallet than the one that was validated. A table of published values read by two stacks that share no
code catches a derivation that is wrong in the same way in the wallet and in its own test.

## Consequences

- A phrase held as a string, the big-integer form of a private scalar inside the library and the seed while derivation
  runs cannot be zeroed in JavaScript. The wipes are best effort; the signer's process boundary, not the wipes, keeps the
  key from the rest of the browser.
- A newer `viem` that resolves other versions needs the pins moved together, the vectors re-run, and the resolution test
  edited in the same commit.
- Every later vector module (addresses, transactions, events) is a file of `scripts/guards/vectors/` with a row in the required
  list, and is checked the same way.

## Reversibility

- **Cost to reverse:** moderate. The layer's functions are the only callers of the packages; swapping the library means
  re-running the same vectors.
- **What would make us revisit:** `viem` and `@scure/btc-signer` moving to `@noble/curves` 2.x, or an advisory in a pinned
  package that no pinned release fixes.
