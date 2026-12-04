// Gives the standards the providers of ETH_0_1, BTC_0_1 and NOSTR_0_1 (`code-providers.ts`) over the built-in wallet. A
// provider is in the book only while an Account can answer for the active Crypto of its code: with none (a private window whose
// Allow in private windows switch is off for the built-in Account, a keyring that is locked, a phrase never made), the code has no provider
// and a site that was allowed it reads `null`. The switch of each Crypto and of each list is the registry row's.
import type { WeblnHandler } from '../../broker/transport/control-ctx.js'
import type { ShellPlaces } from './shell-places.js'
import { createCopyReader } from '../browsing/contract-copy-read.js'
import { createOperationScore } from '../browsing/operation-score.js'
import type { MixedScoreClient } from '../browsing/mixed-score-client.js'
import type { SubsystemContext } from '../registry.js'
import { fail } from '../../broker/errors.js'
import { NAMES_CODE } from '../../protocols/verifier-host/protocol.js'
import type { BuiltinVerifier } from '../standards/builtin-providers/environment.js'
import { createEthProvenRead } from '../standards/builtin-providers/eth-net.js'
import type { BuiltinLinkHandler } from '../scheme-routing/builtin-handlers.js'
import { openConfirmationForContents } from '../shell/confirm-sheet/confirm-for-contents.js'
import { hasOpenDocument } from '../shell/tab-origin-liveness.js'
import { askConfirmationAnchored } from '../shell/confirm-sheet/confirm-anchor.js'
import { balancesOverStandards } from './balances-source.js'
import { createBitcoinLinks } from './bitcoin-link.js'
import type { LinkPayer } from './bitcoin-link-plan.js'
import { MNEMONIC_ACCOUNT_ID } from './builtins.js'
import { createWalletCoreProviders, createWalletProviders } from './code-providers.js'
import type { WalletProvidersDeps } from './code-providers.js'
import { createNameCalls } from './name-call-context.js'
import { createNameChangeBook } from './name-change-book.js'
import { seatNameChanges } from './name-change-seat.js'
import { seatedPublishedAddresses } from './published-seat.js'
import { createSendBook } from './send-book.js'
import { seatSendBook } from './send-book-seat.js'
import { installCompat, whyUnavailable } from './compat-slot.js'
import { createNeedsSetupNotice } from './needs-setup-notice.js'
import { createWalletNotice } from './wallet-notice.js'
import { createConnectNotes } from './connect-notes.js'
import { createNetReads, WALLET_PRINCIPAL } from './net-reads.js'
import type { SignFlowDeps } from './sign-flow.js'
import { installedAccountsOf } from './installed-accounts.js'
import { addressChecker } from './crypto-address-check.js'
import { createCryptoReplace } from './crypto-replace.js'
import { seatCryptoReplace } from './crypto-replace-seat.js'
import { installedCryptosOf } from './installed-cryptos.js'
import { seriesGrantPorts, watchSeriesGrant } from './series-grant.js'
import { providerIdOf } from '../integrations/detail-facts.js'
import { createWalletDecoder } from './wallet-decode.js'
import { seatAccountDoor } from './account-door-seat.js'
import { createAccountSpecificSeat } from './account-specific-wiring.js'
import { createAccountSpecificPrompt } from '../consent/account-specific-prompt.js'
import { askCaller } from '../consent/ask-caller.js'
import { softeningLookupFromContext } from '../consent/score-softening.js'
import { scoreLevelOverrideFor } from '../dev/score-levels.js'
import { loadedUnderOrigin, onPlainHttp } from '../verifier/loaded-under-origin.js'
import { uncheckedSourceNow } from '../verifier/verifier-subsystem.js'
import { confirmAccountUse } from './held-account-specific.js'
import { publishWallet } from './connect-hook.js'
import { createWalletSite } from './site-wallet.js'
import { createWalletConnect } from './wallet-connect.js'
import { publishWalletReaders } from './wallet-readers.js'
import { createWalletEvents } from './wallet-events.js'
import { createWalletService } from './wallet-service.js'
import type { WalletService } from './wallet-service.js'
import { seatWalletService } from './wallet-service-seat.js'
import type { WalletServices } from './wallet-subsystem.js'

