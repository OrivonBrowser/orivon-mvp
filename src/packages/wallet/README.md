# `src/packages/wallet/`: the wallet package

**What it is.** The Account of the wallet as an integration: one `account` declaration (`orivon.wallet`, served as `wallet.orivon.eth`) that keeps recovery phrases in its own storage and signs with them in its own
hidden page. It is a packet (`packet.ts`): the build turns this folder into a site's files, and a build that lists it pre-installs it as any added Account. In this build the packet is listed only through the test
seam (`../../main/preinstalled/README.md`), beside the built-in Account, which is untouched. Core keeps the Wallet System: the Account proxy, the signing sheet and its consent, key pins and the answer checks. What
this package holds is what an installed Account holds.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `packet.ts` | The files of the site: the three pages, the sources of their scripts, the manifest | No |
| `integration/` | The declarations (`declaration.ts`: ids, descriptors, the manifest; the Account and the links row) and the three documents (`pages.ts`) | No: plain TypeScript, read by the build and by the page scripts |
| `account/` | What runs in the Account's pages: the signer, the envelope that seals a phrase, the storage of the accounts, the `ACCOUNT_0_1` answers, the first run and the panel | No: plain TypeScript for a Chromium page |
| `links/` | The links row: the `bitcoin:` reader (`bip321.ts`, `bech32.ts`), what a link asks as a payment request and every sentence the person is told (`plan.ts`), the answer in the module's shape (`row.ts`) and its hidden page's script (`host.ts`, answering `LINK_PAYMENT_0_1`) | No: plain TypeScript for a Chromium page |
| `main/index.ts` | The door: `WALLET_PACKET`, the listing core's list of packets takes | No |
| `tests/` | The no-privilege test, the import-graph test over the page scripts, the packet's assembly | Plain vitest |

**How a phrase rests.** The host makes a random data key, seals only that key through `orivonIntegration.secrets` (the browser's main process sees the key, never the phrase) and seals the phrase under it with AES-GCM
in the host. Both ciphertexts live in the host's IndexedDB, which the panel shares. The seed a signature needs is derived in the host, held while it runs (the browser ends an idle host after ten minutes) and
zeroed on lock. With no OS keyring (`secrets.available()` false) nothing is sealed: the Account says `Needs setup: no OS keyring`, and a phrase the person imports is held in the host's memory for the run, handed over by
the panel on the one channel they share (`account/channel.ts`).

**Frozen.** The declaration id `account` and the packet's address: the principal they make, `integration:https://wallet.orivon.eth#account`, is what `secrets` derives its key from, so a rename loses every sealed
phrase. `tests/declaration.test.ts` pins the id.

**What it may import.** Core's generic machinery (`../../wallet/` for the key layer and the payload handlers, `../../contracts/`, `../../main/shipped-bundle/` for the packet's types) and its own folders. **What it must never
import.** Another package; `main/` from `integration/` or `account/`; `electron`, a network module or a package that ships a transport (`tests/no-network-imports.test.ts` walks the graph of both page scripts).
**What core must never import** of it: anything but `main/index.ts`.

**Owner stream.** `broker`, with the rest of the wallet.
