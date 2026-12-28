# `src/main/wallet/`: the Wallet System: the wallet codes the browser answers, the signing sheet's consent, key pins, and the wallet page and popover

**What lives here.** The wallet as the main process starts it. Core keeps no key and no recovery phrase: an Account
integration holds them, and the active Crypto says what a call is. This directory holds the codes the browser answers, the
signing sheet's consent, key pins, the sites' connections, and the `orivon://wallet` page and popover ([`DESIGN.md`](DESIGN.md)).

| File | Job |
|---|---|
| `aside-file.ts` | the finished copies of the file of saved Account keys that was set aside |
| `builtins.ts` | the browser's own Cryptos' registry rows, and the wallet's provider id of each Crypto code |
| `integration-account.ts` | `createIntegrationAccount` |
| `account-key-pins.ts` | `createAccountKeyPins`, `accountKeyPinsOf(ctx)` |
| `installed-accounts.ts` | `installedAccountsOf(ctx)` |
| `signing-log.ts` | `SigningLog`: the append-only log of signatures, `<userData>/wallet/signing-log.jsonl` |
| `integration-crypto.ts`, `site-coin-request.ts` | the call into a Crypto, its bounds and a reading's facts |
| `integration-address-list.ts` | `createIntegrationAddressList` |
| `installed-cryptos.ts` | `installedCryptosOf(ctx)` |
| `crypto-money.ts` | `createCryptoMoney`: what payments ask the active Crypto, each answer checked |
| `broadcast-signed.ts`, `signed-bytes.ts` | `broadcastSignedOf`: the browser's own send of a payment the person confirmed, and its bytes |
| `crypto-replace.ts`, `crypto-replace-seat.ts` | `createCryptoReplace`: Make default, and the offer after an install |
| `crypto-address-check.ts` | `addressChecker`: the site whose address a Crypto spells differently |
| `carried-addresses.ts` | the same through the browser's own move of a Crypto's files, by held keys where an Account gives none |
| `wallet-subsystem.ts` | starts the wallet's own stores; `walletServices()` gives later packages the log and the other stores |
| `sign-flow.ts`, `answer-finish.ts` | `confirmed`, `frame`, `confirmAndSignAsGiven` |
| `crypto-provider.ts` | the one provider of every crypto code |
| `crypto-client.ts`, `crypto-reading.ts`, `crypto-told.ts` | the active Crypto as core asks it, every answer held to the standard |
| `wallet-session.ts` | `openSession`, `mustBeWanted`, `heldKeyState` |
| `asking-place.ts` | `placeOf`, `askingFor`: which tab a call asks on, from the sender |
| `site-nonces.ts` | the door a site's own Ethereum transaction takes its nonce through (`SiteNonces`) |
| `places.ts` | `takePlace`: a transaction's place in line after its address's payments |
| `series-sender.ts` | `createSeriesRun`: the one sender of a signed series of Ethereum transactions |
| `series-checks.ts` | `checksHold`, `readUntil` |
| `series-store.ts` | `createSeriesStore`: the records of the series a site asked for and the person confirmed, in memory only |
| `sign-many.ts` | `signMany`: what a Crypto's `prepare` answered as several transactions (`many`), up to the signatures |
| `series-call.ts` | `manyCall`: several transactions confirmed once, the `series` group (`sendSeries`, `seriesStatus`, `seriesCancel`) and a storage plan |
| `series-grant.ts` | `watchSeriesGrant`, `seriesGrantPorts` |
| `series-item.ts` | `seriesItemOf`, `seriesViewOf` |
| `dismiss-arm.ts` | `createPairArm`: the timing of a pair of presses of anything named by a key |
| `payments-feed.ts` | the door through which payments in progress are read |
| `account-specific-door.ts` | `createAccountSpecificDoor` |
| `account-specific-grant.ts` | `createAccountSpecificGrants` |
| `account-specific-owed.ts` | `createAccountSpecificOwed` |
| `account-specific-wiring.ts`, `account-door-seat.ts` | `createAccountSpecificSeat` |
| `account-specific-hook.ts`, `held-account-specific.ts` | what the site info reads of the Account grants |
| `wallet-service.ts` | `createWalletService`: which Accounts, lists and Cryptos serve a code |
| `paying-source.ts` | `payingSource`: where a payment of a coin is signed from |
| `fresh-address.ts` | `paymentsFreshAddress`: the fresh address a swap's refund pays, spelled by the active Crypto |
| `wallet-events.ts` | `createWalletEvents`: one change signal for the triage and the registry |
| `triage-store.ts` | `createTriageStore`: the address groups and counters in `<userData>/wallet/triage.json` (no loopback choice is written) |
| `net-reads.ts` | `createNetReads`: the Crypto's chain, transaction and Bitcoin reads under `internal:wallet`, bound to the read-only codes and capped per site |
| `published-seat.ts` | The seat of the list of what this browser published for a site |

