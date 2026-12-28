# `test/apps/integrations/test-account/`: an Account that keeps its keys in its own page

**What lives here.** `files/` is the bundle of a site that offers one Account, `Fixture Keys`. Its hidden host (`account.js`) answers
`ACCOUNT_0_1` for the Nostr scheme: the x-only public key at a path under `m/44'/1237'/`, and a BIP-340 Schnorr signature of a Nostr
event, which it hashes as NIP-01 says. The curve is a small BigInt `secp256k1.js`, so the fixture needs nothing from `src/`.
`window.accountBehaviour({ lieAboutSignature, otherKeyEveryRead })` makes the Account dishonest, for a spec that watches the browser
refuse a signature that does not match the key it was given, and `holdMs` makes it take that long to answer a request for a signature, as an Account that waits for a person does: it ends the wait when the browser tells it the call is over. `window.accountState()` tells what it was asked (`asked`) and which calls it was told to stop (`cancelled`). `site.mjs`'s `firstListHeld` makes the host answer its first request for its list of accounts only when a spec calls `window.accountReleaseList()`, as an Account whose device is slow to wake does, and `firstListFails` makes that first request end in an error instead (when it is let go, or at once without `firstListHeld`), as an Account whose device could not be reached does; `accountState().listReads` counts the requests. A site that offers it with `ethereum: true` also declares the Ethereum scheme, for which the host hands out a compressed public key and signs nothing. The host writes
`account-wrote` to its own storage and listens on the `test-account` BroadcastChannel, so a spec can tell that a network node of the
same origin shares neither: `node.html` and `node.js` are such a node, a network node whose `window.nodeProbe()` looks for the databases, caches, workers, storage and channel message the Account's host left. The panel (`panel.html`) says what it was asked, from the context the confirmation sheet gives it.

With the `bitcoin` option of `site.mjs` the Account also serves Bitcoin (ECDSA at `m/84'/{*}`, payload types `btc-psbt` and `btc-bip322`). It holds no Bitcoin key:
a spec plays the device, gives the host the public keys it answers with and the bytes it signs with through `window.accountBitcoin({ keys, answer })`, and reads each
request, with the receive indexes it was sent, from `window.accountState().bitcoin.asked`. The host waits for an answer to be given, so a spec decides whether the Account is honest.

`site.mjs` returns the files as a map and as the files of a site that offers the Account, with the options a spec varies: where the keys
are held, the transport an Account with keys held elsewhere names, the uses it declares, whether it serves Bitcoin, and other declarations beside it (`testNode()` is the node).

**What it depends on.** Nothing at runtime beyond the pages' own files.

**What it must never import.** Anything under `src/`.