export interface WalletCodesDeps extends ShellPlaces {
  /** What the wallet subsystem started (`walletServices()`). */
  readonly wallet: WalletServices
  readonly scores: Pick<MixedScoreClient, 'operationFor'>
  /** Opens the payment sheet for a `bitcoin:` link. Read when a link is clicked, because the payments start after the wallet does. */
  readonly payLink: LinkPayer
  /** Pays the invoice of a page's `window.webln.sendPayment` through the payment sheet. Read when a page asks, because the payments start after the wallet does. */
  readonly webln?: WeblnHandler
  readonly now?: () => number
  /** The host request the balance reads make of the built-in light client. Left out, that client answers no read and the balances come from the person's other nodes. */
  readonly verifier?: Pick<BuiltinVerifier, 'verifierEthRpc'>
}

/** What the wallet gives the rest of the browser. */
export interface WalletInstall {
  readonly service: WalletService
  /** Opens a `bitcoin:` link in the payment sheet. */
  readonly bitcoinLinks: BuiltinLinkHandler
}

/** The light client's read that keeps whether it proved an answer; without a verifier it answers none, so a copy's code is never read. */
function provenReadOver (verifier: WalletCodesDeps['verifier']): ReturnType<typeof createEthProvenRead> {
  return verifier === undefined ? async () => { throw fail('unavailable', 'no provider can answer this call now') } : createEthProvenRead(verifier)
}

/** Counts a lie against the integration behind `principal`, which is only logged when the integration host is not running. */
function strikeIntegration (ctx: SubsystemContext, principal: string, reason: string): void {
  const lifetime = ctx.integrationHost?.lifetime
  if (lifetime === undefined) console.warn(`[integration-host] ${principal}: ${reason}`)
  else lifetime.strike(principal as never, 'malformed', reason)
}

