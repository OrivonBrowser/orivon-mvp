# `test/apps/integrations/eth-crypto-fixture/`: a Crypto of Ethereum that holds no key

**What lives here.** `files/` is the bundle of a site that offers one Crypto, `Test Ethereum`. Its hidden host (`crypto.js`) answers `CRYPTO_RULES_0_2` for `ETH_0_1` as the browser's own
Ethereum Crypto does, so an install runs it through every behaviour vector of the standard and it then answers `window.ethereum`: the EIP-55 address of a compressed or an uncompressed
public key; for `signMessage`, `signTypedData` and `signTransaction` the request an Account signs (a payload of one byte naming its kind, then its body, and the key's own scheme and path);
the facts the person reads of it (a headline, `Sign a message`, `Sign typed data` or `Send a transaction`, and rows of a label and a value); and, from the Account's signature,
the answer the call gives (r, s and 27 or 28 for a message and typed data, the signed bytes of an EIP-1559 or an EIP-155 legacy transaction). `ethereum.js` is what it is written on, with
nothing imported: Keccak-256, the spelling of an address, the point of a compressed key and RLP.

It provides the group `money` whole, and of it answers `recipient` (an Ethereum address, written with its EIP-55 checksum), `build` (the transaction of a plain Ether transfer) and `place` (the chain's line and count): a transaction takes its nonce at `about.place`. It declares one asset, ETH, which is what makes the browser ask it for that place.

A transaction's open fields are read through `ETH_NET_0_1_READONLY`, which the declaration asks for, by one rule a spec can state: the chain, the next nonce and an estimate of the gas;
with fees open, a legacy transaction at the node's gas price when the latest block has no base fee, else a tip the node suggests and a cap of twice the base fee and the tip. A fee the call
names stays as it is. Nothing is read twice and nothing is padded, so the bytes of an answer follow from what the node said.

`window.cryptoState()` counts what the host was asked (`calls`), names each call `prepare` was handed (`prepared`) and each read of the chain it made (`reads`).
`window.cryptoBehaviour({ wrongAddress, otherPath, extraField, noFacts, chips })` makes it dishonest or unable to read, for a spec that watches an install refuse it or the browser refuse
what it answers; `chips` makes `read` answer four danger chips. `site.mjs`'s `behaviour` is how it starts.

`site.mjs` returns the files as a map and as the files of a site that offers the Crypto, with the options a spec varies: the starting behaviour, the id, the name, the codes and the uses the
declaration names. `test/integrations/eth-crypto-support.ts` gives a spec the site, its install and Replace (the Crypto made the one that answers Ethereum, as a person does it on
Integrations > Crypto), and the reads of what its host was asked; `src/main/wallet/tests/eth-crypto-fixture.test.ts` holds the fixture to the vectors and to the libraries the browser uses.

Asked with an `about`, as the one provider of the crypto codes asks, it answers each call by its kind (the addresses or the key itself, a cipher call, several requests, a record, a signing
request with its words and the keys that sign), gives a risk with each reading, and answers `bad-signature` for a signature that is not the Account's (a transaction or a personal message; typed data is not verified). Its declaration takes the doors a spec hands
in (`page`), and `pageScript` the code that answers them: `test/integrations/fixture-doors.ts` hands the browser's own Crypto's, so the page's name is served by the fixture once it is the Crypto
that answers.

**What it depends on.** Nothing at runtime beyond the pages' own files.

**What it must never import.** Anything under `src/`.
