// Starts the payment side of the main process: the facilitators the person has on, what the person holds, and the executors that run a
// confirmed leg. Nothing here shows a sheet or answers a page; the services are read by what does (the payment sheet and the runner),
// and everything they reach the world through is the payments principal's, made on behalf of the paying site. A private session
// holds none of it: no facilitator, no holdings and no executor, so there is no route.

import { join } from 'node:path'
import { fail } from '../../broker/errors.js'
import { PAYMENTS_PRINCIPAL } from '../../broker/policy/principal.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { EthereumNetwork } from '../../payments/assets.js'
import type { Facilitator } from '../../payments/facilitator.js'
import { BOLTZ_FACILITATOR_ID } from '../../payments/facilitators/boltz.js'
import type { AskFreshRefund, BoltzNetwork } from '../../payments/facilitators/boltz.js'
import { DIRECT_TRANSFER_ID } from '../../payments/facilitators/direct-transfer.js'
import { NO_RULES } from '../../payments/rules.js'
import type { PaymentRules, RuleContext } from '../../payments/rules.js'
import { THORCHAIN_ID } from '../../payments/facilitators/thorchain.js'
import { UNISWAP_ID } from '../../payments/facilitators/uniswap.js'
import { sameAsset } from '../../payments/types.js'
import type { Holding, SupportedAsset } from '../../payments/types.js'
import { emptyTriageState } from '../../wallet/address-groups.js'
import type { TriageState } from '../../wallet/address-groups.js'
import type { Subsystem } from '../registry.js'
import { createRoutedProvenRead } from '../standards/routed-proven-read.js'
import type { StandardRouter } from '../standards/standard-router.js'
import { paymentsBitcoinAddresses, paymentsFreshBitcoin, paymentsSpendableBitcoin } from '../wallet/bitcoin-own-coins.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { paymentsTestNetwork } from '../verifier/test-seam.js'
import { ownConditionsOf } from '../integrations/own-conditions.js'
import { paymentsFeed, providePaymentsFeed } from '../wallet/payments-feed.js'
import { registerStuckPayments } from './stuck-conditions.js'
import { walletReaders } from '../wallet/wallet-readers.js'
import type { WalletReaders } from '../wallet/wallet-readers.js'
import { provideSiteNonces } from '../wallet/site-nonces.js'
import type { SiteNonces } from '../wallet/site-nonces.js'
import { walletServices } from '../wallet/wallet-subsystem.js'
import { boltzSource } from './boltz-source.js'
import { directTransferSource } from './direct-transfer-source.js'
import { createBoltzExecutor } from './executors/boltz.js'
import type { BoltzPorts } from './executors/boltz-ports.js'
import { createBoltzPorts, createRouterBoltzClient } from './executors/boltz-router-ports.js'
import { createDirectTransferExecutor } from './executors/direct-transfer.js'
import { CHANNEL_EXECUTOR_ID, createChannelExecutor } from './executors/facilitator-channel.js'
import type { PaymentPorts } from './executors/direct-transfer.js'
import type { LegExecutor } from './executors/executor.js'
import { createNonceLedger } from './executors/nonce-ledger.js'
import type { NonceLedger } from './executors/nonce-ledger.js'
import { createThorchainExecutor } from './executors/thorchain.js'
import { createUnresolvedSends } from './executors/unresolved-sends.js'
import type { ThorchainPorts } from './executors/thorchain-ports.js'
import { createThorchainPorts } from './executors/thorchain-router-ports.js'
import type { RouterPortsDeps } from './executors/router-ports.js'
import { createUniswapExecutor } from './executors/uniswap.js'
import type { UniswapPorts } from './executors/uniswap.js'
import { createCallPort } from './executors/uniswap-ports.js'
import { createChannelFacilitators } from './channel-facilitators.js'
import { createFacilitatorRegistry } from './facilitator-registry.js'
import { createHoldings, firstHoldingsAccount, mainAccountName, payingBalancesOf } from './holdings.js'
import { devPaymentsSeam, devReceiptsProvable, devSeamEnabled, withDevQuoters } from './dev-fake-executor.js'
import type { StoredPayment } from './in-progress-model.js'
import { createPaymentRunner } from './runner.js'
import type { PaymentRunner, SwapsFile } from './runner.js'
import { reasonWords } from './payments-view.js'
import { createSiteNonces } from './site-nonces.js'
import { openSwapStore } from './swap-store.js'
import { createPaymentRulesSettings } from './payment-rules-settings.js'
import type { PaymentRulesSettings } from './payment-rules-settings.js'
import { createPaymentRulesStore, paymentRulesPath } from './payment-rules-store.js'
import { paymentCarriesOf } from '../install/integration-install-subsystem.js'
import type { PaymentRulesStore } from './payment-rules-store.js'
import { thorchainSource } from './thorchain-source.js'
import { uniswapSource } from './uniswap-source.js'

