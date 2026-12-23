// Gives the standards the providers of ETH_0_1, BTC_0_1 and NOSTR_0_1 (`code-providers.ts`) over the built-in wallet. A
// provider is in the book only while an Account can answer for the active Crypto of its code: with none (a private window whose
// Allow in private windows switch is off for the built-in Account, a keyring that is locked, a phrase never made), the code has no provider
// and a site that was allowed it reads `null`. The switch of each Crypto and of each list is the registry row's.
import type { WeblnHandler } from '../../broker/transport/control-ctx.js'
import type { ShellPlaces } from './shell-places.js'
import { createCopyReader } from '../browsing/contract-copy-read.js'
import { countNameJudgement } from '../diagnostics/name-change-hook.js'
import { createOperationScore } from '../browsing/operation-score.js'
import type { MixedScoreClient } from '../browsing/mixed-score-client.js'
import type { SubsystemContext } from '../registry.js'
import { NAMES_CODE } from '../../protocols/verifier-host/protocol.js'
import { createRoutedProvenRead } from '../standards/routed-proven-read.js'
import { openConfirmationForContents } from '../shell/confirm-sheet/confirm-for-contents.js'
import { hasOpenDocument } from '../shell/tab-origin-liveness.js'
import { askConfirmationAnchored } from '../shell/confirm-sheet/confirm-anchor.js'
import { holdingsOverStandards } from './holdings-source.js'
import { createWalletCoreProviders, createWalletProviders } from './code-providers.js'
import type { WalletProvidersDeps } from './code-providers.js'
import { createDeclarations } from './crypto-told.js'
import { copyBy, stepReader } from './crypto-reading.js'
import type { ReadingSources } from './crypto-reading.js'
import { createNameCalls } from './name-call-context.js'
import { ONE_CRYPTO_PATH } from './one-path.js'
import { rateSubjects } from './operation-rating.js'
import { manyCall, recordCall } from './series-call.js'
import { activeFor } from '../../integrations/registry-model.js'
import { readOnlyNetworksOf } from '../../wallet/policy/connect-policy.js'
import { seatedPublishedAddresses } from './published-seat.js'
import type { PublishedAddresses } from './published-seat.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { originOf } from './asking-place.js'
import { createSendBook } from './send-book.js'
import { seatSendBook } from './send-book-seat.js'
import { installCompat, whyUnavailable } from './compat-slot.js'
import { createDoorAlso } from './page-door-also.js'
import type { PageDoorInstallDeps } from './page-door-install.js'
import { createNeedsSetupNotice } from './needs-setup-notice.js'
import { createWalletNotice } from './wallet-notice.js'
import { createConnectNotes } from './connect-notes.js'
import { createNetReads, WALLET_PRINCIPAL } from './net-reads.js'
import { nameChangeForgetter } from './name-change-forget.js'
import type { SignFlowDeps } from './sign-flow.js'
import { installedAccountsOf } from './installed-accounts.js'
import { addressChecker, connectedAddresses } from './crypto-address-check.js'
import { addressKeeper, pinnedKeysOf } from './carried-addresses.js'
import { accountKeyPinsOf } from './account-key-pins.js'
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
import { noteProblem } from '../diagnostics/problem-hook.js'
import { softeningLookupFromContext } from '../consent/score-softening.js'
import { exposeNameChangesForTests } from '../dev/dev-name-changes.js'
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
  /** Pays the invoice of a page's `window.webln.sendPayment` through the payment sheet. Read when a page asks, because the payments start after the wallet does. */
  readonly webln?: WeblnHandler
  /** Pays what a page door's `pay` step orders; read like `webln`. */
  readonly doorPay?: PageDoorInstallDeps['pay']
  /** The network the payments of a test build run on; absent in every other build. */
  readonly testNetwork?: string | undefined
  /** Drops what the browser kept of one name (its cached walk and the mount of its site): asked for each name a signed name call carries, so the next load reads the new record. */
  readonly forgetName?: (name: string) => void
  readonly now?: () => number
}

