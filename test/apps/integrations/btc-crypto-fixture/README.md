# `test/apps/integrations/btc-crypto-fixture/`: a Crypto of Bitcoin that holds no key

**What lives here.** `files/` is the bundle of a site that offers one Crypto, `Test Bitcoin`. Its hidden host (`crypto.js`) answers `CRYPTO_RULES_0_2` for `BTC_0_1` as the browser's own
Bitcoin Crypto does, so an install runs it through every behaviour vector of the standard and it then answers `orivon.use('BTC_0_1')`: the native segwit (BIP-84) or taproot (BIP-86) address
of a public key, on the network the path and the Address list's format name; for `signTransaction` and `signMessage` the request an Account signs (the PSBT the page sent, or the frame of a
message: the address, a line feed, the message); the facts the person reads of it (a headline, `Send N sats` or `Sign a message`, and rows of a label and a value: each output as `Pays` or,
when it pays a key the Account gave, `Back to you`, and the fee when every input names its amount); and, from the Account's answer, what the call gives (the signed PSBT and the transaction its
witnesses make, or the base64 of a message's signature). It refuses an answer that is another transaction than the one asked, or that carries no signature of a key the Account gave. `bitcoin.js`
is what it is written on, with nothing imported: SHA-256, RIPEMD-160, bech32 and bech32m, the BIP-341 tweak of a key, and the reading of a PSBT.

It reads no chain and declares no use: the proof of an input's amount is the page's own (a PSBT that names no previous transaction is signed as it comes, or refused by the Account).

`window.cryptoState()` counts what the host was asked (`calls`) and names each call `prepare` was handed (`prepared`). `window.cryptoBehaviour({ wrongAddress, otherPath, extraField, noFacts, chips })`
makes it dishonest or unable to read, for a spec that watches an install refuse it or the browser refuse what it answers; `chips` makes `read` answer four danger chips. `site.mjs`'s
`behaviour` is how it starts.

`site.mjs` returns the files as a map and as the files of a site that offers the Crypto, with the options a spec varies: the starting behaviour, the id, the name and the codes the declaration
names. `test/integrations/btc-crypto-support.ts` gives a spec the site, its install and Replace (the Crypto made the one that answers Bitcoin, as a person does it on Integrations > Crypto),
the keys of the fixture Account's device and the payment a device signs; `src/main/wallet/tests/btc-crypto-fixture.test.ts` holds the fixture to the vectors and to the libraries the browser uses.

Asked with an `about`, as the one provider of the crypto codes asks, it answers each call by its kind (the addresses or the key itself, a cipher call, several requests, a record, a signing
request with its words and the keys that sign), gives a risk with each reading, and answers `bad-signature` for a signature that is not the Account's. Its declaration takes the doors a spec hands
in (`page`), and `pageScript` the code that answers them: `test/integrations/fixture-doors.ts` hands the browser's own Crypto's, so the page's name is served by the fixture once it is the Crypto
that answers.

**What it depends on.** Nothing at runtime beyond the pages' own files.

**What it must never import.** Anything under `src/`.
