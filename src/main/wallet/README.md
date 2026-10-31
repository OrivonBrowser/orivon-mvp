# `src/main/wallet/`: the built-in Account's keystore, its first start, what it says of itself, and the wallet codes it answers

**What lives here.** The built-in wallet as the main process starts it. `keystore.ts` keeps the recovery phrases of this
profile in `<userData>/wallet/keystore.json`, each sealed with the OS keyring through `safeStorage`'s asynchronous calls.
`first-launch-account.ts` makes the first account, `Main account` of twelve words, the first time a profile starts, once
and without a question. `wallet-health.ts` turns what the keystore and the first start found into the Account's health, which
the Health view and the Available networks popup show (`Needs setup: no OS keyring`). `builtins.ts` is the registry's rows for the wallet (the Account `builtin:orivon-mnemonic`, `Main account (this computer)`, the three Cryptos and the address lists), appended to
[`../integrations/builtins/index.ts`](../integrations/builtins/index.ts). `wallet-subsystem.ts` starts all of it after the
app is ready, below the broker, and `test-wallet-seam.ts` is the test build's way to give a run an account without a keyring.
`install-wallet-codes.ts` makes the browser answer `ETH_0_1`, `BTC_0_1` and `NOSTR_0_1` from that Account: the three
providers of `code-providers.ts` sit on the router while an Account is ready, ask the person on the tab that asked
(`sign-flow.ts`), and sign only on Confirm. A site is connected to them by the code grant `orivon.use` makes, nothing else:
`wallet-connect.ts` is what the consent question asks the wallet before it draws (the address the site would be given, the
switch for an address of its own, the lists, and whether the rule answers without a question), `connections.ts` the record of how
each grant came about, and `site-wallet.ts` what the site info shows and changes.