/** Adds the providers and keeps them in step with the Accounts, and makes the handler of `bitcoin:` links. Throws when the standards have not started. */
export function installWalletCodes (ctx: SubsystemContext, deps: WalletCodesDeps): WalletInstall {
  const { standards, integrations } = ctx
  const { wallet } = deps
  if (standards === undefined || integrations === undefined) throw new Error('the standards have not started')
  const now = deps.now ?? Date.now
  const events = createWalletEvents()
  wallet.triage.onChange(events.changed)
  wallet.keystore.onChange(events.changed)
  integrations.onChange(events.changed)
  installedAccountsOf(ctx).onChange(events.changed)
  const cryptos = installedCryptosOf(ctx)
  cryptos.onChange(events.changed)

  const service = createWalletService({
    entries: () => cryptos.effective(integrations.entries()),
    installed: cryptos.offers,
    accounts: () => [{ entryId: MNEMONIC_ACCOUNT_ID, provider: wallet.account }, ...installedAccountsOf(ctx).sources()],
    triage: wallet.triage,
    kindOf: (code) => standards.view.lookup(code)?.kind,
    events
  })
  const notes = createConnectNotes()
  const connecting = { service, triage: wallet.triage, connections: wallet.connections, notes }
  publishWallet({ connect: createWalletConnect({ ...connecting, accountsChanged: installedAccountsOf(ctx).follow }), site: createWalletSite(connecting) })
  const flow: SignFlowDeps = {
    decode: createWalletDecoder((code) => standards.view.lookup(code)),
    scoreOf: createOperationScore({ scores: deps.scores, copyOf: createCopyReader({ provenRead: provenReadOver(deps.verifier), caller: WALLET_PRINCIPAL }) }).scoreOf,
    places: deps.places,
    openForContents: openConfirmationForContents,
    askAnchored: askConfirmationAnchored,
    siteScore: deps.siteScore,
    entryOf: (entryId) => integrations.entries().find((entry) => entry.id === entryId && entry.type === 'account'),
    levelOfRow: (entryId) => {
      const entry = integrations.entries().find((row) => row.id === entryId && row.type === 'crypto')
      const rating = entry === undefined ? 'not rated' : standards.connectionLevels.levelOf(providerIdOf(entry))
      return rating === 'not rated' ? null : rating.level
    },
    log: wallet.signingLog,
    strike: (entryId, reason) => {
      const principal = integrations.entries().find((entry) => entry.id === entryId && entry.type === 'account' && !entry.builtIn)?.principal
      if (principal !== undefined) strikeIntegration(ctx, principal, reason)
    },
    now
  }
  const reads = createNetReads({ callInternal: (...call) => standards.router.callInternal(...call), now, routedApp: (origin) => ctx.routes?.hub.isApp(origin) === true && ctx.routes.hub.isRouted(origin) })
  const walletNotice = createWalletNotice({ ask: askCaller, openTab: (url, caller) => { ctx.openTabs?.open(url, caller?.contents?.()) } })
  const nameChanges = createNameChangeBook()
  seatNameChanges(nameChanges)
  const sends = createSendBook()
  seatSendBook(sends)
  const nameCalls = createNameCalls({
    entries: () => integrations.entries(),
    revoked: (entry) => integrations.revocationOf(entry) !== undefined,
    answerer: (namespace, caller) => standards.providers.providersFor(NAMES_CODE, caller).find((provider) => provider.codes.includes(NAMES_CODE) && (provider.keys === undefined || provider.keys.some((key) => key.toLowerCase() === namespace.toLowerCase())))?.id,
    chain: { provenRead: provenReadOver(deps.verifier) },
    // Read at each call, as the services that publish start apart from the wallet.
    published: async (call) => await seatedPublishedAddresses()?.(call) ?? []
  })
  // The grant of the series group a series was confirmed under is watched from the broker's own grants: one the person removes stops the series at the next step, and one that
  // ended with the site's last page does not (`series-grant.ts`). The shell's count of open pages tells the two apart: it is already zero when the broker is told the visit ended.
  const seriesGrants = (principal: string, root: string) => watchSeriesGrant(seriesGrantPorts(ctx.broker, hasOpenDocument), principal, root)
  const providerDeps: WalletProvidersDeps = { service, partiesOf: (context) => standards.router.partiesOf(context), needsSetup: createNeedsSetupNotice({ places: deps.places, notice: walletNotice }), reads, flow, cryptos, nameChanges, nameCalls, sends, series: wallet.series, seriesGrants }
  const providers = [...createWalletProviders(providerDeps).map((provider) => ({ provider, core: false })), ...createWalletCoreProviders(providerDeps).map((provider) => ({ provider, core: true }))]
  const bitcoinLinks = createBitcoinLinks({ tell: deps.tell, pay: deps.payLink, stillOn: deps.places.stillOnContents, privateSession: ctx.privateSession, now })

  publishWalletReaders({ service, balances: balancesOverStandards(standards, deps.verifier, now) })

  const compat = installCompat(ctx, wallet, { site: { service, triage: wallet.triage }, notes }, deps.webln)

  let turn: Promise<void> = Promise.resolve()
  const settle = async (): Promise<void> => {
    for (const { provider, core } of providers) {
      const code = provider.codes[0]
      if (code === undefined) continue
      const wanted = await service.available(code)
      const held = (core ? standards.providers.coreFor(code) : standards.providers.held(code)).some((candidate) => candidate.id === provider.id)
      if (wanted && !held) standards.providers.add(provider, core ? { core: true } : {})
      else if (!wanted && held) standards.providers.remove(provider.id)
      else continue
      // A page that listens hears an Account come or go, though no connection row changed.
      compat.touched()
    }
  }
  const refresh = (): void => {
    turn = turn.then(settle).catch((error: unknown) => { console.error('[wallet] following the Accounts failed:', error) })
  }
  events.onChange(refresh)
  refresh()
  seatWalletService(service)
  seatAccountDoor(createAccountSpecificSeat({
    grants: wallet.accountSpecific,
    running: (principal) => ctx.onTheFly?.runningOf(principal as never),
    service,
    flow,
    prompt: createAccountSpecificPrompt({ softeningFor: softeningLookupFromContext(ctx, scoreLevelOverrideFor) }),
    notice: async (ask) => { await walletNotice(whyUnavailable(ctx), ask.origin, ask.caller, ask.signal) },
    loadedUnder: loadedUnderOrigin,
    confirmUse: confirmAccountUse({ onPlainHttp, source: uncheckedSourceNow }),
    strike: (principal, reason) => { strikeIntegration(ctx, principal, reason) }
  }))
  seatCryptoReplace(createCryptoReplace({
    service: integrations,
    turnedOff: (entry) => integrations.revocationOf(entry) !== undefined,
    changesAddressOf: addressChecker({ service, connections: wallet.connections, callersOf: (code) => wallet.triage.state().choices.filter((choice) => choice.code === code).map((choice) => choice.principal), cryptos })
  }))
  return { service, bitcoinLinks }
}