| `send-book.ts`, `send-book-seat.ts` | `createSendBook`, `OWN_SEND_ORIGIN` |
| `send-assets.ts` | `sendAssets`: the assets the send form offers |
| `send-recipient.ts` | `readRecipient`: the typed recipient of an asset |
| `send-lookups.ts` | `createSendLookups`: the send form's lookups and the answers main keeps |
| `send-stats.ts` | `createSendStats`: the counts `browser.walletSends` reads |
| `send-from.ts` | `fromLineOf`: the Account's label and the address a coin is paid from, worked out as the wallet gives it to the payments and never stored |
| `wallet-send-domain.ts` | `sendRequests`: the send form's requests on the wallet page |
| `own-send-origin.ts` | `OWN_SEND_ORIGIN`, `ownSendPayer`, `ownSendTokenOf`, `isOwnSendRoot`, `ownSendRootOf` |
| `send-begin.ts`, `send-facts.ts` | `createSendBegin`: `send.begin` pays what main holds under a lookup's id |
| `send-door.ts`, `shows-wallet-page.ts` | `provideOwnSends`, `ownSends()` |
| `operation-rating.ts` | `rateSubjects`: the operation score shown on a sheet |
| `unread-payment.ts` | `unreadPaymentWords`, `cryptoThatDidNotRead`: the words for a payment the Crypto did not read, and its name out of them |
| `confirm-facts.ts` | `factsFromLine`: a decoder's line as the sheet's headline, rows and chips |
| `connections.ts` | `createConnections`: each site's connections, their shape and words |
| `address-views.ts` | `viewFor`: the address a caller has for a code, whose Account holds it |
| `site-choice.ts` | `applyChoices`: moves a caller to its own address group or the main one |
| `wallet-connect.ts` | `createWalletConnect`: what the consent question asks of the wallet |
| `site-wallet.ts` | `createWalletSite`: the wallet's part of the site info |
| `connect-hook.ts` | `walletConnect`, `walletSite` |
| `install-wallet-codes.ts` | `installWalletCodes`: builds the service, the sign flow and the book of sends, adds or removes each provider as an Account appears or goes |
| `wallet-chain.ts` | `createWalletChain`: the chain a page is told (DESIGN.md: how it is read) |
| `compat-page.ts` | `pageKeyOf`: what a page door joins a page's open connect or notice by |
| `needs-setup-notice.ts` | `createNeedsSetupNotice`: the wallet's notice on the tab that needs setup |
| `wallet-notice.ts` | `createWalletNotice`, `noticeSpec` |
| `shell-places.ts` | `shellPlaces`: finds a tab and checks its page against the asking origin |
| `wallet-domain.ts` | `walletDomain`: the `orivon://wallet` page's requests, each checked |
| `wallet-domain-runner.ts` | `walletDomainFor`, `watchWallet` |
| `wallet-sites-domain.ts` | `siteRequests`: the wallet page's requests about the addresses sites are given |
| `address-table.ts` | `cryptoPanels`, `addressRows` |
| `connection-rows.ts` | `connectionRows`: each site that holds a wallet code |
| `log-rows.ts` | `readLog`: a page of the signing log in the words a person reads |
| `account-connections.ts` | `choicesServedBy`, `sitesServedBy`, `forgetServed` |
| `wallet-service-seat.ts` | `seatWalletService`: keeps the service `installWalletCodes` built for a page that reads it later |
| `holdings.ts` | `createWalletHoldings`: what the person's own addresses hold |
| `holdings-source.ts` | `holdingsOverStandards`: wires the holdings reader to the active Cryptos and nodes |
| `wallet-readers.ts` | `publishWalletReaders`, `walletReaders()` |
| `wallet-addresses.ts` | `createDeriver`, `codesServedBy`: an Account's addresses |
| `wallet-summary.ts` | `createWalletSummary`: the popover's view for one window |
| `wallet-popover-view.ts` | the view's types and the words and numbers it is made of (pure) |
| `wallet-popover.ts` | `createWalletPopover`: the popover under the Wallet button |
| `wallet-popover-source.ts` | `walletPopoverSource`: what one window's popover is built from, read when it is asked for and not before |
| `wallet-popover-ipc.ts` | `registerWalletPopoverIpc` |
| `page-doors.ts` | the names pages find coins under (a Crypto declaration's `page`) |
| `page-door.ts` | `createPageDoorHost`: a call of such a name, answered by the Crypto's `page` |
| `page-door-quiet.ts` | what a site that holds nothing is answered |
| `page-door-run.ts` | one request of a door, step by step through the origin's own tools |
| `page-door-events.ts` | `DoorEvents`: what a door's listeners hear, kept per page |
| `page-door-keys.ts` | `createDoorKeys`: the public keys a door's `keys` step names by role |
| `page-door-also.ts` | `createDoorAlso`: the further addresses a door's `ask` step adds to the question |
| `page-door-install.ts` | `installPageDoors`, `installPageDoorHost`, `whyUnavailable` |

**Tied to Electron.** `wallet-subsystem.ts`, `shell-places.ts`, `wallet-domain-runner.ts` and `wallet-popover.ts` only (the subsystem context, `webContents`, `app` and `clipboard`). The rest takes an injected store and runs under plain vitest against a temp folder.

**What it depends on.** [`../../broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts), [`../../integrations/registry-edit.ts`](../../integrations/registry-edit.ts) (the row's type),
[`../../payments/assets.ts`](../../payments/assets.ts) (what a direct transfer can move, for the send form's `send-assets.ts`), [`../diagnostics/send-lookup-hook.ts`](../diagnostics/send-lookup-hook.ts) (the counts `send-stats.ts` fills and the report reads) and [`../standards/standard-router.ts`](../standards/standard-router.ts) (the type of `callInternal`),
[`../../standards/decoders/hidden-characters.ts`](../../standards/decoders/hidden-characters.ts) (how a name or a headline a person reads is drawn: a character that draws as blank is spelled `\u{...}`, never dropped) and the subsystem context. The wallet page's domain also depends on [`../passwords/secret-clipboard.ts`](../passwords/secret-clipboard.ts) (the copy that clears itself), [`../passwords/vault-account.ts`](../passwords/vault-account.ts) and [`../integrations/builtins/passwords.ts`](../integrations/builtins/passwords.ts) (the Saved passwords card), [`../pages/internal-ipc.ts`](../pages/internal-ipc.ts) (the domain's shape) and [`../shell/question/`](../shell/question/) (the questions). The wallet codes also depend on [`../standards/`](../standards/) (the router and the decoder runner),
[`../shell/confirm-sheet/`](../shell/confirm-sheet/) (the sheet a call asks on), [`../shell/question/`](../shell/question/) (the notice `shell-places.ts` draws), [`../shell/tab-origin-liveness.ts`](../shell/tab-origin-liveness.ts) (`hasOpenDocument`, which `install-wallet-codes.ts` gives a series' grant watch), [`../browsing/operation-score.ts`](../browsing/operation-score.ts) (the score of what a request does). Make default (`crypto-replace.ts`) reads the types of [`../integrations/integrations-domain.ts`](../integrations/integrations-domain.ts) and [`../integrations/integrations-service.ts`](../integrations/integrations-service.ts).

**What it must never import.** [`../../renderer/`](../../renderer/), the broker's grants or policy beyond a principal's name and the origin checks
(`isLoopbackHost` in `triage-store.ts`, `callerKeyFromSenderFrame` in `shell-places.ts`), or anything that opens a
connection. A wallet read of the network goes through the router, never a socket of its own. The wallet holds no phrase: it reads none and shows none.

**Owner stream.** `broker`, with the rest of the wallet.

Why the code has its shape: [`DESIGN.md`](DESIGN.md).

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