/** What the wallet gives the rest of the browser. */
export interface WalletInstall {
  readonly service: WalletService
}

/** Counts a lie against the integration behind `principal`, which is only logged when the integration host is not running. */
function strikeIntegration (ctx: SubsystemContext, principal: string, reason: string): void {
  const lifetime = ctx.integrationHost?.lifetime
  if (lifetime === undefined) console.warn(`[integration-host] ${principal}: ${reason}`)
  else lifetime.strike(principal as never, 'malformed', reason)
}

/** Adds the providers and keeps them in step with the Accounts. Throws when the standards have not started. */
export function installWalletCodes (ctx: SubsystemContext, deps: WalletCodesDeps): WalletInstall {
  const { standards, integrations } = ctx
  const { wallet } = deps
  if (standards === undefined || integrations === undefined) throw new Error('the standards have not started')
  const now = deps.now ?? Date.now
  exposeNameChangesForTests()
  const events = createWalletEvents()
  wallet.triage.onChange(events.changed)
  integrations.onChange(events.changed)
  installedAccountsOf(ctx).onChange(events.changed)
  const cryptos = installedCryptosOf(ctx)
  cryptos.onChange(events.changed)

  const service = createWalletService({
    entries: () => cryptos.effective(integrations.entries()),
    installed: cryptos.offers,
    accounts: () => installedAccountsOf(ctx).sources(),
    firstReadsEnd: installedAccountsOf(ctx).firstReadsEnd,
    triage: wallet.triage,
    kindOf: (code) => standards.view.lookup(code)?.kind,
    events
  })
  const notes = createConnectNotes()
  const also = createDoorAlso()
  /** The network reads the active Cryptos declare they use, which a site may be given with a coin's address at a silent connect. */
  const readOnlyNetworks = (): ReadonlyMap<string, string> => {
    const rows = cryptos.effective(integrations.entries())
    return readOnlyNetworksOf(rows.flatMap((row) => row.type === 'crypto' && activeFor(rows, 'crypto', row.key) === row && row.declaration !== undefined && 'uses' in row.declaration ? row.declaration.uses ?? [] : []))
  }
  const connecting = { service, triage: wallet.triage, connections: wallet.connections, notes, also }
  publishWallet({ connect: createWalletConnect({ ...connecting, ...(ONE_CRYPTO_PATH ? { readOnlyNetworks } : {}), accountsChanged: installedAccountsOf(ctx).follow, firstLists: { onTheirWay: installedAccountsOf(ctx).coldReadsOnTheirWay, end: installedAccountsOf(ctx).coldReadsEnd } }), site: createWalletSite(connecting) })
  const { scoreOf, scoreSubject } = createOperationScore({ scores: deps.scores, copyOf: createCopyReader({ provenRead: createRoutedProvenRead(standards.router), caller: WALLET_PRINCIPAL }) })
  const flow: SignFlowDeps = {
    decode: createWalletDecoder((code) => standards.view.lookup(code)),
    scoreOf,
    scoreSubject,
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
    ...(deps.forgetName === undefined ? {} : { nameChanged: nameChangeForgetter({ forget: deps.forgetName, ended: (seen) => { countNameJudgement('landed', seen ? 'seen' : 'not-seen-yet') } }) }),
    // The wallet strikes every Account that lies; the saved-passwords vault is the one built-in Account row, with no host to count it against.
    strike: (entryId, reason) => {
      const principal = integrations.entries().find((entry) => entry.id === entryId && entry.type === 'account' && !entry.builtIn)?.principal
      if (principal !== undefined) strikeIntegration(ctx, principal, reason)
    },
    now
  }
  const reads = createNetReads({ callInternal: (...call) => standards.router.callInternal(...call), now, routedApp: (origin) => ctx.routes?.hub.isApp(origin) === true && ctx.routes.hub.isRouted(origin) })
  const walletNotice = createWalletNotice({ ask: askCaller, openTab: (url, caller) => { ctx.openTabs?.open(url, caller?.contents?.()) } })
  const sends = createSendBook()
  seatSendBook(sends)
  const declaring = {
    entries: () => integrations.entries(),
    revoked: (entry: IntegrationEntry) => integrations.revocationOf(entry) !== undefined,
    answerer: (namespace: string, caller: string) => standards.providers.providersFor(NAMES_CODE, caller).find((provider) => provider.codes.includes(NAMES_CODE) && (provider.keys === undefined || provider.keys.some((key) => key.toLowerCase() === namespace.toLowerCase())))?.id
  }
  // Read at each call, as the services that publish start apart from the wallet.
  const published: PublishedAddresses = async (call) => await seatedPublishedAddresses()?.(call) ?? []
  const nameCalls = createNameCalls({ ...declaring, chain: { provenRead: createRoutedProvenRead(standards.router) }, published })
  /** What the browser knows beside a request's bytes, for the Crypto's second reading of it. */
  const sources: ReadingSources = { declared: createDeclarations(declaring), published }
  // The grant of the series group a series was confirmed under is watched from the broker's own grants: one the person removes stops the series at the next step, and one that
  // ended with the site's last page does not (`series-grant.ts`). The shell's count of open pages tells the two apart: it is already zero when the broker is told the visit ended.
  const seriesGrants = (principal: string, root: string, group?: string) => watchSeriesGrant(seriesGrantPorts(ctx.broker, hasOpenDocument, group), principal, root)
  const providerDeps: WalletProvidersDeps = { service, partiesOf: (context) => standards.router.partiesOf(context), needsSetup: createNeedsSetupNotice({ places: deps.places, notice: walletNotice }), reads, flow, cryptos, nameCalls, sends, series: wallet.series, seriesGrants, ...sources }
  const several = { ...providerDeps, flow, readStep: stepReader(flow, sources) }
  const answering: WalletProvidersDeps = {
    ...providerDeps,
    many: async (job) => await manyCall({ ...several, rate: async (subjects) => (await rateSubjects(subjects, async (id) => await scoreSubject(id, originOf(job.session.root), async () => await copyBy(job.crypto, id)))).score }, job),
    record: async (job) => recordCall(providerDeps, job)
  }
  const providers = [...createWalletProviders(answering).map((provider) => ({ provider, core: false })), ...createWalletCoreProviders(answering).map((provider) => ({ provider, core: true }))]

  publishWalletReaders({ service, holdings: holdingsOverStandards(standards, cryptos, now), assets: () => cryptos.assets(), title: (code) => standards.view.lookup(code)?.title ?? code })

  // What a request that finds no Account waits for: the Accounts' first reads, and the wallet's following of them (`refresh`), both of which a host still starting has not given yet. Set below, once `refresh` is made.
  let followed: () => Promise<void> = async () => {}
  const compat = installCompat(ctx, wallet, { site: { service, triage: wallet.triage }, notes }, deps.webln, async () => { await followed() }, { wallet: { service, triage: wallet.triage }, also, ...(deps.doorPay === undefined ? {} : { pay: deps.doorPay }), ...(deps.testNetwork === undefined ? {} : { testNetwork: deps.testNetwork }) })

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
  /** The passes of `settle` that are queued or running. */
  let passes = 0
  const refresh = (): void => {
    passes += 1
    turn = turn.then(settle).catch((error: unknown) => { console.error('[wallet] following the Accounts failed:', error) }).finally(() => { passes -= 1 })
  }
  events.onChange(refresh)
  refresh()
  /** Ends once the wallet has followed the Accounts as they were when `reads` ended. */
  const follow = async (reads: () => Promise<void>): Promise<void> => {
    await reads()
    refresh()
    await turn
  }
  // A connect waits for each Account's first read as far as `LIST_WAIT_MS`: it ends with a notice for the person.
  followed = async () => { await follow(installedAccountsOf(ctx).settled) }
  // A call or a request of a page that finds none of these codes' providers waits, once, while a pass is on its way or an Account's first list is being read (a host that is still starting has not
  // said whether an Account answers), as far as that read's own deadline and the call's own end: `ProviderBook.settling`. A restored page that asks for its wallet at load is given its handle after the first read, not `null`.
  standards.providers.settlesWith(providers.flatMap(({ provider }) => provider.codes), (code) => {
    if (passes > 0 || installedAccountsOf(ctx).firstReadsOnTheirWay()) return follow(installedAccountsOf(ctx).firstReadsEnd)
    const rows = integrations.entries().filter((entry) => entry.type === 'account' && !entry.builtIn).map((entry) => entry.state)
    console.warn(`[wallet] a call or request of ${code} found no provider and none is being decided: ${String(installedAccountsOf(ctx).sources().length)} Accounts are read, rows ${rows.length === 0 ? 'none' : rows.join(', ')}`)
    return undefined
  })
  seatWalletService(service)
  seatAccountDoor(createAccountSpecificSeat({
    grants: wallet.accountSpecific,
    onePath: ONE_CRYPTO_PATH,
    running: (principal) => ctx.onTheFly?.runningOf(principal as never),
    service,
    flow,
    prompt: createAccountSpecificPrompt({ softeningFor: softeningLookupFromContext(ctx, scoreLevelOverrideFor) }),
    notice: async (ask) => { await walletNotice(whyUnavailable(ctx), ask.origin, ask.caller, ask.signal) },
    loadedUnder: loadedUnderOrigin,
    confirmUse: confirmAccountUse({ onPlainHttp, source: uncheckedSourceNow }),
    strike: (principal, reason) => { strikeIntegration(ctx, principal, reason) }
  }))
  const addresses = {
    service,
    connections: wallet.connections,
    callersOf: (code: string) => wallet.triage.state().choices.filter((choice) => choice.code === code).map((choice) => choice.principal),
    speller: (row: IntegrationEntry) => cryptos.clientCandidate(row),
    accountOn: () => integrations.entries().some((entry) => entry.type === 'account' && entry.state === 'on')
  }
  seatCryptoReplace(createCryptoReplace({
    service: integrations,
    turnedOff: (entry) => integrations.revocationOf(entry) !== undefined,
    onePath: ONE_CRYPTO_PATH,
    changesAddressOf: addressChecker({ ...addresses, cryptos, ...(ONE_CRYPTO_PATH ? { onePath: { activeRow: (code) => activeFor(cryptos.effective(integrations.entries()), 'crypto', code), speller: addresses.speller } } : {}) }),
    addressesKept: addressKeeper({
      ...addresses,
      pinned: pinnedKeysOf({ service, triage: () => wallet.triage.state(), entries: () => integrations.entries(), pins: accountKeyPinsOf(ctx) }),
      rowNow: (moved) => integrations.entries().find((entry) => entry.id === moved.id && entry.key === moved.key),
      onChange: service.onChange,
      tell: (row, site) => {
        const words = `${row.name} spells the address of ${site} differently from the copy it took the place of. Look at the address ${site} shows you before you are paid to it.`
        console.warn('[wallet] a connected site has another address since the browser moved a coin to its own copy')
        noteProblem({ area: 'wallet', summary: 'A connected site has another address since this version of Orivon moved the coin support to its own copy.', code: 'carried-address-moved', detail: `${row.id}: ${site}` })
        void askCaller(undefined, { kind: 'notice', title: 'An address changed', message: words, buttons: ['OK'], cancelId: 0 }).catch((error: unknown) => { console.error('[wallet] a changed address could not be told:', error) })
      }
    }),
    addressesHeld: connectedAddresses(addresses)
  }))
  return { service }
}
