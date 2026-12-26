// Starts the payment side of the main process: the facilitators the person has on, what the person holds, and the executors that run a
// confirmed leg. Nothing here shows a sheet or answers a page; the services are read by what does (the payment sheet and the runner),
// and everything they reach the world through is the payments principal's, made on behalf of the paying site. A private session
// holds none of it: no facilitator, no holdings and no executor, so there is no route.

import { join } from 'node:path'
import { fail } from '../../broker/errors.js'
import { PAYMENTS_PRINCIPAL } from '../../broker/policy/principal.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { BITCOIN_ASSET } from '../../payments/assets.js'
import type { EthereumNetwork } from '../../payments/assets.js'
import type { Facilitator } from '../../payments/facilitator.js'
import { createFeePrices } from '../../payments/fee-prices.js'
import { NO_RULES } from '../../payments/rules.js'
import type { PaymentRules, RuleContext } from '../../payments/rules.js'
import { untilAborted } from '../../payments/compose.js'
import { sameAsset } from '../../payments/types.js'
import type { AssetRef, Holding, PayeeJudge, Reach, SupportedAsset } from '../../payments/types.js'
import { emptyTriageState } from '../../wallet/address-groups.js'
import type { TriageState } from '../../wallet/address-groups.js'
import type { Subsystem } from '../registry.js'
import { createRoutedProvenRead } from '../standards/routed-proven-read.js'
import type { StandardRouter } from '../standards/standard-router.js'
import { paymentsFreshAddress } from '../wallet/fresh-address.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { ownConditionsOf } from '../integrations/own-conditions.js'
import { paymentsFeed, providePaymentsFeed } from '../wallet/payments-feed.js'
import { registerStuckPayments } from './stuck-conditions.js'
import { walletReaders } from '../wallet/wallet-readers.js'
import type { WalletReaders } from '../wallet/wallet-readers.js'
import { provideSiteNonces } from '../wallet/site-nonces.js'
import type { SiteNonces } from '../wallet/site-nonces.js'
import { walletServices } from '../wallet/wallet-subsystem.js'
import { CHANNEL_EXECUTOR_ID, createChannelExecutor } from './executors/facilitator-channel.js'
import { createGraces, LegError } from './executors/executor.js'
import type { LegExecutor } from './executors/executor.js'
import { createCryptoPort, followedStep, lineReads } from './executors/crypto-port.js'
import type { MoneyFor } from './executors/crypto-port.js'
import { adoptStep } from './executors/place-holds.js'
import type { SendSigned } from './executors/chain-port.js'
import { broadcastSignedOf } from '../wallet/broadcast-signed.js'
import type { BroadcastSigned } from '../wallet/broadcast-signed.js'
import { installedCryptosOf } from '../wallet/installed-cryptos.js'
import { signedBytesOf } from '../wallet/signed-bytes.js'
import { createLaterStep, judgedSince } from './executors/facilitator-step.js'
import type { PaymentPorts } from './executors/ports.js'
import { createPlaceLedger } from './executors/place-ledger.js'
import type { PlaceLedger } from './executors/place-ledger.js'
import { createUnresolvedSends } from './executors/unresolved-sends.js'
import type { SignOperation, SourceFor } from './executors/move-signer.js'
import { payingSource } from '../wallet/paying-source.js'
import { createRouterPorts, payingAddress, signOver } from './executors/router-ports.js'
import type { RouterPortsDeps } from './executors/router-ports.js'
import { createTakeLegKey } from './leg-key.js'
import { createChannelFacilitators } from './channel-facilitators.js'
import { createFacilitatorRegistry } from './facilitator-registry.js'
import { createHoldings, mainAccountName, mostOf, payingBalancesOf, readSpendable } from './holdings.js'
import { devPaymentsSeam, devReceiptsProvable, withDevQuoters } from './dev-fake-executor.js'
import type { StoredPayment } from './in-progress-model.js'
import { createPaymentRunner } from './runner.js'
import type { PaymentRunner } from './runner.js'
import type { AwayIntegration } from './runner-types.js'
import { createPrices } from './network-cost.js'
import { NO_JUDGE, payeeJudge } from './payee-judge.js'
import { reasonWords } from './payments-view.js'
import { createSiteNonces } from './site-nonces.js'
import type { CryptoMoney } from '../wallet/crypto-money.js'
import { createPaymentRulesSettings } from './payment-rules-settings.js'
import type { PaymentRulesSettings } from './payment-rules-settings.js'
import { createPaymentRulesStore, paymentRulesPath } from './payment-rules-store.js'
import { paymentCarriesOf } from '../install/integration-install-subsystem.js'
import type { PaymentRulesStore } from './payment-rules-store.js'

