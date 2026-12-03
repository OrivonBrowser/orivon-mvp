# `src/protocols/account-signer/`: the process that holds the built-in Account's seeds and signs, with no network

**What lives here.** The utility process in which the built-in Account's recovery phrases are turned into keys and every
signature and cipher call is made. It loads no site and serves no protocol; it sits in `protocols/` because it is a
process of the same kind as the others. The main process's side is [`../../main/wallet/`](../../main/wallet/)
(`signer-supervisor.ts` forks it on the first need and ends it when idle, `mnemonic-account.ts` is the Account that
talks to it).

| File | Holds |
|---|---|
| [`entry.ts`](entry.ts) | The process: takes messages on its parent port and posts replies. Its first import is `sealed.ts` |
| [`sealed.ts`](sealed.ts), [`seal.ts`](seal.ts) | The runtime seal: removes `fetch`, `WebSocket`, `EventSource`, `XMLHttpRequest`, `process.getBuiltinModule`, `process.binding`, `process._linkedBinding` and `process.dlopen`, and makes `require` refuse a network or process-spawning built-in, the `_http_*` and `_tls_*` aliases, `inspector` and `electron`. `ready` says whether it holds |
| [`protocol.ts`](protocol.ts) | What main and this process say to each other, and the guards both sides apply. `unlock` is the one message that carries a secret; no reply does. A `sign` job may name `ownIndexes` (a short list of whole indexes), which only a Bitcoin PSBT payload reads |
| [`service.ts`](service.ts) | The work apart from the process: seeds as bytes, `get-key`, `sign` through the payload handlers, `nip44`. A key is derived for one call and zeroed |

**Tied to Electron.** Disposable. [`entry.ts`](entry.ts) uses `process.parentPort`, which only a utility process has; every
other file runs under plain vitest.

**What it depends on.** The key layer ([`../../wallet/keys/`](../../wallet/keys/README.md)), the payload handlers
([`../../wallet/sign-payloads/`](../../wallet/sign-payloads/handlers.ts)), NIP-44 ([`../../wallet/nostr/nip44.ts`](../../wallet/nostr/nip44.ts)),
the NIP-01 id of [`../../wallet/nostr/`](../../wallet/nostr/README.md) and the plain types of [`../../wallet/account.ts`](../../wallet/account.ts), which means
`@noble/*`, `@scure/*` and `micro-packed`, and nothing else.

**What it must never import.** `electron`; `net`, `tls`, `http`, `https`, `http2`, `dgram`, `dns` or `child_process`, or the `_http_*` and `_tls_*` aliases of the first ones;
`viem` or any other package that ships a transport; anything in `src/main/` or `src/broker/`. A test walks the entry's
resolved graph into `node_modules` and fails on any of them ([`tests/no-network-imports.test.ts`](tests/no-network-imports.test.ts)).
There is no row for this folder in `docs/architecture/egress.md`, and `npm run check:egress` fails if one is ever needed.

**Owner stream.** `broker`, with the rest of the wallet.

## Design notes

**Sealed by construction, then by the process.** A utility process is a Node environment: it can `require('node:net')`
unless nothing asks it to. So the seal has three parts that do not depend on one another. The imports of the entry,
and of every package they reach, name no network module (the test above; the main build leaves packages external, so a
scan of `src/` alone would never see what `node_modules` pulls in). The process removes the globals and `require` doors
a later change could use. And the operating system shows no TCP, UDP or raw socket of the process: on Linux its descriptors
(`/proc/<pid>/fd`) are unix sockets, among them its channel to its parent, and one netlink socket, which talks to the kernel
only. The runtime part is a second line, not the first: `process.binding` and the like are removed so a
dependency that tries is stopped, not so a hostile one is. The build hoists the `require` of every package above the
entry's own code, so the packages load before the seal runs and only the import graph vouches for them; and an `import()`
of a built-in from an ES module does not pass through `require`, so the seal does not catch it either.

**The signer starts on first need and forgets on its own.** Nothing is forked at launch. The supervisor ends the process
after ten idle minutes, so the seeds are gone with it; the next signature reads the keystore again through the keyring
and unlocks a fresh process. Main keeps no entropy between unlocks. A restart after a crash is treated as locked: every
`starting` event clears what main believes the signer holds, and a `locked` reply is answered by one unlock and one retry.

**Entropy is posted as a hexadecimal string, once.** The keystore opens a phrase as a string, which cannot be zeroed, so
main holds a copy of the secret for a moment whatever the message looks like. What the process boundary does is keep it
from every other part of the browser and from the disk. The seed made from it is bytes, zeroed on `lock`, on replacement
and on exit.

**A digest is signed only where no built-in decoder would have read it.** `digest-ecdsa` and `digest-schnorr` sign 32 bytes
nobody decoded, for a Crypto of a code this build does not know. Under the paths a built-in list serves
(`m/44'/60'`, `m/44'/1237'`, `m/84'`, `m/86'`) they are refused, so a digest cannot stand in for a transaction or an event
the built-in decoders would have shown the person.

**A cipher call returns text and nothing else.** The conversation key is computed from the private key and the peer's
x-only key, used and zeroed inside `cipher`; the text the call was given and the text it returns are zeroed once the reply
is posted. A reply names a failure by a fixed word (`bad-public-key`), never by anything taken from a key or a text.

**A reply needs a timeout on the sending side.** A message to a utility process can be lost without an error, so the
supervisor starts a timer with every request and ends the process when it runs out.
