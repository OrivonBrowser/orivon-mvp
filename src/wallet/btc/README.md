# `src/wallet/btc/`: the Bitcoin Crypto, and what a person confirms before it signs

**What lives here.** Everything `BTC_0_1` needs that is not the key layer and not the Crypto. The Crypto itself is the wallet package's
(`../../packages/wallet/btc/`): it turns a public key into a native SegWit or Taproot address, a site's call into the request an Account
signs, and what the Account answered into the result, after judging it (`psbt-answer.ts`, `own-scripts.ts`; why: [`DESIGN.md`](DESIGN.md)).
It holds no key. What the Crypto cannot do without the Account's keys or the wallet's own indexes stays here as the browser's library:
`btc-code.ts` is what the build knows of `BTC_0_1` apart from any Crypto (the code, the keys a Crypto of it asks for, the spelling of an address,
the network of the address a site chose), `own-inputs.ts` is the receive indexes a request spends and the hash type an input of the person's names,
`btc-build-call.ts` reads a payment's arguments into a build, and `swap-refund-call.ts` prepares and finishes the refund of a swap at the key of the
swap's own chain, which no Crypto's request may name. It holds no key. `answer-checks.ts` checks an answer to each payload type, whoever finishes the request (`../answer-check.ts`): it reads the pinned keys, never a Crypto's `carry`, says whose a refusal is, and gives back the request's PSBT or refund with only checked signatures. `btc-build.ts` builds a payment from the coins a site lists (those at its receive address and its change address, and for the payments caller alone those at the receive addresses of the indexes it was given; `buildableCoins` is the largest coins of a list that one build can prove and fit, the only ones the payments count; `selectSpend` is the coin selection of that build with no coins read, which the payments planner and executor ask whether an amount and its fee fit), `coin-select.ts`
chooses the coins, `btc-format.ts` is the key spellings a list names (`p2wpkh`, `p2tr`, per network), the Taproot list beside a list and the swap refund keys, and
`btc-signed.ts` reads a finished transaction back (its id and outputs), so a payment can check what was signed against what was confirmed. `btc-address.ts` and `btc-paths.ts` read and write addresses and derivation paths without throwing. `psbt-inspect.ts` is the
one reader of a PSBT in the wallet, and `psbt-screen.ts` is what a page's PSBT is put through before it is signed: it leaves the signer the inputs the page named and the site was given the address of, takes the key origins off the rest, and refuses a hash type it never signs. `btc-decoder.ts` is the decoder of `BTC_0_1`: the facts of a payment or a message request.
`swap-refund.ts` builds, reads and finishes the one transaction that takes a Lightning swap's lockup back through its time-locked leaf, and `swap-spend.ts` reads how a transaction spent that lockup (the claim leaf, which shows the preimage, or the refund leaf). `bip322.ts`, `bip137.ts` and `message-frame.ts` sign, verify and frame the two message formats: BIP-322 simple, and BIP-137 for P2PKH, P2SH-P2WPKH and P2WPKH keys.
`conformance.ts` presents any Crypto of the code as the implementation the module's behaviour vectors run against. `btc-0-1.vectors.json` is the
table of published values the code must reproduce; `scripts/guards/vectors/btc-vectors.mjs` recomputes it with `node:crypto` alone.
The handler that signs is [`../sign-payloads/btc.ts`](../sign-payloads/btc.ts), the module is
[`../../standards/official/btc-0-1.json`](../../standards/official/btc-0-1.json).

**What it depends on.** `@scure/btc-signer`, `@scure/base`, `@noble/hashes` and `@noble/curves`, as exact direct dependencies of
`package.json`, and the types of [`../crypto.ts`](../crypto.ts), [`../account.ts`](../account.ts),
[`../address-list.ts`](../address-list.ts) and [`../answer-verdict.ts`](../answer-verdict.ts). `../sign-payloads/btc.ts` also depends on [`../keys/secp256k1.ts`](../keys/README.md).