/** The origin of an installed facilitator's id (`origin#declaration`), or undefined for any other id. */
function originOfFacilitator (facilitatorId: string): string | undefined {
  const [origin, declaration] = facilitatorId.split('#')
  return origin !== undefined && declaration !== undefined && origin.startsWith('https://') ? origin : undefined
}

export interface PaymentsServices {
  /** The facilitators of the rows that are on, in the person's order, for the site at `origin`. None in a private session. */
  readonly facilitators: (origin: string) => readonly Facilitator[]
  /** What the planner may ask quotes for. */
  readonly supportedAssets: () => readonly SupportedAsset[]
  /** What the person holds, read as the payments principal on behalf of the site at `origin`. */
  readonly holdings: (origin: string) => Promise<readonly Holding[]>
  /** Who says, for the site at `origin`, whether an address can be paid: the active Crypto of its coin. */
  readonly payee: (origin: string) => PayeeJudge
  /** The most units one payment can carry from where the person's money lies, as the Crypto of the coin answers for the site at `origin`; undefined, or a failure, when it does not. */
  readonly most: (origin: string, asked: Reach, signal?: AbortSignal) => Promise<bigint | undefined>
  /** The most the network may charge a transfer of `asset` to the address `to`, as the Crypto of the coin answers for that address; undefined when nobody can say. */
  readonly transferCost: (origin: string, asset: AssetRef, to: string, signal?: AbortSignal) => Promise<bigint | undefined>
  /** The executor of the legs of a facilitator, or undefined for one that has none. */
  readonly executorFor: (facilitatorId: string) => LegExecutor | undefined
  /** The ids of the executors a stored leg may name. */
  readonly executorIds: () => ReadonlySet<string>
  /** Takes up a transaction a leg sent ahead of its own, with the chain reads of the paying site: needs no executor. */
  readonly adoptStep: NonNullable<LegExecutor['adoptStep']>
  /** The ports of the executors for the site at `origin`. */
  readonly portsFor: (origin: string) => PaymentPorts
  /** Whether `address` holds code on `network`, proven by the light client and read from that network's own servers; null when it cannot be read. Carries the address and the network alone. */
  readonly codeAt: (origin: string, address: string, network: EthereumNetwork, signal: AbortSignal) => Promise<boolean | null>
  /** How a fee and a dollar limit are worth in an ask's unit, from the prices read with what the person holds (`fee-prices.ts`). */
  readonly ruleContext: (unit: StoredPayment['unit']) => RuleContext
  /** The rules the person set per payment type: what a ranking judges a route by. */
  readonly rules: () => PaymentRules
  /** The person's order of facilitators, most preferred first: what a ranking prefers a route by. */
  readonly priority: () => readonly string[]
  /** What the Integrations page reads and changes of the rules. */
  readonly ruleSettings: PaymentRulesSettings
  /** How a site's own Ethereum transaction takes its nonce after the payments of its address: the one nonce ledger the executors share. */
  readonly siteNonces: SiteNonces
  /** The integration a facilitator's row came from, when that integration is off or gone; undefined while its page can be asked, and for a facilitator of the browser's own. */
  readonly awayOf: (facilitatorId: string) => AwayIntegration | undefined
  /** What the nonce ledger the Ethereum executors share knows of the transactions that hold an address, for the runner's panel and its Dismiss. */
  readonly holds?: Pick<PlaceLedger, 'holdOn' | 'letGo'>
  /** The ids of the Bitcoin transactions the ledger of sends holds: sent, and not shown by the network. */
  readonly heldSends: () => ReadonlySet<string>
}