export interface PaymentsServices {
  /** The facilitators of the rows that are on, in the person's order, for the site at `origin`. None in a private session. */
  readonly facilitators: (origin: string) => readonly Facilitator[]
  /** What the planner may ask quotes for. */
  readonly supportedAssets: () => readonly SupportedAsset[]
  /** What the person holds, read as the payments principal on behalf of the site at `origin`. */
  readonly holdings: (origin: string) => Promise<readonly Holding[]>
  /** The executor of the legs of a facilitator, or undefined for one that has none. */
  readonly executorFor: (facilitatorId: string) => LegExecutor | undefined
  /** The ids of the executors a stored leg may name. */
  readonly executorIds: () => ReadonlySet<string>
  /** The ports of the executors for the site at `origin`. */
  readonly portsFor: (origin: string) => PaymentPorts
  /** Whether `address` holds code on `network`, proven by the light client and read from that network's own servers; null when it cannot be read. Carries the address and the network alone. */
  readonly codeAt: (origin: string, address: string, network: EthereumNetwork, signal: AbortSignal) => Promise<boolean | null>
  /** The rules the person set per payment type: what a ranking judges a route by. */
  readonly rules: () => PaymentRules
  /** The person's order of facilitators, most preferred first: what a ranking prefers a route by. */
  readonly priority: () => readonly string[]
  /** What the Integrations page reads and changes of the rules. */
  readonly ruleSettings: PaymentRulesSettings
  /** How a site's own Ethereum transaction takes its nonce after the payments of its address: the one nonce ledger the executors share. */
  readonly siteNonces: SiteNonces
  /** The file of Lightning swaps: why it cannot be read now, how many of its records are kept unread, and the copies of it that were set aside. */
  readonly swapsFile: SwapsFile
  /** Takes the next refund key index of the file of Lightning swaps, which rewrites the file. Only a test build has it, for its seam to have the real file written. */
  readonly takeRefundIndex?: () => number
  /** What the nonce ledger the Ethereum executors share knows of the transactions that hold an address, for the runner's panel and its Dismiss. */
  readonly holds?: Pick<NonceLedger, 'holdOn' | 'letGo'>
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
  /** `<userData>/payments`, where the swaps made at Boltz are kept; left out, they are kept in memory only. */
  readonly dir?: string
  /** `regtest` only while a test build runs the payments on a regtest network (`paymentsTestNetwork`). */
  readonly boltzNetwork?: BoltzNetwork
  /** Where the lines that tell why a holding was not read go; the console when left out. */
  readonly log?: (message: string) => void
  /** The budget of one read of the Bitcoin a payment can spend, and of each node call in it, in milliseconds; 15 seconds when left out. */
  readonly bitcoinReadMs?: number
}

const COIN_READ_MS = 15_000
/** The budget of the reads of what the paying address holds, in milliseconds. */
const ETHER_READ_MS = 15_000

/** The fresh address of the person's own that a swap's refund asks for when it falls due, or the words of why the wallet gave none, such as a wallet that has not started. */
export function refundAddressOf (readers: () => WalletReaders | undefined): AskFreshRefund {
  return async (accept, signal) => {
    const held = readers()
    return held === undefined ? { ok: false, reason: 'the wallet is not started' } : await paymentsFreshBitcoin(held.service)(accept, signal)
  }
}

const noProvenRead: RouterPortsDeps['provenRead'] = async () => { throw fail('unavailable', 'no provider can answer this call now') }

