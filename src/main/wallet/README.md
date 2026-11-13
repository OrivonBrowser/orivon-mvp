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
each grant came about, and `site-wallet.ts` what the site info shows and changes. `wallet-domain.ts` is what the `orivon://wallet` page may ask of the accounts: list,
create, import, show and copy a phrase, mark backed up, rename and remove; `wallet-sites-domain.ts` what it may ask of the addresses
sites are given, the connections and the signing log; `wallet-domain-runner.ts` gives them the clipboard,
the question panel and the services. The toolbar's Wallet button opens the popover of `wallet-popover.ts`: the account, its
main addresses, what they hold and the last things it signed, built by `wallet-summary.ts` from `balances.ts`'s reads.

| File | Job |
|---|---|
| `keystore.ts` | `Keystore`: open, list (never opens a seal), create, import, rename, mark backed up, remove, `phraseOf`, and the one writer every change goes through |
| `keystore-aside.ts` | the finished copies (no `.partial`) of a keystore or of the file of saved Account keys that sit beside the file (`copiesBeside`), the report words that say whether a copy was kept (`unusableReport`), and `setAside`, the one move the person may ask for of either: the file onto its copy, under a name of its own when the copy is gone or the file is no longer the one copied, nothing moved when it reads now or is gone |
| `keystore-types.ts` | the types `keystore.ts` takes and gives back, apart so that the class stays one thing |
| `keystore-file.ts` | `readKeystore`, `composeKeystore`: the text of `keystore.json` as the accounts this build reads and where everything else of the file stands; an account it cannot read, a repeat of an id and what lies past 64 accounts are kept as written, a readable account keeps the keys it does not know |
| `first-launch-account.ts` | `createFirstLaunch`: decides, once per process, between private, a test account, an existing keystore, a new account and needs-setup |
| `wallet-health.ts` | `accountHealth` (pure) and `walletHealth`, the object the registry's health reads and listens to; the words of a blocked keystore say a copy was kept only when the facts say one exists |
| `builtins.ts` | the Account's, the three Cryptos' and the address lists' registry rows |
| `signer-supervisor.ts` | `SignerSupervisor`: forks the signer on the first need, one unlock or request at a time with a timer each, locks and ends it after ten idle minutes |
| `signer-launch.ts` | the supervisor with Electron's `utilityProcess` and the service name `Orivon account signer`; the one file that forks |
| `mnemonic-account.ts` | `createMnemonicAccount`: the Account provider of `builtin:orivon-mnemonic`; reads a phrase's entropy from the keystore, posts it to the signer and keeps nothing |
| `integration-account.ts` | `createIntegrationAccount`: the Account provider that stands for an installed Account over the integration channel; reads its descriptors from the pinned declaration, holds the first key it answers for a path (in `account-key-pins.ts`, so a new provider for the Account is held to it), checks every reply's shape and every signature before it is returned, and counts a lie against the integration |
| `account-key-pins.ts` | `createAccountKeyPins`, `accountKeyPinsOf(ctx)`: the first public key each installed Account answered for an account, scheme and path, in `<userData>/wallet/account-keys.json` (written whole and atomically, with the entries it cannot read kept in place; a file it cannot trust copied beside itself and written over by nothing, set aside only by the person from the wallet page; never replaced and never evicted, with a flag when an Account answered another key (the Accounts page says so), dropped at once with an Account the person removes (`forget`) and, for an Account that is no longer listed, only when nothing about it is in doubt (`createPinSettler`), read as a copy and held in memory in a private session |
| `installed-accounts.ts` | `installedAccountsOf(ctx)`: the Accounts the person installed that are on, each wrapped in a proxy and a short list cache that never waits long for a silent one; the wallet service and the password code both read it |
| `signing-log.ts` | `SigningLog`: `<userData>/wallet/signing-log.jsonl`, append-only, the newest 10000 lines, cut back as bytes so a line it cannot read is written as found; read newest first, a page at a time (`page`, whose `seq` survives a cut-back of the file); `onChange` tells the wallet page of each line kept; memory only in a private session |
| `integration-crypto.ts` | `createIntegrationCrypto`: the Crypto provider that stands for an installed Crypto over `CRYPTO_RULES_0_1`; it answers a request and a result only (no facts, no hints), holds the scheme and path of the request to the ones the wallet sent and the payload type to the coin's list, and refuses an address the browser's own copy of the coin does not spell |
| `integration-address-list.ts` | `createIntegrationAddressList`: reads what an installed Address list says of itself over `ADDRESS_LIST_0_1` (a template with one `{i}`, or fixed) and refuses anything the standard does not allow; the list never receives a key or an address |
| `installed-cryptos.ts` | `installedCryptosOf(ctx)`: the installed Cryptos and lists as the wallet reads them (the offers the triage matches, the Crypto that answers a call, one that is off or failing handed back to the build's own), and the calls to their hosts |
| `crypto-replace.ts`, `crypto-replace-seat.ts` | `createCryptoReplace`: Make default and the offer after an install, the question "Replace your <coin> support..." answered by a second press, and where the one instance is kept |
| `crypto-address-check.ts` | `addressChecker`: the site whose address an installed Crypto would spell differently from the build's own, which refuses a Replace before it is asked |
| `wallet-subsystem.ts` | starts the keystore, the first start, the signer and the Account, wires the health; `walletKeystore()` and `walletServices()` give later packages the keystore, the Account and the log |
| `test-wallet-seam.ts` | `ORIVON_TEST_WALLET_MNEMONIC` and `__orivonDevWallet`, compiled out of an ordinary build |
| `code-providers.ts` | `createWalletProviders`: the `ETH_0_1`, `BTC_0_1` and `NOSTR_0_1` providers, one Crypto per call; maps a Crypto's refusal to `invalid` or `unavailable` |
| `sign-flow.ts` | `confirmAndSign`, `confirmAndCipher`: prepare, decode, screen, rate, ask, and on Confirm check the call is still wanted, then sign and log |
| `wallet-session.ts` | `openSession`, `mustBeWanted`, `heldKeyState`: the call's parties, its signal, and the checks made again after Confirm. It answers `internal:payments` as it answers a site, with the main address, only for a call main made through the router's internal door, and `internal:names` the same way for `ETH_0_1` alone: its `getAddresses` and the `signTransaction` of a change the name-change book holds for the site, and nothing else; the sheet is asked on the tab the call names, or over the wallet's page for a `background` call (`asking-place.ts`), and then names the site that is paid |
| `asking-place.ts` | `placeOf`, `askingFor`: which tab a call asks on, from the sender, and when it is anchored instead (an integration's own chain, or the payments' background work); the sheet names the site as the address bar spells it (`ipfs://name` for a name served from an IPFS record) while the place, the grants and every decision keep the origin |
| `site-nonces.ts` | the door a site's own Ethereum transaction takes its nonce through (`SiteNonces`: `claim`, and `sent` once the send ends), provided by the payments once they start; the wallet never imports the payments or their nonce ledger. Until then the nonce is the node's count |
| `site-transaction.ts` | `placeTransaction`: before the Crypto prepares a `signTransaction` of a site, or of a name change the names caller signs for it, takes the transaction's place after the payments of its address and puts the nonce into the transaction; the wait is logged without the address or the amount |
| `sign-plan.ts` | `signPlan`: ETH_0_1's `signTransactions`, a series of the EthFS node signed after one confirmation; each member's nonce is taken through the door a site's own transaction uses, and kept held until the EthFS node tells how its send ended |
| `series-sender.ts` | `createSeriesRun`: the one sender of a signed series of Ethereum transactions, shared by the EthFS uploads and every other record that sends one: in the order signed, each after the receipt of the one before shows status 1, the bound on the wait for a block, a stop that waits for what is out, every send told to the nonce door (`sent`, `not-sent`, `unknown`), the signed bytes dropped when it ends, and two optional hooks (`beforeSend` may answer a reason to stop, `afterReceipt` may accept a reverted step). It words nothing: a record turns the end it answers into its own states and sentences. Imports no Electron |
| `dismiss-arm.ts` | `createPairArm` (the timing of a pair of presses of anything named by a key, which a hold's Let go in the payments takes as well) and `createDismissArm`: the two presses of a Dismiss that carries a risk, decided in main over a clock: the first arms one item, the second counts after `DISMISS_GAP_MS` and within `DISMISS_ARM_MS`, an earlier one starts the pair over, and an item that changed, left the panel or timed out is disarmed; the popover's view shows which items are armed |
| `payments-feed.ts` | the door the popover, the wallet button and the Health view read the payments in progress through (and ask again, dismiss, or set a file aside through), provided by the payments once they start; the wallet never imports the payments |
| `account-specific-door.ts` | `createAccountSpecificDoor`: the one way a site's own integration (the Crypto it runs on the fly for that site alone) uses an Account. Answers `accountGetKey` and `accountOperate` only for a running on-the-fly principal, reads the site at the root of the chain, asks "Account (specific)" on the first use (or shows the notice when no Account answers) and records the grant under the load of the tab that made the call (`loadedUnder(origin, serves.sender)`), asks again about a grant it holds when that tab's page came over plain HTTP (`confirmUse`), refuses a payload type or a path an official coin uses, and has the person confirm every signature. No Electron |
| `account-specific-grant.ts` | `createAccountSpecificGrants`: what the person let a site's own integration use of an Account, by (principal, scoped origin) with the declaration hash it was given for and the time it was given (`givenAt`; a record with none counts as older than any forget, and one whose time is not a safe integer is kept unread), in `integrations/account-specific.json` (only a remembered grant is written, with the records it cannot read kept in place until the grant they name is taken back or given anew, which a switch, a Delete, Clear data and a set-aside of the records that held the integration (`forgetPrincipal`) all do; memory only in a private session), and the visit's declines. While the file is left as it is (another version, past the size read, a read error) a Delete (`forgetOrigin`) or Clear data (`forgetAll`) is written down and throws `ForgetOwed`, and a switch off or a removal is written down without throwing, so a grant is never reported gone that the file still holds |
| `account-specific-owed.ts` | `createAccountSpecificOwed`: the forgets of the grants that could not be made, written down with the time in `integrations/account-specific-owed.json` through the list the other small stores share (`../integrations/choices-owed.ts`); `load` makes them at the first start that reads the file, taking only the grants given at or before that time and sparing, for a Delete and Clear data only, an integration that stays in the browser (`keeps`, judged then), and drops them when its not-JSON bytes are started over, since there is nothing left to take out; a start that finds no file keeps them, for a readable file put back later (the time spares what was given since). The time is the system clock's: one set back after a Delete lets a payment take a grant given since, as a grant with no time is taken. The way out of a file this build cannot use is to put a readable one back |
| `account-specific-wiring.ts`, `account-door-seat.ts` | `createAccountSpecificSeat`: the door built from the wallet's Accounts, the question and notice drawn in the asking tab, and the sign flow with a request it cannot decode shown as severe; `seatAccountDoor` and `accountDoor` keep it for the integration host's channel, which the wallet starts after |
| `account-specific-hook.ts`, `held-account-specific.ts` | what the site info reads of the grants (`uses <account>` and its switch), the grants as a kind of the hold on a site that loads from a server nothing can check, and `confirmAccountUse`: the same question put when the integration of a page that came over plain HTTP uses a grant held from when the files were checked |
| `wallet-service.ts` | `createWalletService`: which Accounts, lists and Cryptos serve a code, the address handed to a site (`siteAddress`) and a fresh address no caller or group holds (`freshAddress`, which a swap's refund pays when it falls due; the index is kept last, after the caller has proved the address made at the counter's next index and while it still waits, and only if the counter has not moved; a code at its cap, an exhausted counter and a state that cannot be saved are refused for those reasons and no others) |
| `bitcoin-own-coins.ts` | `confirmedCoinsOf`: the confirmed coins of the paying address, its change address and the receive address at each index taken for the person's own receiving, at most the largest coins one payment can prove and fit (`buildableCoins`), four reads at a time, a refund address that cannot be read counted as holding nothing; `paymentsSpendableBitcoin` (the total and the coins it is made of) and `paymentsBitcoinAddresses` are what the holdings and the executor read; `paymentsFreshBitcoin` is the fresh address a swap's refund pays |
| `wallet-events.ts` | `createWalletEvents`: one change signal for the triage, the keystore and the registry |
| `triage-store.ts` | `createTriageStore`: the address groups and counters in `<userData>/wallet/triage.json` (no loopback choice is written); a file it cannot read is set aside and its indexes kept; memory only in a private session, whose separate groups count from a random point at or above 2^30 (`privateSeparateStart`) |
| `net-reads.ts` | `createNetReads`: the Crypto's chain, transaction and Bitcoin reads under `internal:wallet`, bound to the read-only codes and capped per site; its `broadcast` sends a payment the person just confirmed |
| `name-change-book.ts` | `createNameChangeBook`: the name changes the browser is making for a site, each kept for the one transaction it builds (found by the site, the contract and the calldata) so the sheet can name the name, the value it held and whether the new value was published here. Only main-process code holds an entry; the decoder checks it against the bytes before it shows any of it |
| `wallet-decode.ts` | `createWalletDecoder`: the module's decoder run per call, with the Bitcoin decoder bound to the caller's addresses and the Ethereum decoder to the name a resolver call changes |
| `btc-context.ts` | `btcContextOf`: the scripts the person owns (the receive addresses of the own indexes a payment names and the address a swap refund pays, which the Crypto proved) and the network, for the Bitcoin decoder |
| `operation-rating.ts` | `rateOperation`: the operation score shown on a sheet; "not rated" unless both the contract and the address that gains power have a score. `rateOperationFully` also returns what the providers explain of the contract a request calls, what the first provider that judged the spender calls it, and how the lookup by the contract's code figured (`code`), from the same lookups |
| `explained-sheet.ts` | `wordsFor`, `applyWords`, `riskFor`, `readCall`, `sayWords`: for a call to a contract no reader of the wallet claimed, whose words the sheet uses (the first provider's that explains the selector), whether the data fits the function it names, the calls a `calls` function makes (one level, all or nothing, each sentence the head provider's own words, the flags joined and the fewest explainers counted), the title and the cautions, the risk label that follows from the providers' facts (the rule is `../../wallet/policy/call-risk.ts`), and the one log line each sheet leaves (`[sheet-words]`, fixed words naming the provider, the number of calls a `calls` function makes and the row of the rule that set the risk, then `by code` when a level or the words came from an entry under the contract's code, or `no code id: <why>` when a provider had no entry for the address and the code was not read; no address, selector or value) |
| `confirm-facts.ts` | `factsFromLine`: a decoder's line as the sheet's headline, rows and chips; `withRows` adds the rows the wallet itself wrote about a request, marked as the shell's so the sheet draws them among its facts under any label; `withNotes` adds words that came with a request as rows of its own box; `withSpenderNamed` writes what a provider calls the spender after its address |
| `connections.ts` | `createConnections` (`connections-shape.ts` reads and names an item, `connections-words.ts` has its words, `connections-copies.ts` names the copies kept beside the file by the name rule the copier counts, the copy a set-aside relies on is `../integrations/stored-file.ts`'s `copyBeside`, the copier of every small store): `<userData>/wallet/connections.json`, one `{principal, code, connectedAt, how, switchedOff}` per grant, `switchedOff` naming the groups the person took back; `forget(origin, keeping)` (the record and the address choices of the site and its integrations, except the principals in `keeping`, the integrations that stay in the browser), `forgetPrincipals(principals)` (the same for integrations that were removed, and no other principal) and `forgetAllSites()`; memory only in a private session, and no page whose grants are not written is written. A record it cannot read (a mark of a form it does not know, a repeat of a caller and code, one past the most it holds, or an item that is no record) stays in the file as written through every save and never acts, and a switch-off for the caller it names is written beside it; `marksUnknown(principal)` is then true for the sites it may name (and for a site whose record has a key it does not know), and for every site when it names none that can be told or when the file has a member it does not know. A file that is not one it reads at all, or that it cannot read or copy aside, is left as it is and nothing is written over it: `marksUnknown` is then true for every site. `unread()`, `setAside()` and `copies()` show what is kept and the copies beside the file and, on the person's say, copy the file (as `connections.set-aside-<time>.json`, with `-<n>` before the ending when that name stood; a file up to 128 MiB, past what a start reads) and take it out. A connect for a site whose marks are not known is asked (never answered by the rule) and an answer holds for this time only (`../consent/code-grant-prompt.ts` reads it itself), a report note says how many items are kept, that the file is left as it is, that a change could not be written, or that a switch-off could not be remembered because the file holds the most it can (the wallet page says so too, and a connection ended all the same), and a group the person switched on since the file was read is not switched off again by a mark a kept item held before it, and `forget`, `forgetPrincipals` and `forgetAllSites` take every record under what they forget, a kept one that names it included, and return only once the file holds it (a write that fails throws). When the file was not read they write the forget down (`connections-owed.ts`: `<userData>/wallet/connections-owed.json`), forget the address choices and what the run holds, and throw `ConnectionsOwed`; the first start that reads the file makes it before the wallet answers anything; one that cannot be written down forgets nothing and throws `ConnectionsNotRead`, so a Delete or Clear data reports the step as unfinished (a Clear data whose only unfinished part was written down is told to the page as written down, not as failed). Each entry carries the time it was written down, and a payment takes only the records made at or before it, so a connection or a switch-off made after the Delete is never taken back by a forget made again; written down again, the same forget leaves one entry, with the newest time, and an entry has room for sixteen integrations of forty-character ids. An entry with no time is none this build wrote: it stays on the list, takes nothing and is told to a report. When the list could not be read at a start, a record made before a forget it holds is live, and a switch-off or switch-on of it (one already off included, which is what a site disconnecting itself says) and a `connected` refused for room carry the time of the change, so a later payment leaves it. The time is the system clock's: a record connected while the clock was ahead of the Delete's has a later `connectedAt` than the stamp and survives the first payment |
| `address-views.ts` | `viewFor`: the address a caller has for a code, whose Account holds it, and the address each list would give, computed from the triage and the Account's public key |
| `site-choice.ts` | `applyChoices`: moves a caller to its own address group or the main one, and to a list, in one edit of the triage; refuses a code that is not a wallet code and a list that is not on |
| `wallet-connect.ts` | `createWalletConnect`: `offer` for a question (the lines, the label, the lists, whether it is `silent`) and `settle` once answered; the decision is `../../wallet/policy/connect-policy.ts`'s |
| `site-wallet.ts` | `createWalletSite`: the address rows of the site info, the change of an address, and the mark a switch leaves |
| `connect-hook.ts` | `walletConnect`, `walletSite`: the two above, found when used, because the consent question is wired before the wallet exists |
| `bitcoin-link.ts` | `createBitcoinLinks`: the handler of the payment sheet row for `bitcoin:`; turns the link into a payment request and hands it to the payer it is given, which shows the payment sheet on the tab that held the link |
| `bitcoin-link-plan.ts` | `planOf`: what a `bitcoin:` link asks as a payment request (an on-chain way to be paid and, when its invoice checks out, a Lightning one), from the link alone, and every sentence the person is told when it cannot be paid |
| `install-wallet-codes.ts` | `installWalletCodes`: builds the service and the flow, adds or removes each provider as an Account appears or goes, and gives the handler of `bitcoin:` links. The flow's rating reads a contract's code identifier through the built-in light client (`../browsing/contract-copy-read.ts`, as `internal:wallet`); without the verifier that read answers none |
| `compat-slot.ts` | `createCompatHost`, `installCompat`, `whyUnavailable`: puts the compatibility shims together and publishes them on the context (`ctx.compat`, `../registry-compat.ts`); another wallet global adds its entry here |
| `compat-ethereum.ts` | `createEthereumCompat`: carries out an `eip1193.ts` plan as the page's own code calls (the ordinary question, `getAddresses`, the signatures, `sendRawTransaction`, the reads under `ETH_NET_0_1_READONLY`), holding no account or grant of its own; a connect in a window with no Account shows the notice. `createEthereumEvents`: the wait for a page's events, reading its accounts as its own calls |
| `compat-events.ts` | `createCompatEvents`: what each tab's page is owed (`accountsChanged`, `chainChanged`, `connect`, `disconnect`), at most one of each name, measured against what the shim last told the page and dropped when the tab leaves its document; fed by the wallet's connections and the broker's code grants |
| `compat-nostr.ts` | `createNostrCompat`: carries out a `nip07.ts` plan as the page's own `NOSTR_0_1` calls (the ordinary question for `public-key`, `sign` and `encrypt`, `getPublicKey`, `signEvent`, `nip44Encrypt`, `nip44Decrypt`), one question at a time per tab and site, holding no key, account or grant of its own; a request that would ask in a window with no Account shows the notice, ends it as a question ends and remembers a close, never a cut by the clock, as a Not now; the signed event is held against the key the origin was given before it reaches the page |
| `compat-bitcoin.ts` | `createBitcoinCompat`: carries out a `sats-connect.ts` plan as the page's own code calls (the ordinary question for the payment and ordinals addresses, `getAddresses`, a BIP-322 signature, a PSBT screened to the named inputs, a transfer built from the confirmed coins, `broadcastTransaction`), holding no account or grant of its own; a connect in a window with no Account shows the notice, ends it as a question ends and remembers a close, never a cut by the clock, as a Not now |
| `bitcoin-site-addresses.ts` | `createSiteBitcoin`: the payment address of a site and the Taproot address at the same index beside it, with the public keys and where the wallet's keys are, for the principal the transport derived |
| `connect-notes.ts` | `createConnectNotes`: what a shim adds to the question it asks for a page (the other purposes of a code), counted, so two tabs asking at once keep it until the last ends it; the question reads it, and it changes no grant |
| `needs-setup-notice.ts` | `createNeedsSetupNotice`: puts the wallet's notice on the tab of the page whose request to sign, send or encrypt met an Account that needs setup, before any sheet; a chain with no tab, or a tab that left the site, is told nothing, a tab that closed it is not told again on that site for thirty seconds, and the site's call fails in the router's one wording once the notice is closed or the call is no longer wanted |
| `wallet-notice.ts` | `createWalletNotice`, `noticeSpec`: the one notice for a window with no Account to answer (private window, no OS keyring, no account) and for an Account that needs setup when a site asks it to sign, resolved when the person closes it or when its signal ends (the page left, or the question's time ran out), with a repeat request from the tab joining it |
| `shell-places.ts` | `shellPlaces`: finds a tab and checks its page against the asking origin, and tells the person a notice on a tab, through Electron |
| `wallet-domain.ts` | `walletDomain`: the `orivon://wallet` page's requests, each checked; asks the person before a phrase is shown and re-reads it before a copy (pure over its services) |
| `wallet-domain-runner.ts` | `walletDomainFor`, `watchWallet`: the clipboard, the question on the page's tab and the services for that domain, and the change signal the page redraws on |
| `wallet-sites-domain.ts` | `siteRequests`: the `orivon://wallet` page's requests about the addresses sites are given (lists and tables of addresses, the default list, address groups, connected sites, the signing log), each checked; a list is taken only when the Account can derive it, a site is switched off by ending its grant and leaving the mark |
| `address-table.ts` | `cryptoPanels`, `addressRows`: the Cryptos an Account answers with their lists, and the addresses of one list by index, derived for display five at a time and never given to a site |
| `connection-rows.ts` | `connectionRows`: each site that holds a wallet code, with the address it has for each, the lists it may choose and whether it has an address of its own; the icon only as a re-encoded `data:` URL |
| `log-rows.ts` | `readLog`: a page of the signing log in the words a person reads, and the callers for the filter |
| `account-connections.ts` | `choicesServedBy`, `sitesServedBy`, `forgetServed`: the sites an Account serves (by their choices and by who holds the grant), and ending their grant and dropping their choice when it is removed |
| `wallet-service-seat.ts` | `seatWalletService`: keeps the service `installWalletCodes` built for a page that reads it later |
| `balances.ts` | `createWalletBalances`: the one reader of what the person's own addresses hold (the main range and the indexes taken for own receiving); walks the person's node order itself, labels each answer from the node that gave it, keeps a 30 second memory per line and one read in flight per account and network; with `tokens` set it also reads each pinned token of the network in one batched call to Multicall3, for a payment's holdings |
| `balances-source.ts` | `balancesOverStandards`: wires the reader to the router, the built-in light client's proven read, the connection levels and the call tracker |
| `wallet-readers.ts` | `publishWalletReaders`, `walletReaders()`: the service and the reader the popover reads once the wallet has started |
| `wallet-addresses.ts` | `createDeriver`, `codesServedBy`: the address an Account's key has at an index of a code, spelled by the code's Crypto |
| `wallet-summary.ts` | `createWalletSummary`: the popover's view for one window: privacy first, then the accounts that serve a wallet code, their main addresses, balances, recent signing log lines and the backup line |
| `wallet-popover-view.ts` | the view's types and the words and numbers it is made of (pure) |
| `wallet-popover.ts` | `createWalletPopover`: the 380 px popover under the Wallet button, built when it opens and gone when it closes |
| `wallet-popover-source.ts` | `walletPopoverSource`: what one window's popover is built from, read when it is asked for and not before |
| `wallet-popover-ipc.ts` | `registerWalletPopoverIpc`: the popover's command channel; names rows, never values, and checks the sender by frame identity and address; a Dismiss that carries a risk is honoured only after an `armDismiss` of the same item (`dismiss-arm.ts`). Setting a payments file aside takes two presses that main counts: the first arms the row (it shows `armed`), a press within half a second of it is ignored, and the arming ends after ten seconds (the popover is drawn again then, as it is for the arm of a Dismiss), on any command of the page other than that press and the height it reports after each draw, or when the popover closes; a private window sets nothing aside |

**Tied to Electron.** `wallet-subsystem.ts`, `signer-launch.ts`, `shell-places.ts`, `wallet-domain-runner.ts` and `wallet-popover.ts` only (`safeStorage`, the subsystem
context, `utilityProcess`, `webContents`, `app` and `clipboard`). The rest takes a `SafeStorageLike` or an injected signer and runs under plain vitest against a temp
folder and a fake keyring.

**What it depends on.** [`../keyring/seed-store.ts`](../keyring/seed-store.ts) (`SafeStorageLike`, `hasRealKeyring`),
[`../../broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts), [`../../wallet/keys/mnemonic.ts`](../../wallet/keys/mnemonic.ts)
(the phrase's one canonical form and a new phrase), [`../../integrations/registry-edit.ts`](../../integrations/registry-edit.ts) (the row's type),
[`../passwords/dev-password-storage.ts`](../passwords/dev-password-storage.ts) (the test build's stand-in keyring), [`../../standards/decoders/hidden-characters.ts`](../../standards/decoders/hidden-characters.ts) (how a name or a headline a person reads is drawn: a character that draws as blank is spelled `\u{...}`, never dropped) and the subsystem context. The wallet page's domain also depends on [`../passwords/secret-clipboard.ts`](../passwords/secret-clipboard.ts) (the copy that clears itself), [`../passwords/vault-account.ts`](../passwords/vault-account.ts) and [`../integrations/builtins/passwords.ts`](../integrations/builtins/passwords.ts) (the Saved passwords card), [`../pages/internal-ipc.ts`](../pages/internal-ipc.ts) (the domain's shape) and [`../shell/question/`](../shell/question/) (the questions). The wallet codes also depend on [`../standards/`](../standards/) (the router and the decoder runner),
[`../shell/confirm-sheet/`](../shell/confirm-sheet/) (the sheet a call asks on), [`../shell/question/`](../shell/question/) (the notice `shell-places.ts` draws), [`../browsing/operation-score.ts`](../browsing/operation-score.ts) (the score of what a request does), and, for the `bitcoin:` handler, the types of [`../scheme-routing/builtin-handlers.ts`](../scheme-routing/builtin-handlers.ts) and [`../sessions/external-links.ts`](../sessions/external-links.ts) and the link grammar in [`../../protocols/links/`](../../protocols/links/). Make default (`crypto-replace.ts`) reads the types of [`../integrations/integrations-domain.ts`](../integrations/integrations-domain.ts) and [`../integrations/integrations-service.ts`](../integrations/integrations-service.ts).

**What it must never import.** [`../../renderer/`](../../renderer/), the broker's grants or policy beyond a principal's name and the origin checks
(`isLoopbackHost` in `triage-store.ts`, `callerKeyFromSenderFrame` in `shell-places.ts`), or anything that opens a
connection. A wallet read of the network goes through the router, never a socket of its own. `keystore.ts` and `first-launch-account.ts` stay `electron`-free. A phrase leaves `keystore.ts` only through
`phraseOf`, and only a package that signs or shows it to the person may call that.

**Owner stream.** `broker`, with the rest of the wallet.

## Design notes

**A first start is the absence of a keystore, nothing else.** `first-launch-account.ts` makes an account only when the
wallet folder holds neither `keystore.json` nor a copy of one that was set aside. A keystore with no accounts is the
person's doing and is not a first start. A keystore that is there and that this build cannot use (not JSON, not an object, of another version, with no list of accounts, or
past what a start reads) stays where it is, and a copy of it is kept beside it as `keystore.json.unreadable-<time>-<digits>`, one copy of the same bytes however many starts find it.
Nothing is created, imported or written until the person decides: the accounts page says the file was left as it is and names the copy, hides Create account and Import, and offers
Set the saved accounts aside and start again, a question with a double press. That moves the file onto its copy (one file keeps the bytes; a file edited since, or one whose copy has gone or was never made, is kept under a name of its own), says where it is
kept, and leaves the next start no more a first start than before, since a copy stands in the folder. A file moved out by hand, or mended, clears the block and is read as it now is, and the accounts imported into memory meanwhile stay.
The report and the Account's health say a copy was kept only when the facts say one exists (a file past what a copy is made up to, or copies used up, have none). A file that cannot be read at all (a permission, a folder where the file belongs) is left as it is with no
copy and no way to set it aside from the page; the page and the Account's health say to restart. A start taking either for a first start would put a new account where the person's own are, and one that moved the file
itself would leave a newer version of Orivon a fresh keystore with its own accounts only in the copy. An account kept in memory (`memoryOnly`) writes nothing and is the one thing taken meanwhile. A seal the keyring will not
open (a locked keyring, a changed backend) leaves the file where it is and marks that account locked; listing never opens a
seal. Taking a locked keyring for a first start would silently put a new account where the person's own is.

**An account this build cannot read stays in the file, and is never used.** One account that does not hold (a newer build wrote it, a hand edit left it,
it repeats an id, it lies past the 64 the keystore reads) does not set the whole file aside: the others stay listed and usable, and every save writes it back as
the file has it, in its place, with the keys of a readable account and of the file that this build does not know. A kept account is not listed, its seal is not
opened (`phraseOf` and `phraseToSign` answer `unknown-account`) and its sealed bytes are copied and never sealed again. The 64 counts the accounts the keystore
holds and the readable ones it keeps past the limit, since a start reads the first 64 of the file: an account written while those fill the 64 would be kept and not
listed at the next start, its phrase out of reach, so a new account is refused (`too-many-kept`, with words that say kept accounts fill the limit and that removing accounts
makes room). An account in a form this build cannot read, a repeat of an id and a value that is no account do not count, since the size of the file bounds them; a change that would take
the file past what a start reads (1 MiB) is refused (`too-large`) and never written, since the next start would set the whole file aside, and its words say that removing an account makes
room and that a record this version cannot use can only be removed with the version that wrote it. An account that lives in memory is written nowhere and never counts against the 64. A new
account is refused (`not-saved`) when its id is one a kept account says it has. Of an id the file repeats, the first readable record is the account, here and in a private window that
follows the file; removing the account removes every record of its id this build can read, so no second key takes the id over at the next start. A record of that id this build cannot read
stays, since what it holds under that id cannot be told and it may seal a phrase the person never backed up; the question that asks to remove the account says so, and that the record can be
removed with the version of Orivon that wrote it. A re-seal after a rotated key is made only for an account this build opened, and the members of the file it does not know are written beside the
new seal, so a member that describes the old one is out of date. The log says how many were kept and of which kind (unusable, past the limit, repeating an id, no account), and nothing of them;
a report's problems list says the same in fixed words. When no account can be used and some are in a form this build cannot use, the Account's health needs setup, and the accounts page says how
many; a repeat, an account past the limit and a value that is no account are not called saved accounts that cannot be used. `account-key-pins.ts`, `account-specific-grant.ts` and the signing log
keep what they cannot read the same way (`../integrations/README.md`): the Account whose pins cannot be read is held to no key and answered by none, its row says so after "Needs setup" with the
way out, the signer answers `needs-setup` and the sheet says the Account needs setup, and the log names the Account; and a seed file that cannot be read stays where it is (`../keyring/README.md`).
A pins file of another form has the keystore's way out: the wallet page names its copy and offers Set the saved Account keys aside and start again, a main-owned question with a double press that says every
Account is then held to the first key it answers and that the file is kept, refused in a private window, whose copy of the file is never set aside. A site that asks to sign, send or encrypt with an Account that needs setup
is told on its tab by the wallet's notice (`needs-setup-notice.ts`) while the site itself gets the router's one wording.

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
or imports. A lent file that cannot be read is left where it is and lists nothing. The lent file is looked at on every list and every phrase
(size, time and identity) and read again when it changed, so an account the person removes in a normal window stops being listed and
signed with in an open private window at once; the private runtime holds only the accounts the file held when it opened, so an account
made later in the profile is not lent to it. The seed of a removed account stays in the signer process until its idle lock, with no
way to ask for it.

**A phrase reaches a page only after the person pressed twice, from main, and never comes back from it.** The page asks to
show an account's phrase; `wallet-domain.ts` asks the question itself, on the tab the page is in, with a double-press
button, and answers the words only after the press. A page cannot say that the person agreed, and a copy takes the account
alone: main re-reads the words and puts them on the clipboard, cleared after thirty seconds. A new account's words are made
in main and held under an id until the person says they wrote them down; only then are they saved, as backed up. An import
takes the words once, and the account is marked backed up because the person holds them.

**Removing an Account ends what it served, and keeps what was handed out.** The sites that chose the Account (or that no
other Account answers the code before) lose their grant of the wallet code and their per-site choice, so a site never
asks an Account that is gone. The groups and the counters stay, so importing the same phrase again does not hand an
address out twice. The last Account removed leaves a keystore with no accounts, which is not a first start.

**A switch-off ends the grant and leaves the mark; only Delete and Clear data forget.** The Connections view's switch ends the site's
grant of each wallet code it holds (an open handle then fails its next check) and marks every group of every wallet code, held or not,
in `connections.ts`: Connected is a switch for the whole site, so a site the person's Web3 Score rates Level 4 is asked at its next
request, for any group or code, instead of connecting again by itself. The site keeps the address
choice it had: a switch is not a Delete. A site is named by its origin, and main checks that the broker's ledger lists it as a holder
of the code; an integration, an extension and an internal caller are refused, so a page cannot name one.

**A mark this build cannot read is not a mark that is not set.** A switch-off that cannot be read must never be taken for one that was not made, or the site would
connect again without a question and the next save would drop it for good. `connections.json` is read record by record (`../integrations/kept-list.ts`; a leading byte-order mark
is dropped, as in every file `../integrations/stored-file.ts` reads): a record it cannot read stays in the file as written, in its place, through every save, with the keys
of a record it can read that it does not know and the members of the file it does not know; it is never a connection of the person's and it grants nothing. A switch-off made
now for the caller such an item names is written as a record beside the item, so a build that can read the item finds two records of the caller and code: one is read (the last of a
caller and code the file repeats) and the other is a repeat, kept and not taken for an answer, and both keep the site's marks unknown. The mark is not lost, since a set-aside adds the
marks of a repeat to the record that is read. `marksUnknown(principal)` is true when the file as a whole was not read, when a kept item names the site (or the same integration of it),
when the record of the site (or that integration) carries a key this build does not know, which may hold a switch-off, and for every site when a kept item names none that
can be told (the origin is read in any spelling the registry would give it) or when the file itself has a member this build does not know, which a later build may have used to
pause a site. While it is true nothing for that site is silent and nothing is remembered: the wallet's
offer is not silent, and the question has no Allow on this site, whether the offer arrived, was late or failed; with no wallet published the same holds for every site
(`connect-hook.ts`). A kept item that this build could read all the same (a repeat of a caller and code, one past the most it holds) is kept the same way, for its marks may
differ from the record's. A Delete or Clear data removes a kept item that names what it forgets, and an item that names nothing that can be told stays.

**What is kept and not used is shown, and leaves only on the person's say.** The Connections view lists what the file holds that this build does not use (`Connections.unread`, in
main's words: the site each item may stand for and why it is not used, the first twenty and a count): the items kept as written, each record with a key it does not know, and
the members of the file it does not know as one item. It says which sites are not connected on their own because of them, every site when an item names none that can be told or
the file has a member it does not know; a connection already remembered stays, since a remembered grant is not asked. `connections.setAside` asks a question with a double press and,
on the second, makes `connections.set-aside-<time>.json` beside the file, puts it on disk and reads it back against the file (a copy that is not the file is taken away again and
nothing is written), and only then writes the file without the kept items, the unknown keys and the unknown members, after adding the switch-offs a kept item held that this build
can read to the record of its caller and code; the view says where the copy is, and lists the copies beside the file (`copies()`, the set-aside ones and the ones made when a file
was found not to be read, the last ten of each kind) for as long as they stand. A file that is not one it reads at all (not JSON, another version, no list, too large, unreadable) is left as it is, every
site's marks are unknown and a switch-off lasts until Orivon restarts: the report and the Connections view say so, and the same button copies the file and starts a new one from
what was switched off since the start. A file that cannot be copied is not set aside: the reason is said and nothing changes. A Delete of a site and Clear data
meet a file that is not read by writing the forget down beside it (`ConnectionsOwed`) and forgetting the address choices, a store of their own, at once; the connections
are forgotten from the file at the first start that reads it, with the address choices left alone, because one the person made after the Delete is theirs. Each entry carries the time it was written
down, and a forget takes only the records made at or before it (a connection always takes a new time, and a switch-off lives in the record of its connection), so one that is made again, because a payment's
write did not land or the entry could not be taken off the list, takes nothing made since; a payment that is made but not taken off, and an entry that could not be dropped, are noted in the report. An
entry names the principals of one origin's integrations once. The list is dropped, with a log
line and a report note, by the set-aside of the whole file, since a connection made after it would be taken out with the old ones, and by a Clear data of every site that reads the file; a start that finds no file keeps it for a file put back, and the time spares what was made since. The Delete says in a sentence of its own what was forgotten and what is left for that start; a forget that could not be written down is `ConnectionsNotRead`, and the
Delete says that deleting again cannot help until the file is set aside. A file written is never larger
than a start reads (`maxFileBytes`): past it the oldest records that carry no switch-off and no unknown key go first, and when switch-offs and kept items alone would fill it nothing
is written, the change holds for the run, and the report and the Connections view say so.

**A list is taken only if the Account that answers can derive it.** A site's list and the default list are checked against the lists
that are on for the code, of kind `derivation`, and that the Account serving the site can fit (`listsFor`), whatever the page
sends; a fixed list is for viewing and is refused, so a third-party list cannot choose the address a site pays to.

**Looking at addresses gives none away.** `addresses.more` derives for display only: it never takes the next unused index or makes a
group, and it is capped at five rows a press and fifty a list, because each address is a get-key request to the signer. The
connections view reads the address a site has and shows none for a site with no index yet. Every request of these views is refused
in a private runtime, where the page shows only a notice.

**A connection's icon is an open tab's, re-encoded, or a letter.** The icon is the `data:` URL of a tab that shows the site
(`favicon-fetch.ts` already fetched and re-encoded it), checked again to be an image of a bounded size. The page never fetches one:
a request from the internal session would tell each connected site's host that the person opened the wallet's connections.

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
caller is refused, except the payments' runner: a call it makes for a payment's later leg carries `background` (the router sets it
only when no tab caused the call), and that sheet is anchored, with the asker line "A payment in progress (the site)".

**A site's transaction goes after the payments of its address.** The Crypto reads the node's count at the latest block, which does not count a payment that is signed or
sent and not in a block, so a site's transaction left to it would sign at that payment's nonce and replace it. `code-providers.ts` therefore takes the nonce first
(`site-transaction.ts`, through `site-nonces.ts`) and hands it to the Crypto and the Account as the transaction's own `nonce`; the ledger stays in the payments. The address is
waited for (a page that names its nonce waits only for a payment, see below) at most `WAIT_FOR_ADDRESS_MS` (20 seconds) and never more than half of what is left of the call, which has a minute: a site whose address is still held then is answered `limit`
("too many requests" to a page that speaks EIP-1193) with no sheet drawn and nothing signed, well before the router's `timeout` could land. The wait is logged when it begins and when it ends, with
its length and what held the address (a site's transaction not yet told over, or a payment or a turn ahead of it), and never the address, an amount or a site. The nonce is the node's count or
the ledger's floor, whichever is higher, and `pending` is not read: the read profile has no such tag, and the ledger holds what the node would still be showing. When the
floor is above the count, an earlier transaction of the address is not in a block yet and the sheet adds the row "Order: Goes after an earlier transaction from this
address that is not in a block yet"; a nonce the page names that is below the floor or held by an earlier transaction, and not below the count, adds "Order: Replaces an earlier transaction from this address that is not in a block
yet". Both are drawn among the sheet's facts beside Network and Fee and never in the box of what the request said (`SignJob.rows`, `withRows`), and they come first among the rows the wallet adds, so the strip drops the decoder's rows before them. The address
stays held while the sheet is open and from the signature until the send is told taken, and from then the transaction is tracked, with its nonce spoken for, until a block has the nonce, while the payments go on behind it. The floor rises only for bytes the network took (`compat-ethereum.ts` tells how each send ended): a send that was refused or never made
(a refusal a provider chose to raise, no provider, the page gone before the send) lets the address go and takes nothing; a send that ended with no answer, a send that ended `denied` or `revoked` (a Disconnect while it ran), an answer the router could not read, a provider
that crashed, and a signature whose send is never told (a native app that sends the bytes itself) take nothing and keep the address held while the node knows the transaction and no block has it, and let it go when a block has the nonce or the node does not know the transaction a grace after
(`UNCONFIRMED_HOLD_MS` in the payments). Nothing is taken for a call that ends before its signature, or for a page that left while the key signed. A nonce the page names does not wait for the holds of the site's own earlier transactions, so a speed-up, a cancel or the next transaction of an app goes at once; it waits for a payment of the address like any other transaction, while the payment is going on or holds a nonce, because a page that fills its nonce from the node's count names exactly the nonce a payment is about to take or holds. It says "Replaces" when it names a nonce an earlier transaction holds, is held when it is the next free nonce or follows nonces that are all held, takes the floor when its send is told only if the nonces below it are taken, or it is the free one and no lower nonce was given back since it was placed (otherwise it stays tracked until a block has it, and a payment fills the gap), and never lowers the floor. A transaction with no nonce named is signed at the next nonce the ledger gives (`free`), so it never lands on a payment that was let go of its address and is still followed, nor on a transaction of a site that was sent and no block has yet. The hold of a site's transaction ends when a block has its nonce or the node knows none of the transactions signed at it a grace after the last (`UNCONFIRMED_HOLD_MS`, counted from the signature); the probe trusts the node, so a node that lies about not knowing a transaction, or a native app that sends through a private relay the node never sees, lets the hold go after that grace and a payment may then sign at the nonce. The answer `limit` for a wait that ran out is a code the contract already has for a resource limit (an in-flight cap), and the standards ETH_0_1 and ETH_NET_0_1 list no codes per function: no standard changes for it. A payment's own signature names its nonce and holds the ledger's turn itself, so it never comes through here.

**A series of the EthFS node takes its nonces through the same door.** `signPlan` takes a place for each member before the Crypto prepares it (`placeTransaction`, asked to send later): the first member's nonce is the next one the ledger gives, after the payments of the address (it waits for them as a site's transaction does, and ends `limit` with no sheet when a payment is still in the way: the `limit` is marked (`addressHeld`) and the router passes the mark on, so the EthFS record words it as an earlier transaction in the way and keeps its other words for the router's own limits), and every later member's nonce is the one after the member before, held in a row behind it. A series replaces nothing, so a later member whose nonce an earlier transaction of the address already uses ends `limit` too. Each member is told signed as the key signs it; a refusal, a Reject, a sheet that closes or a call that ends while the key is used lets every member go, and nothing stays taken. A member signed to be sent later keeps its nonce held until the EthFS node tells how its send ended (`SiteNonces.sent`, and `not-sent` for each it never sends), for as long as the series takes to mine (up to the ledger's 72-hour bound for a hold, `PENDING_STEP_HOLD_MS`), so a payment waits for the series instead of being signed at one of its nonces, and the wallet's single `signTransaction` waits for it as for any site transaction. The floor rises member by member as each send is told taken, so a series that stops partway leaves it at the first member that was not sent.

**Nothing is signed for a call nobody waits for.** After Confirm `sign-flow.ts` checks the call's signal and the tab again, and
that the Account still holds the key the sheet showed, before the key is used; a deadline, a cancel or a page that left signs
nothing and writes nothing to the signing log.

**Without an Account the codes answer null.** The three providers are added to the router while an Account is ready and removed
when none is, so a page that was allowed `ETH_0_1` is answered `null` exactly as for a code nothing provides. The Cryptos and the
address lists are registered in a private window; the built-in Account is registered there only while its Allow in private windows
switch is on, and a private window with the switch off has no Account to answer for the codes.

**The popover decides privacy before it asks the wallet.** `wallet-summary.ts` answers a private window with one sentence before it
calls the wallet service: that the wallet is not available, with a hint on turning on Allow in private windows, while no Account
has that switch on; once one has, that its account works on sites in the window and its addresses and balances are in a normal
window. An Account kept for private windows is neither listed nor read and no balance is asked. A wallet that has not started answers 'setting up',
and the popover reads the wallet only when it is shown, never when it is made ahead.

**One reader, one burst.** `balances.ts` reads the balances of the person's own addresses only: the first 20 indexes of each chain
and every index the triage state lists as taken for the person's own receiving (`ownIndexes`: a Boltz swap's refund address is one,
whatever its index), less every index a separate group holds, so no node sees a site's separate address beside the person's others.
The list is what the wallet itself handed out, not a scan past the highest index taken: a scan would reach the separate addresses
too. A code takes at most 100 such indexes (`MAX_OWN_INDEXES`, one more address on every read each), and past it the wallet refuses
to give another rather than give an address the balance would not read. A payment spends from the address it was given, its change
address and the receive address at each of those own indexes no separate group holds (`WalletService.ownIndexes`): only the payments principal, only on the
built-in mnemonic Account, and only for an index an input of the transaction names, so a site, an integration and another Account never spend them. A payment that
spends a refund's coin together with a coin of the paying address puts both in one transaction, and anyone who reads the chain, the payee and Boltz among them, can
then tell that the two addresses belong to one wallet. The refund already links its address to the payment that funded the lockup; this links it to the paying address as well. In this build the person does not choose
which coins a payment spends. A caller that takes a chain's
amount from another reader names the chains it wants (`chains`), and the others are neither derived nor asked; a read of some chains is a flight of its
own that waits for the others of the account and network, so the addresses are never asked twice. It takes the
principal it reads as from its caller, walks the person's order of nodes with the router's provider option and labels the
answer with the node that gave it. 'verified' comes only from the built-in light client's own reply for the value shown
(`createEthProvenRead` in `../standards/builtin-providers/eth-net.ts`); every other node shows its name and level. Reads start
when the popover asks for its view, are held to one flight per account and network, and are remembered for 30 seconds, which
nothing the popover sends resets. A balance on a test network is never priced.

**A `bitcoin:` link is paid from the same sheet a page's call asks on.** `bitcoin-link-plan.ts` reads the link into a payment request: the
on-chain address with the amount, and a Lightning way to be paid only when the link's invoice decodes, has not expired, is on mainnet,
carries an amount and states the amount the link states (an offer in a link is never a way to be paid). The payer that `bitcoin-link.ts`
is given shows the routes in the payment sheet, so the rules, the ranking and the signatures are the ones a page's `orivon.pay` gets,
and the wallet imports nothing of the payments. The asker is the page that holds the link. The link's label and message reach the sheet
only as the words of the request; a link with nothing the person can pay, a private window and a link on a test network get a notice.

**An opened phrase is a string.** A JavaScript string cannot be zeroed. The signer's process boundary, not this folder, is what
keeps the phrase from the rest of the browser; this folder keeps it from the disk.