export interface PaymentsOptions {
  readonly privateSession: boolean
  readonly entries: () => readonly IntegrationEntry[]
  /** The router's internal door, or undefined until the standards have started. */
  readonly callInternal: () => RouterPortsDeps['callInternal'] | undefined
  /** The proven read over the router, or undefined until the standards have started. */
  readonly provenRead: () => RouterPortsDeps['provenRead'] | undefined
  /** How the browser sends bytes the person signed; undefined until the standards have started, and nothing is sent then. */
  readonly broadcastSigned: () => BroadcastSigned | undefined
  /** The money of the active Crypto of a coin; undefined until the standards have started, and a leg is then looked at by nobody. */
  readonly money: MoneyFor
  readonly readers: () => WalletReaders | undefined
  readonly triage: () => TriageState
  /** Whether the person has Ethereum test networks on (`developer.ethTestnets`). */
  readonly testNetworks: () => boolean
  /** Whether a mainnet receipt can be proven: provisionally, that the person's first node of the chain is on and working (`receipts-provable.ts`). */
  readonly receiptsProvable: () => boolean
  readonly now: () => number
  /** A clock a step of the wall clock cannot move (`performance.now`): the executors measure the grace after a send on it as well as on `now`. */
  readonly monotonic: () => number
  /** Counts a malformed answer against the installed integration behind `principal`. */
  readonly strike?: (principal: string, reason: string) => void
  /** Where the rules are kept. Without it they are kept in memory only. */
  readonly rules?: PaymentRulesStore
  /** Where the lines that tell why a holding was not read go; the console when left out. */
  readonly log?: (message: string) => void
  /** The budget of one read of the Bitcoin a payment can spend, and of one question of what a payment of it can carry, in milliseconds; 15 seconds when left out. */
  readonly bitcoinReadMs?: number
}

const COIN_READ_MS = 15_000
/** The budget of the reads of what the paying address holds, in milliseconds. */
const ETHER_READ_MS = 15_000

/** A fresh address of the person's own for a later step to pay, or the words of why the wallet gave none, such as a wallet that has not started. */
export function refundAddressOf (readers: () => WalletReaders | undefined): NonNullable<RouterPortsDeps['freshBitcoin']> {
  return async (signal) => {
    const held = readers()
    return held === undefined ? { ok: false, reason: 'the wallet is not started' } : await paymentsFreshAddress(held.service, BITCOIN_ASSET.code, 'Bitcoin')(() => undefined, signal)
  }
}

const noProvenRead: RouterPortsDeps['provenRead'] = async () => { throw fail('unavailable', 'no provider can answer this call now') }