export function createPaymentsServices (options: PaymentsOptions): PaymentsServices {
  const routerDeps = (): RouterPortsDeps => {
    const callInternal = options.callInternal()
    if (callInternal === undefined) throw fail('unavailable', 'the standards have not started')
    const readers = options.readers()
    const ownBitcoinAddresses = async (receive: string): Promise<readonly string[]> => readers === undefined ? [receive] : await paymentsBitcoinAddresses(readers.service)(receive)
    return { callInternal, provenRead: options.provenRead() ?? noProvenRead, ownBitcoinAddresses }
  }
  const portsFor = (origin: string): ThorchainPorts => createThorchainPorts(routerDeps())(origin)
  const boltzPortsFor = (origin: string): BoltzPorts => createBoltzPorts(routerDeps())(origin)
  const boltzSwaps = openSwapStore({ ...(options.dir === undefined ? {} : { dir: options.dir }), now: options.now, noteProblem: (problem) => { noteProblem({ area: 'payments', ...problem }) } })
  const boltz = {
    now: options.now,
    network: options.boltzNetwork ?? 'mainnet',
    swaps: boltzSwaps,
    portsFor: boltzPortsFor,
    clientFor: (origin: string) => createRouterBoltzClient(() => routerDeps().callInternal, origin),
    accountName: async (): Promise<string | undefined> => {
      const readers = options.readers()
      return readers === undefined ? undefined : await mainAccountName(readers.service, 'BTC_0_1')
    }
  }
  const refundAddress = refundAddressOf(options.readers)
  const nonces = createNonceLedger(options.monotonic)
  const unresolved = createUnresolvedSends()
  const direct = { now: options.now, monotonic: options.monotonic, testNetworks: options.testNetworks, receiptsProvable: options.receiptsProvable, portsFor, nonces, unresolved }
  const swaps = {
    now: options.now,
    monotonic: options.monotonic,
    nonces,
    receiptsProvable: options.receiptsProvable,
    portsFor: (origin: string): UniswapPorts => ({ ...portsFor(origin), call: createCallPort(options.provenRead() ?? noProvenRead, origin) })
  }
  const channel = createChannelFacilitators({ entries: options.entries, callInternal: options.callInternal, strike: options.strike ?? (() => undefined), now: options.now, receiptsProvable: options.receiptsProvable, ethereumFees: async (origin, signal) => await portsFor(origin).eth.fees(signal ?? new AbortController().signal).catch((): null => null) })
  const registry = createFacilitatorRegistry({
    entries: options.entries,
    installed: channel,
    sources: [directTransferSource(direct), uniswapSource(swaps), thorchainSource({ now: options.now, receiptsProvable: options.receiptsProvable, portsFor }), boltzSource(boltz)],
    privateSession: options.privateSession
  })
  const executors = new Map<string, LegExecutor>([
    [DIRECT_TRANSFER_ID, createDirectTransferExecutor(direct)],
    [UNISWAP_ID, createUniswapExecutor(swaps)],
    [BOLTZ_FACILITATOR_ID, createBoltzExecutor({ now: options.now, monotonic: options.monotonic, network: boltz.network, swaps: boltzSwaps, portsFor: boltzPortsFor, refundAddress, unresolved })],
    [THORCHAIN_ID, createThorchainExecutor({ now: options.now, monotonic: options.monotonic, receiptsProvable: options.receiptsProvable, portsFor, nonces, unresolved })]
  ])
  const payoutClaims = new Set<string>()
  const channelExecutors = new Map<string, LegExecutor>()
  const channelExecutorFor = (facilitatorId: string): LegExecutor | undefined => {
    if (!channel.isInstalled(facilitatorId)) return undefined
    const have = channelExecutors.get(facilitatorId)
    if (have !== undefined) return have
    const made = createChannelExecutor({ now: options.now, monotonic: options.monotonic, receiptsProvable: options.receiptsProvable, portsFor, nonces, claims: payoutClaims, stepsOf: channel.stepsOf, statusOf: channel.statusOf }, facilitatorId)
    channelExecutors.set(facilitatorId, made)
    return made
  }
  const rules = options.rules ?? createPaymentRulesStore({ path: null })
  const ruleSettings = createPaymentRulesSettings({ store: rules, facilitatorIds: registry.rowIds, shielding: registry.shielding })
  const holdings = createHoldings({
    balances: () => walletReaders()?.balances,
    account: async () => {
      const readers = options.readers()
      return readers === undefined ? undefined : await firstHoldingsAccount(readers.service)
    },
    triage: options.triage,
    testNetworks: options.testNetworks,
    ...(options.log === undefined ? {} : { log: options.log }),
    ethereumPaying: async (origin, network) => await payingBalancesOf(portsFor(origin).eth, origin, network, AbortSignal.timeout(ETHER_READ_MS), options.log),
    bitcoinSpendable: async (origin) => {
      const readers = options.readers()
      const callInternal = options.callInternal()
      if (readers === undefined || callInternal === undefined) return undefined
      // The sheet waits for the holdings, the Ethereum routes with them: one budget for the whole read, and each call is bounded as well. A refund address
      // that the budget ran out before is read as holding nothing, and the paying address and its change address, which are read first, must be read.
      const budgetMs = options.bitcoinReadMs ?? COIN_READ_MS
      return await paymentsSpendableBitcoin(readers.service, (paying) => {
        const whole = AbortSignal.timeout(budgetMs)
        return async (fn, args) => await callInternal(PAYMENTS_PRINCIPAL, 'BTC_NET_0_1_READONLY', fn, args, { onBehalfOf: paying, signal: AbortSignal.any([AbortSignal.timeout(budgetMs), whole]) })
      })(origin)
    }
  })
  return {
    facilitators: registry.active,
    supportedAssets: registry.supportedAssets,
    holdings: async (origin) => options.privateSession ? [] : await holdings(origin),
    executorFor: (facilitatorId) => options.privateSession ? undefined : executors.get(facilitatorId) ?? channelExecutorFor(facilitatorId),
    executorIds: () => new Set([...executors.values()].map((executor) => executor.id).concat(CHANNEL_EXECUTOR_ID)),
    portsFor,
    codeAt: async (origin, address, network, signal) => {
      try {
        return (await portsFor(origin).code(address, signal, network)).length > 0
      } catch {
        return null
      }
    },
    rules: rules.rules,
    priority: registry.priority,
    ruleSettings,
    siteNonces: createSiteNonces(nonces, { reads: (origin) => portsFor(origin).eth }),
    swapsFile: { blocked: boltzSwaps.blocked, kept: boltzSwaps.kept, aside: boltzSwaps.aside, canSetAside: boltzSwaps.canSetAside, setAside: boltzSwaps.setAside },
    ...(devSeamEnabled ? { takeRefundIndex: boltzSwaps.takeIndex } : {}),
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

/** What the person's rules are and how a fee is priced in the ask's unit. With none provided the rules are the ones the person set (`services.rules`, the rules file), and a fee that cannot be priced breaks a max-fee rule. */
export interface PaymentRulesSource {
  readonly rules: () => PaymentRules
  readonly ruleContext: (unit: StoredPayment['unit']) => RuleContext
}

/** The rules the person set, read from the services at each call, and none before they start. */
export const storedRules = (services: () => PaymentsServices | undefined): PaymentRulesSource => ({
  rules: () => services()?.rules() ?? NO_RULES,
  ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount === 0n ? 0n : undefined })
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

const realDelay = async (ms: number, signal: AbortSignal): Promise<void> => await new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, ms)
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
})

