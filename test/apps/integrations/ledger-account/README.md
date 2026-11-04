# `test/apps/integrations/ledger-account/`: an Account whose keys stay on a Ledger

**What lives here.** `orivon.json` is the manifest of a site that offers one Account, `Ledger`, and `site/` is the bundle it is served
from (the manifest at `/.well-known/orivon.json`, the files of `site/` at the root). The Account is hosted as a page (`host.html`), draws
`panel.html` in the confirmation sheet (and, from Set up in the Accounts list, with no request), holds its keys on a device and asks for one USB interface, Ledger's (`hid: [{ vendorId: 0x2c97 }]`).
It declares no `uses` and the files make no network call: the keys never leave the device and nothing leaves the page. It serves Ethereum
only (`secp256k1-ecdsa`, `m/44'/60'/{0-*}'/0/0` and `m/44'/60'/0'/0/{0-*}`, payloads up to 4096 bytes): a personal message, an EIP-1559 or
legacy transaction, and EIP-712 typed data. Bitcoin on a Ledger is not served.

| File | What it is |
|---|---|
| `site/index.html` | The site's entry page: says where the Account's accounts are added (orivon://integrations, Accounts, Set up on the Ledger row). It has no script |
| `site/host.html`, `site/host.js` | The hidden host. It answers `ACCOUNT_0_1`: lists the added accounts, answers the key of a path from storage (reading the device once for a path it has not seen), and signs. Before it signs it reads the key of the path from the device again, and a device with another key is refused: the wallet would count a signature that does not match its key against the Account |
| `site/ledger-hid.js` | Ledger's framing (channel `0x0101`, tag `0x05`, a sequence number, 64-byte packets, the length leading the first) and the WebHID transport: one command at a time, no time limit, the device closed when a wait is abandoned |
| `site/ledger-eth.js` | The Ethereum app's commands: address `E0 02`, configuration `E0 06`, transaction `E0 04` and personal message `E0 08` in pieces of 150 bytes, hashed typed data `E0 0C`; Keccak-256, EIP-55, the EIP-712 hashes, the status words and the words for them |
| `site/panel.html`, `site/panel.js`, `site/panel-setup.js` | The panel. In a signature it is a Nano X, `1 Connect and unlock your Nano X`, `2 Open the Ethereum app`, `3 Review and approve on the device`, and the words for what went wrong; it shares the host's session, so the host's state reaches it on a `BroadcastChannel` and it asks for a fresh one every two seconds. Opened from Set up, where `orivonPanel.context()` answers null, it is the page that adds accounts: `Connect Ledger` asks for the device, reads the first five addresses of `m/44'/60'/0'/0/{0-4}`, and the one the person picks is kept, with its public key, in the storage the host reads (the panel runs in the host's session) |

**Words for the device.** `6985` is `You rejected this on your Ledger.`; `6a80` is `Turn on Blind signing in the Ethereum app settings, then try again.`;
`6e00`, `6d00`, `6e01` and `6511` are `Open the Ethereum app on your Ledger.`; `5515`, `6b0c`, `6faa` and `6982` are the device being locked; a
device that is not there offers `Connect Ledger` in the panel. The host answers the wallet with the closest reason it knows (`rejected`,
`needs-setup`, `locked`, `unsupported`, `failed`).

**What it does not do.** Typed data is signed as the two hashes the device is given (blind signing), because showing the fields takes a
network fetch of the contract's description. A transaction with data needs Blind signing on, as it does in any Ledger client. One device is
assumed per profile: an account added from one device is not signed with another. `window.ledgerState()` in the host tells the state the
panel is shown, for a spec.

**Tests.** The wire code, the Account behind the real proxy and the manifest are proved without a browser by
[`test/integrations/ledger-account-protocol.test.ts`](../../../integrations/ledger-account-protocol.test.ts) and
[`ledger-account-signing.test.ts`](../../../integrations/ledger-account-signing.test.ts), against a Nano X in software
([`ledger-device-support.ts`](../../../integrations/ledger-device-support.ts)).

**What it depends on.** Nothing at runtime beyond its own files; the pages are ES modules that import each other.

**What it must never import.** Anything under `src/`.