| File | Job |
|---|---|
| `keystore.ts` | `Keystore`: open, list (never opens a seal), create, import, `phraseOf`, and the one writer every change goes through |
| `first-launch-account.ts` | `createFirstLaunch`: decides, once per process, between private, a test account, an existing keystore, a new account and needs-setup |
| `wallet-health.ts` | `accountHealth` (pure) and `walletHealth`, the object the registry's health reads and listens to |
| `builtins.ts` | the Account's, the three Cryptos' and the address lists' registry rows |
| `signer-supervisor.ts` | `SignerSupervisor`: forks the signer on the first need, one unlock or request at a time with a timer each, locks and ends it after ten idle minutes |
| `signer-launch.ts` | the supervisor with Electron's `utilityProcess` and the service name `Orivon account signer`; the one file that forks |
| `mnemonic-account.ts` | `createMnemonicAccount`: the Account provider of `builtin:orivon-mnemonic`; reads a phrase's entropy from the keystore, posts it to the signer and keeps nothing |
| `signing-log.ts` | `SigningLog`: `<userData>/wallet/signing-log.jsonl`, append-only, the newest 10000 lines; memory only in a private session |
| `wallet-subsystem.ts` | starts the keystore, the first start, the signer and the Account, wires the health; `walletKeystore()` and `walletServices()` give later packages the keystore, the Account and the log |
| `test-wallet-seam.ts` | `ORIVON_TEST_WALLET_MNEMONIC` and `__orivonDevWallet`, compiled out of an ordinary build |
| `code-providers.ts` | `createWalletProviders`: the `ETH_0_1`, `BTC_0_1` and `NOSTR_0_1` providers, one Crypto per call; maps a Crypto's refusal to `invalid` or `unavailable` |
| `sign-flow.ts` | `confirmAndSign`, `confirmAndCipher`: prepare, decode, screen, rate, ask, and on Confirm check the call is still wanted, then sign and log |
| `wallet-session.ts` | `openSession`, `mustBeWanted`, `holdsSameKey`: the call's parties, its signal, and the checks made again after Confirm |
| `asking-place.ts` | `placeOf`, `askingFor`: which tab a call asks on, from the sender, and when it is anchored instead |
| `wallet-service.ts` | `createWalletService`: which Accounts, lists and Cryptos serve a code, and the address handed to a site (`siteAddress`) |
| `wallet-events.ts` | `createWalletEvents`: one change signal for the triage, the keystore and the registry |
| `triage-store.ts` | `createTriageStore`: the address groups and counters in `<userData>/wallet/triage.json` (no loopback choice is written); memory only in a private session |
| `net-reads.ts` | `createNetReads`: the Crypto's chain and transaction reads under `internal:wallet`, bound to the read-only codes and capped per site |
| `wallet-decode.ts` | `createWalletDecoder`: the module's decoder run per call, with the Bitcoin decoder bound to the caller's addresses |
| `btc-context.ts` | `btcContextOf`: the scripts the person owns and the network, for the Bitcoin decoder |
| `operation-rating.ts` | `rateOperation`: the operation score shown on a sheet |
| `confirm-facts.ts` | `factsFromLine`: a decoder's line as the sheet's headline, rows and chips |
| `connections.ts` | `createConnections`: `<userData>/wallet/connections.json`, one `{principal, code, connectedAt, how, switchedOff}` per grant, `switchedOff` naming the groups the person took back; `forget(origin)` (the record and the address choices of the site and its integrations) and `forgetAllSites()`; memory only in a private session, and no page whose grants are not written is written |
| `address-views.ts` | `viewFor`: the address a caller has for a code, whose Account holds it, and the address each list would give, computed from the triage and the Account's public key |
| `site-choice.ts` | `applyChoices`: moves a caller to its own address group or the main one, and to a list, in one edit of the triage; refuses a code that is not a wallet code and a list that is not on |
| `wallet-connect.ts` | `createWalletConnect`: `offer` for a question (the lines, the label, the lists, whether it is `silent`) and `settle` once answered; the decision is `../../wallet/policy/connect-policy.ts`'s |
| `site-wallet.ts` | `createWalletSite`: the address rows of the site info, the change of an address, and the mark a switch leaves |
| `connect-hook.ts` | `walletConnect`, `walletSite`: the two above, found when used, because the consent question is wired before the wallet exists |
| `install-wallet-codes.ts` | `installWalletCodes`: builds the service and the flow, and adds or removes each provider as an Account appears or goes |
| `compat-slot.ts` | `createCompatHost`, `installCompat`, `whyUnavailable`: puts the compatibility shims together and publishes them on the context (`ctx.compat`, `../registry-compat.ts`); another wallet global adds its entry here |
| `compat-ethereum.ts` | `createEthereumCompat`: carries out an `eip1193.ts` plan as the page's own code calls (the ordinary question, `getAddresses`, the signatures, `sendRawTransaction`), holding no account or grant of its own; a connect in a window with no Account shows the notice |
| `wallet-notice.ts` | `createWalletNotice`, `noticeSpec`: the one notice for a window with no Account to answer (private window, no OS keyring, no account), resolved only when the person closes it, with a repeat request from the tab joining it |
| `shell-places.ts` | `shellPlaces`: finds a tab and checks its page against the asking origin, through Electron |

**Tied to Electron.** `wallet-subsystem.ts`, `signer-launch.ts` and `shell-places.ts` only (`safeStorage`, the subsystem
context, `utilityProcess`, `webContents`). The rest takes a `SafeStorageLike` or an injected signer and runs under plain vitest against a temp
folder and a fake keyring.