export function createPaymentsServices (options: PaymentsOptions): PaymentsServices {
  const routerDeps = (): RouterPortsDeps => {
    const callInternal = options.callInternal()
    if (callInternal === undefined) throw fail('unavailable', 'the standards have not started')
    return { callInternal, provenRead: options.provenRead() ?? noProvenRead, freshBitcoin: refundAddressOf(options.readers) }
  }
  const portsFor = (origin: string): PaymentPorts => createRouterPorts(routerDeps())(origin)
  const nonces = createPlaceLedger(options.monotonic)
  const unresolved = createUnresolvedSends()
  const graces = createGraces(options.now, options.monotonic)
  const takeLegKey = createTakeLegKey({
    portsFor,
    accountName: async () => {
      const readers = options.readers()
      return readers === undefined ? undefined : await mainAccountName(readers.service, 'BTC_0_1')
    }
  })
  const prices = createPrices(options.money, options.bitcoinReadMs ?? COIN_READ_MS)
  const payee = (origin: string): PayeeJudge => payeeJudge((code, signal) => options.money(code, origin, signal))
  const channel = createChannelFacilitators({
    payee,
    entries: options.entries,
    callInternal: options.callInternal,
    strike: options.strike ?? (() => undefined),
    now: options.now,
    receiptsProvable: options.receiptsProvable,
    testNetworks: options.testNetworks,
    price: prices,
    takeLegKey
  })
  const registry = createFacilitatorRegistry({
    entries: options.entries,
    installed: channel,
    sources: [],
    privateSession: options.privateSession
  })
  const payoutClaims = new Set<string>()
  const { broadcastSigned, money } = options
  // Every signed transaction of a payment goes out here: a leg's own, one it sends ahead of its own, and a later step.
  const send: SendSigned = async ({ payer, ...transaction }, signal) => await broadcastSigned()?.({ ...transaction, origin: payer, signal }) ?? 'unsent'
  const source: SourceFor = async (code, payer, signal) => {
    const readers = options.readers()
    const { callInternal } = routerDeps()
    const found = readers === undefined ? null : await payingSource(readers.service, code, async () => await payingAddress(callInternal, code, payer, signal), signal)
    if (found === null) throw new LegError('unavailable', 'the wallet named no address to pay from')
    return found
  }
  const sign: SignOperation = async (...asked) => await signOver(routerDeps().callInternal)(...asked)
  const channelExecutors = new Map<string, LegExecutor>()
  // A leg of an installed facilitator goes on whether or not its row is still there: what is signed is sent and followed, and what needs the page waits for it (`awayOf`).
  const channelExecutorFor = (facilitatorId: string): LegExecutor | undefined => {
    if (originOfFacilitator(facilitatorId) === undefined) return undefined
    const have = channelExecutors.get(facilitatorId)
    if (have !== undefined) return have
    const made = createChannelExecutor({ now: options.now, monotonic: options.monotonic, receiptsProvable: options.receiptsProvable, testNetworks: options.testNetworks, portsFor, send, money, source, sign, nonces, unresolved, claims: payoutClaims, stepsOf: channel.stepsOf, statusOf: channel.statusOf }, facilitatorId)
    const executor: LegExecutor = {
      ...made,
      refund: createLaterStep({
        portsFor,
        send,
        next: async (origin, transaction, keep, details, signal) => ({ kind: 'spend', standard: 'BTC_0_1', ...await channel.nextOf(facilitatorId, origin, transaction, keep, details, signal) }),
        recheck: judgedSince(made)
      })
    }
    channelExecutors.set(facilitatorId, executor)
    return executor
  }
  const awayOf = (facilitatorId: string): AwayIntegration | undefined => {
    const origin = originOfFacilitator(facilitatorId)
    if (origin === undefined) return undefined
    const row = options.entries().find((entry) => entry.id === facilitatorId && entry.type === 'payment')
    return row?.state === 'on' ? undefined : { site: new URL(origin).host, off: row !== undefined }
  }
  const rules = options.rules ?? createPaymentRulesStore({ path: null })
  const ruleSettings = createPaymentRulesSettings({ store: rules, facilitatorIds: registry.rowIds, shielding: registry.shielding })
  // A price the Crypto of a coin gives with an amount is what a fee and a dollar limit are worked out with.
  const feePrices = createFeePrices(options.now)
  const pricing = <M extends Pick<CryptoMoney, 'holdings'>>(made: M | undefined): M | undefined => made === undefined ? undefined : {
    ...made,
    holdings: async (sources: Parameters<CryptoMoney['holdings']>[0], assets: readonly string[]) => {
      const answer = await made.holdings(sources, assets)
      if (answer.ok) for (const held of answer.value.holdings) if (held.usd !== undefined) feePrices.note(held.asset, held.usd)
      return answer
    }
  }
  const holdings = createHoldings({
    testNetworks: options.testNetworks,
    ...(options.log === undefined ? {} : { log: options.log }),
    ethereumPaying: async (origin, network) => await payingBalancesOf({
      chainId: portsFor(origin).eth.chainId,
      money: (code, signal) => pricing(options.money(code, origin, signal)),
      source: async (code, signal) => await source(code, { origin, background: true }, signal)
    }, network, AbortSignal.timeout(ETHER_READ_MS), options.log),
    // The sheet waits for the holdings, the Ethereum routes with them: one budget for the whole read.
    bitcoinSpendable: async (origin) => await readSpendable({
      money: (code, signal) => pricing(options.money(code, origin, signal)),
      speller: (code) => options.readers()?.service.speller(code),
      source: async (code, signal) => await source(code, { origin, background: true }, signal)
    }, BITCOIN_ASSET, AbortSignal.timeout(options.bitcoinReadMs ?? COIN_READ_MS))
  })
  return {
    facilitators: registry.active,
    supportedAssets: registry.supportedAssets,
    holdings: async (origin) => options.privateSession ? [] : await holdings(origin),
    payee,
    most: async (origin, asked, signal) => {
      const limit = AbortSignal.any([AbortSignal.timeout(options.bitcoinReadMs ?? COIN_READ_MS), ...(signal === undefined ? [] : [signal])])
      const money = options.money(asked.asset.code, origin, limit)
      return money === undefined ? undefined : await untilAborted(mostOf(money, asked), limit)
    },
    transferCost: async (origin, asset, to, signal) => (await prices(origin)(asset.code, [{ kind: 'transfer', asset: asset.asset, to, amount: '1' }], signal))?.reserve,
    executorFor: (facilitatorId) => options.privateSession ? undefined : channelExecutorFor(facilitatorId),
    awayOf,
    executorIds: () => new Set([CHANNEL_EXECUTOR_ID]),
    // The leg's own service may be gone: the transaction is followed all the same.
    adoptStep: (step, payer) => { adoptStep(nonces, lineReads(createCryptoPort({ send: async () => 'unsent', money, graces }), followedStep(step, payer)), graces, step) },
    portsFor,
    codeAt: async (origin, address, network, signal) => {
      try {
        return (await portsFor(origin).eth.code(address, signal, network)).length > 0
      } catch {
        return null
      }
    },
    rules: rules.rules,
    ruleContext: feePrices.context,
    priority: registry.priority,
    ruleSettings,
    siteNonces: createSiteNonces(nonces),
    holds: nonces,
    heldSends: () => new Set(unresolved.sends().map((send) => send.txid))
  }
}

