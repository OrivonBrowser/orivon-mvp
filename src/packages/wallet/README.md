# `src/packages/wallet/`: the wallet package

**What it is.** The wallet as integrations: an `account` declaration, a `crypto` declaration for Ethereum, a `crypto` declaration for Bitcoin, another for Nostr and a `link-scheme` declaration that reads `bitcoin:` links as payments (`orivon.wallet`, served as `wallet.orivon.eth`), and one `address-list` declaration for each way the wallet derives addresses (`integration/lists.ts`: Ethereum's MetaMask, Ledger Live and legacy paths, Bitcoin's Native SegWit and Taproot on each network, Nostr's NIP-06). The Account keeps recovery phrases in its own storage and signs with them in its own
hidden page; each list is a hidden page that answers `ADDRESS_LIST_0_1` with its path and nothing else. It is a packet (`packet.ts`): the build turns this folder into a site's files, and a build that lists it pre-installs it as any added integrations. This build lists it (`../preinstalled.ts`), and it is the only Account that keeps recovery phrases, the only Ethereum, Bitcoin and Nostr Cryptos and the only source of the Address lists of the build: the person removes any of them as any installed integration, and the phrases are deleted with the Account. How a list's row starts (the lists of networks that hold no value
off, the rest as any added row starts, off in private windows) is `LIST_STARTS`; the links row starts as the one `bitcoin:` links open in, the build's choice, taken only while nobody has chosen for the scheme (`main/index.ts`). Core keeps the Wallet System: the Account proxy, the signing sheet and its consent, key pins, the answer checks and the triage that matches lists to
accounts. What this package holds is what an installed Account, Crypto or Address list holds.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `packet.ts` | The files of the site: the pages of the Account, the Ethereum, Bitcoin and Nostr Cryptos and the links row, a page for each list, the sources of their scripts, the manifest | No |
| `integration/` | The declarations (`declaration.ts`: ids, descriptors, the manifest, the three Cryptos and the links row; `lists.ts`: the lists, their paths and how their rows start; `marks.ts`: the mark each row wears) and the documents (`pages.ts`) | No: plain TypeScript, read by the build and by the page scripts |
| `icons/` | The marks the rows wear beside their names: each coin's, Ledger's for its path and Orivon's, as files the packet carries (its `README.md` says where each came from) | No: image files |
| `account/` | What runs in the Account's pages: the signer and the payload handlers it signs through (`handlers.ts`), the envelope that seals a phrase, the storage of the accounts, the `ACCOUNT_0_1` answers, the first run and the panel | No: plain TypeScript for a Chromium page |
| `eth/` | The Crypto of `ETH_0_1` (`CRYPTO_RULES_0_2`): `crypto.ts` prepares a request and builds the answer, `facts.ts` reads a payload with the browser's readers into the sheet's facts, `net.ts` shares its reads of the chain, `provider.ts` is the four functions, `host.ts` the page script. It reads the chain through the handle on `ETH_NET_0_1_READONLY` and holds no network of its own | No: plain TypeScript for a Chromium page |
| `btc/` | The Crypto of `BTC_0_1` (`CRYPTO_RULES_0_2`): `crypto.ts` prepares a request (a PSBT with the proofs of its inputs read from the network, or the BIP-322 frame of a message) and builds the answer, `facts.ts` reads a payload with the browser's readers into the sheet's facts, `net.ts` reads a funding transaction, `provider.ts` is the four functions, `host.ts` the page script. It reads the network through the handle on `BTC_NET_0_1_READONLY`, which it may do without, and holds no network of its own | No: plain TypeScript for a Chromium page |
| `nostr/` | The Crypto of `NOSTR_0_1` (`CRYPTO_RULES_0_2`): `crypto.ts` prepares the request of `signEvent` and verifies the signed event, `facts.ts` reads an event with the browser's decoder into the sheet's facts, `provider.ts` is the four functions, `host.ts` the page script. It holds no network and no key, and answers `unsupported-operation` to the cipher calls, which the Account does | No: plain TypeScript for a Chromium page |
| `links/` | The links row: the `bitcoin:` reader (`bip321.ts`, `bech32.ts`), what a link asks as a payment request and every sentence the person is told (`plan.ts`), the answer in the module's shape (`row.ts`) and its hidden page's script (`host.ts`, answering `LINK_PAYMENT_0_1`) | No: plain TypeScript for a Chromium page |
| `lists/` | What runs in a list's page: the `ADDRESS_LIST_0_1` answers (`answers.ts`) and the host that finds its list from the path it is served at (`host.ts`) | No: plain TypeScript for a Chromium page |
| `main/index.ts` | The door: `WALLET_PACKET`, the listing core's list of packets takes | No |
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
