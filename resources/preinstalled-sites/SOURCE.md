# Where each pre-installed site's files come from

One section for each folder here. The files of a folder are the tree the site published, byte for byte; nothing is edited, added or left out.

## `qr-wallet/`: QR Wallet, `qrwallet.orivonstack.eth`, version 0.1.2

| | |
|---|---|
| Site | QR Wallet (manifest id `eth.orivonstack.qrwallet`); it declares one integration, the Account `qr-wallet`, which keeps its keys on a signing device that talks only through QR codes, and asks for the camera in its panel, declared as the integration's `capabilities.media.camera`. `src/main/preinstalled/sites.ts` lists that id |
| Version | 0.1.2 |
| Built from | the `orivon-ports` app `apps/qr-wallet` at commit `6fcdab55`, prepared by its build command, `orivon-port build qr-wallet` (`node src/cli.ts build qr-wallet`), whose output `out/qr-wallet/static` is this folder: 59 files, the manifest and `.well-known/orivon-ddoc.json` included. The build is deterministic: a second run gives the same bytes. The page `qr-wallet-try`, the same repository's test page for it, is not carried |
| Published as | not yet published (*provisional*: settled when the site is published under its name with exactly these files, and then this row names its CID and IPNS key) |
| Bundle hash | `sha256:ac7947617e053a38312f29298f9daced881872b9c0225d4babb935207681c2e3`, the value `src/main/preinstalled/sites.ts` lists and the build checks |
| Publisher | the account `0x0c8b0442753e888b6261bc94a02cefed4c56b90c` with no key: what `src/main/integrations/publisher-reader.ts` reads for the name while the name has no entry of its own, because ENSv2's rule gives a name with none to the owner of its nearest ancestor that has one, here `orivonstack.eth` (*provisional*, as that rule is). A name created under another owner, or given an IPNS contenthash, reads differently from this record, and that stops the integration with "new publisher" in a profile that recorded this one, until the person accepts the publisher in Integrations; a name created under the same account with no IPNS contenthash reads the same. A build made after the name is published sets the entry to what the reader then returns |
| Licence | the app is Orivon's own, BUSL-1.1: each version becomes AGPL-3.0-only a year after its release. Every file of `vendor/` is a library's code under its own licence, and `vendor/SOURCES.json` lists each package with its version, licence and integrity string: 45 MIT, 3 ISC, 2 Apache-2.0, 1 BSD-3-Clause, 1 MIT AND BSD-3-Clause and 1 0BSD. `vendor/zxing_reader.wasm` is ZXing-C++ as built by `zxing-wasm`, Apache-2.0. Each output has its notices beside it (`vendor/<output>.LICENSE`), so a package that carries the folder carries them |

## Moving a site to a new version

1. Take the tree the site published for the new version (the CID its IPNS key names), with `.well-known/` included.
2. Replace the folder with it, whole.
3. In `src/main/preinstalled/sites.ts`, set the entry's `bundleHash` to the new bundle hash, and its `publisher` to what
   `src/main/integrations/publisher-reader.ts` reads for the name now.
4. Update the site's section: the version, the source, the CID and the bundle hash.

The build fails until the folder and the entry agree.