/** What only the code that starts the shell knows: the person's setting for test networks, and whether a mainnet receipt can be proven. */
export interface PaymentsEnvironment {
  /** Whether the tab with this web contents id is alive and its page is still on `origin`. */
  readonly tabIsLive: (sender: number, origin: string) => boolean
  readonly testNetworks: () => boolean
  /** Whether a node that proves its answers is on, which a mainnet receipt needs. */
  readonly receiptsProvable: () => boolean
}

let environment: PaymentsEnvironment | undefined
let started: PaymentsServices | undefined
let runner: PaymentRunner | undefined

/** What the person's rules are and how a fee is priced in the ask's unit. With none provided the rules are the ones the person set (`services.rules`, the rules file), fees are priced from the prices the Cryptos gave with what the person holds, and a fee that cannot be priced breaks a max-fee rule. */
export interface PaymentRulesSource {
  readonly rules: () => PaymentRules
  readonly ruleContext: (unit: StoredPayment['unit']) => RuleContext
}

/** The rules the person set, read from the services at each call, and none before they start. */
export const storedRules = (services: () => PaymentsServices | undefined): PaymentRulesSource => ({
  rules: () => services()?.rules() ?? NO_RULES,
  ruleContext: (unit) => services()?.ruleContext(unit) ?? { unit, priceFee: (fee) => fee.amount === 0n ? 0n : undefined }
})

let rulesSource: PaymentRulesSource = storedRules(() => started)

export function providePaymentRules (source: PaymentRulesSource): void {
  rulesSource = source
}

/** The rules of now and how a fee is priced, which a payment sheet judges its routes by. */
export const currentPaymentRules = (): PaymentRulesSource => rulesSource

/** The runner of the payments the person confirmed; undefined before the payments start. */
export const paymentsRunner = (): PaymentRunner | undefined => runner

/** Called once the first window exists: takes up the payments a previous run left. */
export function resumePayments (): void {
  runner?.resume()
}

export const realDelay = async (ms: number, signal: AbortSignal): Promise<void> => await new Promise<void>((resolve) => {
  const done = (): void => {
    clearTimeout(timer)
    signal.removeEventListener('abort', done)
    resolve()
  }
  const timer = setTimeout(done, ms)
  signal.addEventListener('abort', done, { once: true })
})

/** Told once the shell exists. Until then the person has test networks off and no receipt is read through the light client. */
export function providePaymentsEnvironment (provided: PaymentsEnvironment): void {
  environment = provided
}

export const paymentsServices = (): PaymentsServices | undefined => started

/** Who says whether an address can be paid, for a request read before a payment starts; nobody before the payments have. */
export const payeeOf = (origin: string): PayeeJudge => started?.payee(origin) ?? NO_JUDGE