**What it must never import.** `electron`, `node:*`, `src/main/`, `src/broker/`, `src/preload/`, or anything that opens a
connection. What a build reads from the network (`getTransaction`) and from the Account (`publicKey`) is passed in as functions,
so a test hands it fakes and the owner of the connection counts the reads. No file here but the signing handler touches a
private key.

**Tied to Electron?** No: pure functions over bytes and strings. `btc-decoder.ts` keeps one module-level setting, the context the
wallet installs with `setBtcDecoderContext`; everything else is stateless.

**Owner stream.** `broker`, as for [`src/wallet/`](../README.md).

## Design notes

**An input's amount counts only when a previous transaction proves it.** A SegWit v0 signature commits to the amount of its own
input and to nothing else, so a PSBT that lies about the amount of another input makes the fee on the sheet false while every
signature stays valid. `psbt-inspect.ts` therefore takes an amount from `nonWitnessUtxo` only, after hashing it (without witnesses)
to the input's outpoint and comparing the output at that index with any `witnessUtxo` the PSBT also claims. A Taproot input is the
exception, because BIP-341 signs every input's amount and a false one makes the signature invalid instead of the fee wrong, so
its `witnessUtxo` is enough. `prepare` fills a missing proof from the injected `getTransaction` (at most `MAX_PROOF_READS` reads
a call), the signing handler refuses a v0 input of the person's that has none, and the decoder computes the fee from proven
amounts only: with a foreign input unproven it says the fee cannot be checked and rates the payment severe. The library's own
check is skipped for a transaction with non-final inputs, which is why `attachProof` and `previousOutput` hash it themselves.

