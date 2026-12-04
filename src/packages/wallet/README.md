# `src/packages/wallet/`: the wallet package

**What it is.** The wallet as integrations: one `account` declaration (`orivon.wallet`, served as `wallet.orivon.eth`) that keeps recovery phrases in its own storage and signs with them in its own
hidden page, and one `address-list` declaration for each way the wallet derives addresses (`integration/lists.ts`: Ethereum's MetaMask, Ledger Live and legacy paths, Bitcoin's Native SegWit and Taproot on each network, Nostr's NIP-06), each a
hidden page that answers `ADDRESS_LIST_0_1` with its path and nothing else. It is a packet (`packet.ts`): the build turns this folder into a site's files. A build pre-installs the lists as any added integrations
(`main/index.ts`); the Account is listed only through the test seam (`../../main/preinstalled/README.md`), beside the built-in Account, which is untouched. How a list's row starts (the lists of networks that hold no value
off, the rest as any added row starts, off in private windows) is `LIST_STARTS`. Core keeps the Wallet System: the Account proxy, the signing sheet and its consent, key pins, the answer checks and the triage that matches lists to
accounts. What this package holds is what an installed Account or Address list holds.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `packet.ts` | The files of the site: the two pages of the Account, a page for each list, the sources of their scripts, the manifest | No |
| `integration/` | The declarations (`declaration.ts`: ids, descriptors, the manifest; `lists.ts`: the lists, their paths and how their rows start) and the documents (`pages.ts`) | No: plain TypeScript, read by the build and by the page scripts |
| `account/` | What runs in the Account's pages: the signer, the envelope that seals a phrase, the storage of the accounts, the `ACCOUNT_0_1` answers, the first run and the panel | No: plain TypeScript for a Chromium page |
| `lists/` | What runs in a list's page: the `ADDRESS_LIST_0_1` answers (`answers.ts`) and the host that finds its list from the path it is served at (`host.ts`) | No: plain TypeScript for a Chromium page |
| `main/index.ts` | The door: `WALLET_PACKET` and `WALLET_PREINSTALLED` (the lists a build adds), the listing core's list of packets takes | No |
| `tests/` | The no-privilege test, the import-graph test over the page scripts, the packet's assembly | Plain vitest |

**How a phrase rests.** The host makes a random data key, seals only that key through `orivonIntegration.secrets` (the browser's main process sees the key, never the phrase) and seals the phrase under it with AES-GCM
in the host. Both ciphertexts live in the host's IndexedDB, which the panel shares. The seed a signature needs is derived in the host, held while it runs (the browser ends an idle host after ten minutes) and
zeroed on lock. With no OS keyring (`secrets.available()` false) nothing is sealed: the Account says `Needs setup: no OS keyring`, and a phrase the person imports is held in the host's memory for the run, handed over by
the panel on the one channel they share (`account/channel.ts`).

**Frozen.** The declaration id `account` and the packet's address: the principal they make, `integration:https://wallet.orivon.eth#account`, is what `secrets` derives its key from, so a rename loses every sealed
phrase. `tests/declaration.test.ts` pins the id. The ids of the lists too: a person's choice of list is kept under the row, so a list that changes its id is a list the person must choose again. `tests/lists.test.ts` pins them.

**What it may import.** Core's generic machinery (`../../wallet/` for the key layer and the payload handlers, `../../contracts/`, `../../main/shipped-bundle/` for the packet's types) and its own folders. **What it must never
import.** Another package; `main/` from `integration/` or `account/`; `electron`, a network module or a package that ships a transport (`tests/no-network-imports.test.ts` walks the graph of the page scripts).
**What core must never import** of it: anything but `main/index.ts`.

**Owner stream.** `broker`, with the rest of the wallet.