export const paymentsSubsystem: Subsystem = {
  name: 'payments',
  afterReady: (ctx) => {
    const base = createPaymentsServices({
      privateSession: ctx.privateSession,
      entries: () => ctx.integrations?.entries() ?? [],
      callInternal: () => {
        const router: StandardRouter | undefined = ctx.standards?.router
        return router === undefined ? undefined : (...call) => router.callInternal(...call)
      },
      provenRead: () => {
        const router: StandardRouter | undefined = ctx.standards?.router
        return router === undefined ? undefined : createRoutedProvenRead(router)
      },
      broadcastSigned: () => ctx.standards === undefined ? undefined : broadcastSignedOf(ctx),
      money: (code, payer, signal) => ctx.standards === undefined || ctx.integrations === undefined ? undefined : installedCryptosOf(ctx).moneyFor(code, { onBehalfOf: payer, signal }),
      readers: walletReaders,
      triage: () => walletServices()?.triage.state() ?? emptyTriageState(),
      testNetworks: () => environment?.testNetworks() ?? false,
      receiptsProvable: () => devReceiptsProvable() || (environment?.receiptsProvable() ?? false),
      now: Date.now,
      monotonic: () => performance.now(),
      strike: (principal, reason) => { ctx.integrationHost?.lifetime.strike(principal, 'malformed', reason) },
      rules: createPaymentRulesStore({ path: ctx.privateSession ? null : paymentRulesPath(ctx.app.getPath('userData')), renamed: new Map(paymentCarriesOf().map((carry) => [carry.payment, carry.to])), noteProblem: (problem) => { noteProblem({ area: 'payments', ...problem }) } }),
    })
    const services = base
    provideSiteNonces(services.siteNonces)
    const dev = devPaymentsSeam(services)
    if (dev?.rules !== undefined) providePaymentRules(dev.rules)
    // A test build also plans over the fake facilitators, so a payment sheet has routes to rank with no network.
    started = dev === undefined ? services : { ...services, facilitators: (origin) => withDevQuoters(services.facilitators(origin), dev.quoters), supportedAssets: () => { const known = services.supportedAssets(); return [...known, ...dev.assets.filter((extra) => !known.some((have) => sameAsset(have.asset, extra.asset)))] } }
    runner = createPaymentRunner({
      ...(ctx.privateSession ? {} : { dir: join(ctx.app.getPath('userData'), 'payments') }),
      privateSession: ctx.privateSession,
      carries: paymentCarriesOf(),
      executorFor: (facilitatorId) => services.executorFor(facilitatorId) ?? dev?.executorFor(facilitatorId),
      knownExecutors: new Set([...services.executorIds(), ...(dev?.executorIds ?? [])]),
      facilitatorFor: (facilitatorId, origin) => services.facilitators(origin).find((facilitator) => facilitator.id === facilitatorId) ?? dev?.facilitatorFor(facilitatorId),
      rules: () => rulesSource.rules(),
      ruleContext: (unit) => rulesSource.ruleContext(unit),
      // The prices come with what the person holds.
      readPrices: async (origin) => { await services.holdings(origin) },
      ...services.holds === undefined ? {} : { holds: services.holds },
      tabIsLive: (sender, origin) => environment?.tabIsLive(sender, origin) ?? false,
      heldSends: services.heldSends,
      now: Date.now,
      delay: realDelay,
      awayOf: services.awayOf,
      adoptStep: services.adoptStep,
      readBack: (code, raw) => { signedBytesOf(ctx).readBack(code, raw) },
      noteProblem: (problem) => { noteProblem({ area: 'payments', ...problem }) },
      ...(dev?.pollMs === undefined ? {} : { pollMs: dev.pollMs })
    })
    const made = runner
    dev?.attach(made)
    providePaymentsFeed({
      view: made.view,
      askAgain: made.askAgain,
      dismiss: made.dismiss,
      letGo: made.letGo,
      setAside: made.setAside,
      stuckOf: (facilitatorId) => {
        const problem = made.problems().find((entry) => entry.facilitator === facilitatorId)
        return problem === undefined ? undefined : { reason: `a payment is stuck: ${reasonWords(problem.reason)}`, since: problem.since }
      }
    }, made.onChange)
    registerStuckPayments(ownConditionsOf(ctx), paymentsFeed)
  }
}

/** The rules as the Integrations page reaches them: the services are read at each call, because the page starts before they do. */
export const livePaymentRules: PaymentRulesSettings = {
  unread: () => started?.ruleSettings.unread() ?? { whole: false, canSetAside: false, copied: false, aside: [], kept: { ethereum: 0, 'bitcoin-onchain': 0, lightning: 0 } },
  rules: () => started?.ruleSettings.rules() ?? NO_RULES,
  shielding: () => started?.ruleSettings.shielding() ?? [],
  set: (paymentType, kind, rule, replacing) => started?.ruleSettings.set(paymentType, kind, rule, replacing) ?? 'not-saved',
  replaces: (paymentType, kind, clearing) => started?.ruleSettings.replaces(paymentType, kind, clearing) ?? { rules: 0, typeKept: false },
  setAside: () => started?.ruleSettings.setAside() ?? { ok: false, reason: 'not-blocked' }
}