/** Told once the shell exists. Until then the person has test networks off and no receipt is read through the light client. */
export function providePaymentsEnvironment (provided: PaymentsEnvironment): void {
  environment = provided
}

export const paymentsServices = (): PaymentsServices | undefined => started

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
      readers: walletReaders,
      triage: () => walletServices()?.triage.state() ?? emptyTriageState(),
      testNetworks: () => environment?.testNetworks() ?? false,
      receiptsProvable: () => devReceiptsProvable() || (environment?.receiptsProvable() ?? false),
      now: Date.now,
      monotonic: () => performance.now(),
      strike: (principal, reason) => { ctx.integrationHost?.lifetime.strike(principal, 'malformed', reason) },
      rules: createPaymentRulesStore({ path: ctx.privateSession ? null : paymentRulesPath(ctx.app.getPath('userData')), renamed: new Map(paymentCarriesOf().map((carry) => [carry.payment, carry.to])), noteProblem: (problem) => { noteProblem({ area: 'payments', ...problem }) } }),
      ...(ctx.privateSession ? {} : { dir: join(ctx.app.getPath('userData'), 'payments') }),
      boltzNetwork: paymentsTestNetwork() ?? 'mainnet'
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
      ...services.holds === undefined ? {} : { holds: services.holds },
      tabIsLive: (sender, origin) => environment?.tabIsLive(sender, origin) ?? false,
      heldSends: services.heldSends,
      now: Date.now,
      delay: realDelay,
      swapsFile: services.swapsFile,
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
