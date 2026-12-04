# `src/packages/wallet/`: the wallet package

**What it is.** The Account and the Ethereum Crypto of the wallet as integrations: an `account` and a `crypto` declaration (`orivon.wallet`, served as `wallet.orivon.eth`) that keeps recovery phrases in its own storage and signs with them in its own
hidden page. It is a packet (`packet.ts`): the build turns this folder into a site's files, and a build that lists it pre-installs it as any added Account. This build lists it (`../preinstalled.ts`), and it is the only Account that keeps recovery phrases and the Ethereum Crypto of the build: the person removes it as any installed integration, and its phrases are deleted with it. Core keeps the Wallet System: the Account proxy, the signing sheet and its consent, key pins and the answer checks. What
this package holds is what an installed Account holds.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `packet.ts` | The files of the site: the two pages, the sources of their scripts, the manifest | No |
| `integration/` | The declaration (`declaration.ts`: ids, descriptors, the manifest) and the two documents (`pages.ts`) | No: plain TypeScript, read by the build and by the page scripts |
| `account/` | What runs in the Account's pages: the signer and the payload handlers it signs through (`handlers.ts`), the envelope that seals a phrase, the storage of the accounts, the `ACCOUNT_0_1` answers, the first run and the panel | No: plain TypeScript for a Chromium page |
| `eth/` | The Crypto of `ETH_0_1` (`CRYPTO_RULES_0_2`): `crypto.ts` prepares a request and builds the answer, `facts.ts` reads a payload with the browser's readers into the sheet's facts, `net.ts` shares its reads of the chain, `provider.ts` is the four functions, `host.ts` the page script. It reads the chain through the handle on `ETH_NET_0_1_READONLY` and holds no network of its own | No: plain TypeScript for a Chromium page |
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