**The handler signs an input only when the key is provably the person's.** A PSBT is the site's, so its key origins are claims.
An input is signed when its derivation entry names a key whose path is `m/84'` or `m/86'` plus coin, account, chain and index, with
the request's own coin, account and index (chain 0 or 1: the receiving and the change key, the two scripts the sheet counts as
the person's) or, for a request that carries `ownIndexes`, the receiving key of one of those indexes in the same coin and account,
and the key the signer derives at that path is the key the entry names and the key the input's own script pays to. Only the
browser's payments carry `ownIndexes` (main fills it from the addresses the wallet took for the person's own receiving, a Boltz
refund's among them, and `prepare` keeps those that an input of the PSBT names); a request whose list is not at most
`MAX_OWN_INDEXES_PER_REQUEST` whole indexes is refused whole, and the change key of such an index is never signed.
Another address of the account, such as the main address when a site holds an address of its own, is left unsigned, so a site
that learns another address's public key cannot have its coins spent under a sheet about its own. The entry's fingerprint must be the seed's or zero, and that is only a filter: a builder is not told
the master fingerprint (the path `m` is outside the Crypto's key list), so a PSBT it builds writes zero, and the ownership proof
is the public key, not the fingerprint. Anything else in the PSBT is left unsigned, and a request that leaves nothing to sign
is refused. The sighash must be ALL (ECDSA) or DEFAULT or ALL (Taproot); `tapMerkleRoot` and a foreign `tapInternalKey` are
refused, since this wallet signs only the BIP-86 key path. Private keys are zeroed after each request.

**The path picks the algorithm.** A Crypto states one `requires.scheme`, and the triage hands over the scheme of the first
descriptor that serves a list, so a Taproot list reaches `prepare` with the ECDSA scheme. `prepare` therefore asks for the scheme
of the path's purpose (84 is ECDSA, 86 is Schnorr), and the handler accepts either secp256k1 scheme word and chooses by purpose.

**The decoder reads the payload alone, and the wallet tells it who the person is.** `decodeBtc` takes bytes and nothing else, as
a built-in decoder must. Which outputs are the person's own, so that change is not shown as a payment, and which network the
addresses are written for are what only the wallet knows; it installs them with `setBtcDecoderContext({ owns, network })`. With no
context every output is a payment on mainnet. Up to three payments are listed in full and the rest are totalled. A fee above a
tenth of what is sent or above 500 sat/vB is called out; an OP_RETURN output and a message are shown as text only when they hold no control character (a note must also be one line), with every character that draws as nothing or as a blank spelled `\u{...}` and counted as its spelling, so padding shows as what it is and a cut says how long the message was; an
output that burns coins is named as such; replaceability and a locktime are stated. A message request ends "This moves no coins."

**Coin selection looks for an exact fit, then accumulates.** `coin-select.ts` searches for a combination that leaves no change
(branch and bound, bounded by `MAX_SEARCH_TRIES`), and otherwise adds the largest coins first. Change below the dust limit of its
own script (294 sats for P2WPKH, 330 for P2TR) is paid to the miners. The fee is the rate times the real size of the transaction,
rounded up; a coin that costs more to spend than it holds is never chosen. The change address is the internal address at the index of
the site's own, and a build accepts a coin only at that receive address or that change address: it never searches the account, so it
cannot tell a site whether another address is the person's.

**A message is signed over the address it claims.** `messagePayload` frames the request as `address`, a line feed and the message.
The handler derives the script of its own key at the request's path and signs only when that script is the address's, so a request
cannot name an address the person does not control. The answer is the base64 of the witness stack, without the optional `smp` prefix,
which the verifier accepts either way. A Taproot signature draws fresh auxiliary randomness, so only its validity, not its bytes,
can be compared with a published one.

**Testnet and regtest are told apart by the list's format.** Both use coin type 1 and base58 versions are shared, so the path alone
cannot say which. `p2wpkh-testnet` and `p2tr-regtest` are the `format` of the six lists; `addressFromKey` reads it, and `prepare`
takes the network from the address the site chose, after checking that its script kind and coin type agree with the path.

**Why `@scure/btc-signer` is held at arm's length.** Version 1.8.1 rejects `allowUnknownVersion` with a numeric version (the check
is inverted), so a BIP-322 transaction uses version 0 without the flag; `preimageWitnessV0` and `preimageWitnessV1` already return
the digest to sign, so no second hash is taken; and `tx.id` throws on a transaction that is not final. Each of these is pinned by a
test that reproduces a published vector byte for byte.

**A taproot amount is proven only by a taproot signature.** BIP-341 signs every input's amount, so beside only taproot inputs a
witnessUtxo is enough. A segwit v0 signature commits to its own input's amount alone, so in a PSBT that holds any other kind of
input a taproot amount counts only when a previous transaction proves it, and `prepare` reads one for it like any other input.

**A swap's refund is signed by a key no address list reaches, and only in one shape.** The refund key of a swap is on chain 2 of the first
BIP-84 account (`swapRefundPath`), so it is neither a receive nor a change address and a site can neither list nor sign with it. Only
`signSwapRefund`, a function of the browser's own code, reaches it, with a `btc-swap-refund` payload: one input that names only the refund
leaf of that key, `nLockTime` equal to the leaf's height, `nSequence` `0xfffffffd`, one output whose amount and fee are bounded. The output
pays an address of the Account and the signer proves it: the output names the key origin of that address (a BIP-84 or BIP-86 path of the
refund key's coin), the signer derives the key at that path from its own seed, and signs only when it is the key named and the one the
output's script pays to, so no address that is not the seed's is ever paid. `signSwapRefund` takes the path as its third argument (a fresh
address the swap kept), or with none pays the address the call was made for; the Crypto writes the origin into the output and checks it
first, and the signer checks it again. The sheet says "Take back" because that address is the person's own. The handler refuses a
`tapLeafScript` in any other PSBT, so a PSBT payload cannot be turned into the refund, and the refund payload cannot spend anything else.
The signature commits to the leaf, so the key signs nothing but that leaf's script path.