**What it depends on.** [`../keyring/seed-store.ts`](../keyring/seed-store.ts) (`SafeStorageLike`, `hasRealKeyring`),
[`../../broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts), [`../../wallet/keys/mnemonic.ts`](../../wallet/keys/mnemonic.ts)
(the phrase's one canonical form and a new phrase), [`../../integrations/registry-edit.ts`](../../integrations/registry-edit.ts) (the row's type),
[`../passwords/dev-password-storage.ts`](../passwords/dev-password-storage.ts) (the test build's stand-in keyring) and the subsystem context. The wallet codes also depend on [`../standards/`](../standards/) (the router and the decoder runner),
[`../shell/confirm-sheet/`](../shell/confirm-sheet/) (the sheet a call asks on) and [`../browsing/operation-score.ts`](../browsing/operation-score.ts) (the score of what a request does).

**What it must never import.** [`../../renderer/`](../../renderer/), the broker's grants or policy beyond a principal's name and the origin checks
(`isLoopbackHost` in `triage-store.ts`, `callerKeyFromSenderFrame` in `shell-places.ts`), or anything that opens a
connection. A wallet read of the network goes through the router, never a socket of its own. `keystore.ts` and `first-launch-account.ts` stay `electron`-free. A phrase leaves `keystore.ts` only through
`phraseOf`, and only a package that signs or shows it to the person may call that.

**Owner stream.** `broker`, with the rest of the wallet.

## Design notes

**A first start is the absence of a keystore, nothing else.** `first-launch-account.ts` makes an account only when the
wallet folder holds neither `keystore.json` nor a copy of one that was set aside. A keystore with no accounts is the
person's doing and is not a first start. A keystore that cannot be parsed or has the wrong shape is renamed to
`keystore.json.unreadable-<time>-<digits>`, a name of its own each time, and never written over. A seal the keyring will not
open (a locked keyring, a changed backend) leaves the file where it is and marks that account locked; listing never opens a
seal. Taking a locked keyring for a first start would silently put a new account where the person's own is.

**One writer, over the latest state.** Every change to the file (create, import, re-seal after a rotated key, and the rename
and backed-up flag later) is a job in one queue, and each job writes the accounts held when it starts, copying every other
account's sealed bytes verbatim and asking the keyring again whether it is real. A write is never fire-and-forget, as the
identity seed's re-seal is: each is a read-modify-write of the whole file, so two unqueued writes would drop an account.

**The keyring is asked after the app is ready.** Before it, Electron names no storage backend, which this code reads as no
keyring. The first start therefore runs in the subsystem's `afterReady`, is not awaited (an unlock prompt must not hold the
start), and ends in a health change.

**A private runtime creates and imports nothing, and says so from the process, not from the keyring.** `createFirstLaunch` decides
`private` from `ctx.privateSession` before it reads the test phrase or looks at the folder; the keystore refuses create,
import and reveal alike, and copies no key material into the private directory. With the switch on, the private runtime signs
from the opening profile's keystore, lent read-only (below); the keystore's own refusal of create, import and reveal
stands. A private process inherits the environment of the window that opened it, so a real or fake keyring
and a test phrase reach it, and neither may matter. The Account's row is listed in a private window only when the person turned
on Allow in private windows for it in a normal window (a new Account row answers no); creating or importing there stays refused.

**A private runtime signs only from a keystore it is lent.** With the Account's switch off, a private session forks no
signer and lists no account. With it on, the process that opened the session names the profile's `keystore.json` on the
command line (`--orivon-private-keystore=`, accepted only by a private process, an absolute path), and the keystore opens
it as `borrowed`: it reads the file and opens phrases through the keyring, and never writes, re-seals, sets aside, creates
or imports. A lent file that cannot be read is left where it is and lists nothing.

**The Account keeps no secret between calls.** `mnemonic-account.ts` asks the keystore for a phrase, turns it to entropy,
posts that to the signer once per unlock and drops it; it remembers only which accounts the signer holds, forgets that on
every restart of the signer, and answers a `locked` reply with one unlock and one retry. It checks the scheme, the path,
the payload type, the size and the context itself before asking, and logs a refusal as a fixed word only.

**An import with no keyring lives in memory.** The phrase is kept as a string until the process ends and is never written.
`persisted: false` tells the caller, so a page can say the account will be gone after a restart.

**A signature is asked on the tab that asked.** The router hands only the browser's own providers the caller's frame. From
it `asking-place.ts` finds the tab that holds the page, and the sheet opens there only while that page is still on the origin
that asked, checked again after Confirm. A call nested under a site asks on that site's tab; a tab that is gone ends the call
cancelled and the sheet is never moved. Only a chain with no site at its root, an integration's own, is anchored. An internal
caller is refused.

**Nothing is signed for a call nobody waits for.** After Confirm `sign-flow.ts` checks the call's signal and the tab again, and
that the Account still holds the key the sheet showed, before the key is used; a deadline, a cancel or a page that left signs
nothing and writes nothing to the signing log.

**Without an Account the codes answer null.** The three providers are added to the router while an Account is ready and removed
when none is, so a page that was allowed `ETH_0_1` is answered `null` exactly as for a code nothing provides. The Cryptos and the
address lists are registered in a private window; the built-in Account is registered there only while its Allow in private windows
switch is on, and a private window with the switch off has no Account to answer for the codes.

**An opened phrase is a string.** A JavaScript string cannot be zeroed. The signer's process boundary, not this folder, is what
keeps the phrase from the rest of the browser; this folder keeps it from the disk.
