# Where each pre-installed site's files come from

One section for each folder here. The files of a folder are the tree the site published, byte for byte; nothing is edited, added or left out.

## `qr-wallet/`: QR Wallet, `qrwallet.orivonstack.eth`, version 0.1.4

| | |
|---|---|
| Site | QR Wallet (manifest id `eth.orivonstack.qrwallet`); it declares one integration, the Account `qr-wallet`, which keeps its keys on a signing device that talks only through QR codes, and asks for the camera in its panel, declared as the integration's `capabilities.media.camera`. `src/packages/preinstalled.ts` lists that id |
| Version | 0.1.4 |
| Built from | the `orivon-ports` app `apps/qr-wallet` at commit `4bdaab8`, prepared by its build command, `orivon-port build qr-wallet` (`node src/cli.ts build qr-wallet`), whose output `out/qr-wallet/static` is this folder: 60 files, the manifest and `.well-known/orivon-ddoc.json` included. The build is deterministic: a second run gives the same bytes. The manifest's `source.portsCommit` names the commit a build was made from: here `f628096f`, which holds the same app and is not in that repository's public history. A build at `4bdaab8` differs in that line and in the hashes over it, and in nothing else |
| Published as | not yet published (*provisional*: settled when the site is published under its name with exactly these files, and then this row names its CID and IPNS key) |
| Bundle hash | `sha256:ea6ee6da43f2ad5d9ba1f58f06eb22a1ef7a8f11059ed7d5dba25d765b35a0d7`, the value `src/packages/preinstalled.ts` lists and the build checks |
| Publisher | the account `0x0c8b0442753e888b6261bc94a02cefed4c56b90c` with no key: what `src/main/integrations/publisher-reader.ts` reads for the name while the name has no entry of its own, because ENSv2's rule gives a name with none to the owner of its nearest ancestor that has one, here `orivonstack.eth` (*provisional*, as that rule is). A name created under another owner, or given an IPNS contenthash, reads differently from this record, and that stops the integration with "new publisher" in a profile that recorded this one, until the person accepts the publisher in Integrations; a name created under the same account with no IPNS contenthash reads the same. A build made after the name is published sets the entry to what the reader then returns |
| Licence | the app is Orivon's own, BUSL-1.1: each version becomes AGPL-3.0-only a year after its release. Every file of `vendor/` is a library's code under its own licence, and `vendor/SOURCES.json` lists each package with its version, licence and integrity string: 45 MIT, 3 ISC, 2 Apache-2.0, 1 BSD-3-Clause, 1 MIT AND BSD-3-Clause and 1 0BSD. `vendor/zxing_reader.wasm` is ZXing-C++ as built by `zxing-wasm`, Apache-2.0. Each output has its notices beside it (`vendor/<output>.LICENSE`), so a package that carries the folder carries them |

## `nymvpn/`: NymVPN, `nymvpn.orivonstack.eth`, version 0.1.0

| | |
|---|---|
| Site | NymVPN (manifest id `eth.orivonstack.nymvpn`); it declares one integration, the tunnel `nymvpn`, which sends a tab's TCP connections through two Nym gateways, run by a WebAssembly program in the integration's hidden page. `src/packages/preinstalled.ts` lists that id, and starts it on demand: its declared background execution is off until the person turns it on in Integrations |
| Version | 0.1.0 |
| Built from | the `orivon-ports` app `apps/nymvpn` at commit `eba9db8`, by its build command, `orivon-port build nymvpn`, whose served tree this folder is |
| Published as | not yet published (*provisional*, as QR Wallet's row is) |
| Bundle hash | `sha256:f677597a2aa5d05c8fed32f4d87f40ec55ea23d97e5c7cb2219bdba9a2297682`, the value `src/packages/preinstalled.ts` lists and the build checks |
| Publisher | the account `0x0c8b0442753e888b6261bc94a02cefed4c56b90c` with no key, for the reason `qr-wallet`'s row gives: `nymvpn.orivonstack.eth` has no entry of its own, so it reads as the owner of `orivonstack.eth` (*provisional*) |
| Licence | the app as a whole is GPL-3.0-only: some files of Nym's libraries, which its program is compiled from, are under that licence. It runs as a separate program in its own page, and is no part of Orivon's own code. The notices of what is compiled and bundled into it are the served tree's `THIRD_PARTY_LICENSES.txt`, beside the licence itself (`LICENSE.txt`). `scripts/build/bundles/carried-program-notices.ts` names it, its licence and the address of its source in `out/THIRD-PARTY-NOTICES.txt`, with the licence text |

## Moving a site to a new version

1. Take the tree the site published for the new version (the CID its IPNS key names), with `.well-known/` included.
2. Replace the folder with it, whole.
3. In `src/packages/preinstalled.ts`, set the entry's `bundleHash` to the new bundle hash, and its `publisher` to what
   `src/main/integrations/publisher-reader.ts` reads for the name now.
4. Update the site's section: the version, the source, the CID and the bundle hash.

Every file of the folder has to be listed by the site's manifest (its `assets`), a licence file among them, or the build's test fails.

The build fails until the folder and the entry agree.
