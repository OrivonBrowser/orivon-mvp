// Test builds only: facilitators and executors that run a payment through the runner with no network. The signature is real (it goes through
// the wallet and its confirmation sheet, on the paying tab or over the wallet's activity page); nothing is sent, and the chain's answers are
// counted. A spec starts a payment with `__orivonDevPayments.begin`. Gated on the compiled-in flag of the developer grant, so an ordinary
// build carries none of it and an environment variable alone does nothing.
import { createHash } from 'node:crypto'
import { bytesToHex } from '@noble/hashes/utils.js'
import type { Facilitator } from '../../payments/facilitator.js'
import { NO_RULES } from '../../payments/rules.js'
import type { PaymentRules } from '../../payments/rules.js'
import { LIGHTNING } from '../../payments/facilitators/boltz.js'
import { PAYMENT_TYPES, sameAsset } from '../../payments/types.js'
import type { AssetRef, Leg, SupportedAsset } from '../../payments/types.js'
import type { PaymentsView } from '../wallet/wallet-popover-view.js'
import type { LegExecutor, LegState } from './executors/executor.js'
import { LegError } from './executors/executor.js'
import type { PaymentPorts } from './executors/direct-transfer.js'
import type { PaymentRulesSource, PaymentsServices } from './payments-subsystem.js'
import { confirmedPayment } from './runner.js'
import type { PaymentRunner, Problem } from './runner.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** Whether this is a test build, which carries the seam: an ordinary build holds nothing for it. */
export const devSeamEnabled = SEAM_ENABLED

/** In a test build, `ORIVON_TEST_PAYMENTS_RECEIPTS=provable` counts receipts as provable although the light client is off, so a payment reaches its signature with no mainnet to prove a receipt against. */
export const devReceiptsProvable = (): boolean => SEAM_ENABLED && process.env['ORIVON_TEST_PAYMENTS_RECEIPTS'] === 'provable'

export const FAKE_ID = 'dev-fake'
/** The same executor, whose last leg locks its funds and ends in `refund-pending` once confirmed. */
export const FAKE_LOCK_ID = 'dev-fake-lock'
/** A facilitator whose swaps hold the person's funds: the rows it makes are the ones a rule against custody dims. */
export const FAKE_CUSTODIAL_ID = 'dev-fake-custodial'
/** A facilitator that pays a Lightning invoice from Ether and ends with `DEV_LIGHTNING_PREIMAGE`, the proof of an invoice whose payment hash is that preimage's. */
export const FAKE_LIGHTNING_ID = 'dev-fake-lightning'
export const DEV_LIGHTNING_PREIMAGE = 'ab'.repeat(32)
/** An executor whose one leg is a Bitcoin send that was tried and that no node ever shows: the state a person dismisses with two presses. */
export const FAKE_STUCK_ID = 'dev-fake-stuck'
const PAYEE = '0x2222222222222222222222222222222222222222'
const CONFIRMATIONS = 2

export interface DevPaymentPlan {
  readonly origin: string
  /** The web contents id of the tab that pays. */
  readonly sender: number
  readonly legs: 1 | 2
  /** The payment is one leg, a Bitcoin send that stays tried and that no node shows. */
  readonly stuck?: true
  /** The last leg locks funds and ends in `refund-pending`. */
  readonly lockLast?: boolean
}

export interface DevPayments {
  readonly begin: (plan: DevPaymentPlan) => { readonly ok: boolean, readonly id?: string, readonly reason?: string }
  readonly view: () => PaymentsView
  readonly problems: () => readonly Problem[]
  readonly askAgain: (id: string) => boolean
  readonly dismiss: (id: string) => boolean
  /** Sets a file the runner names (`payments-file`, `swaps-file`) aside, as the person's second press does. */
  readonly setAside: (id: string) => boolean
  readonly resume: () => void
  /** Takes the next refund key index of the file of Lightning swaps, as a Lightning swap does when it is begun: the real file is written, with what it keeps unread. */
  readonly takeRefundIndex: () => number
  /** How each payment begun in this run ended. */
  readonly outcomes: Array<{ readonly id: string, readonly outcome: 'paid' | 'failed' }>
}

declare global {
  // Undefined except inside a process the seam was installed in.
  var __orivonDevPayments: DevPayments | undefined
}

export interface DevPaymentsSeam {
  readonly executorFor: (facilitatorId: string) => LegExecutor | undefined
  readonly executorIds: readonly string[]
  readonly facilitatorFor: (facilitatorId: string) => Facilitator | undefined
  /** The fake facilitators a payment sheet is planned over, after the built-in ones. */
  readonly quoters: readonly Facilitator[]
  readonly assets: readonly SupportedAsset[]
  /** The rules a spec sets through `ORIVON_TEST_PAYMENT_RULES`, if it does. */
  readonly rules: PaymentRulesSource | undefined
  readonly pollMs: number | undefined
  readonly attach: (runner: PaymentRunner) => void
}

const ETH = { code: 'ETH_0_1', asset: 'ETH' } as const
const USDC = { code: 'ETH_0_1', asset: 'USDC' } as const
/** The coin a route of two steps passes through. */
const DAI = { code: 'ETH_0_1', asset: 'DAI' } as const
const FEE = { asset: ETH, amount: 0n } as const
/** What a fake swap asks, so the rows differ in what they cost. */
const SWAP_FEE = { asset: ETH, amount: 400_000_000_000_000n } as const
const CUSTODIAL_FEE = { asset: ETH, amount: 100_000_000_000_000n } as const
const isDevAsset = (asset: AssetRef): boolean => sameAsset(asset, ETH) || sameAsset(asset, USDC) || sameAsset(asset, DAI)

function legOf (at: number, last: boolean, facilitator: string): Leg {
  const swap = !last
  return {
    from: swap ? ETH : USDC,
    to: USDC,
    mechanism: swap ? 'swap' : 'transfer',
    input: swap ? 1_000_000_000_000_000n : 25_000_000n,
    output: 25_000_000n,
    fee: FEE,
    expiresAt: Date.now() + 3_600_000,
    duration: { expected: 60, worst: 600 },
    custody: 'none',
    ifItFails: 'nothing is lost',
    facilitator,
    provider: 'https://dev-fake.invalid',
    score: 'not-rated',
    inputs: { custody: 'none', timelockBlocks: at === 0 && last && facilitator !== FAKE_STUCK_ID ? 24 : null, whoCanStop: ['you'] }
  }
}

function executorOf (id: string, locks: boolean, portsFor: (origin: string) => PaymentPorts, preimage?: string): LegExecutor {
  const sign = async (origin: string, payer: Parameters<PaymentPorts['sign']['ethereum']>[1], signal: AbortSignal): Promise<{ from: string, raw: Uint8Array }> => {
    const { eth, sign: signer } = portsFor(origin)
    const from = await eth.address(payer, signal)
    const raw = await signer.ethereum({ from, to: PAYEE, value: '0x2386f26fc10000', nonce: 0, gas: 21_000, maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00', chainId: 1 }, payer, signal)
    return { from, raw }
  }
  return {
    id,
    async start (input, signal) {
      const { origin } = input.payer
      const { from, raw } = await sign(origin, input.payer, signal)
      return {
        executor: id,
        phase: 'signed',
        network: 'ethereum',
        payer: origin,
        chainId: 1,
        from,
        nonce: 0,
        signedHex: bytesToHex(raw),
        txid: `0x${createHash('sha256').update(raw).digest('hex')}`,
        expected: { kind: 'ether', to: PAYEE, amount: input.leg.output.toString() },
        signedAt: Date.now()
      }
    },
    advance (state: LegState): Promise<LegState> {
      switch (state.phase) {
        case 'signed': return Promise.resolve({ ...state, phase: 'broadcast', broadcastAt: Date.now() })
        case 'broadcast': return Promise.resolve({ ...state, phase: 'confirming', confirmations: { have: 0, need: CONFIRMATIONS } })
        case 'confirming': {
          const have = (state.confirmations?.have ?? 0) + 1
          if (have < CONFIRMATIONS) return Promise.resolve({ ...state, confirmations: { have, need: CONFIRMATIONS } })
          return Promise.resolve(locks ? { ...state, phase: 'refund-pending', refundAfterBlock: 870_123 } : { ...state, phase: 'done', delivered: state.expected.amount, confirmations: { have, need: CONFIRMATIONS }, ...(preimage === undefined ? {} : { preimage }) })
        }
        default: return Promise.resolve(state)
      }
    },
    adopt: () => {},
    async refund (state, payer, signal) {
      if (!locks) throw new LegError('refused', 'this leg locks nothing')
      await sign(state.payer, payer, signal)
      return { ...state, phase: 'refunded' }
    }
  }
}

/** The executor as a Bitcoin send that is tried at once and never shown by a node: it stays where it is until the person dismisses it. */
function stuckOf (inner: LegExecutor): LegExecutor {
  return {
    ...inner,
    async start (input, signal) {
      const state = await inner.start(input, signal)
      return { ...state, network: 'bitcoin', txid: state.txid.slice(2), expected: { kind: 'bitcoin', to: PAYEE, amount: input.leg.output.toString() }, broadcastAt: Date.now() }
    },
    advance: (state) => Promise.resolve(state)
  }
}

function lightningFacilitator (): Facilitator {
  return {
    id: FAKE_LIGHTNING_ID,
    origin: 'https://dev-fake.invalid',
    mechanisms: ['lightning'],
    serves: (from, to) => sameAsset(from, ETH) && sameAsset(to, LIGHTNING),
    quote: async (request) => [{ from: request.from, to: request.to, mechanism: 'lightning', input: 1_000_000_000_000_000n, output: request.amount, fee: SWAP_FEE, expiresAt: Date.now() + 3_600_000, duration: { expected: 60, worst: 600 }, custody: 'none', whoCanStop: ['you'], ifItFails: 'nothing is lost' }],
    // The real leg's target is the swap's lockup address; the invoice is the leg's destination, and is far longer than a stored target may be.
    prepare: async (leg) => ({ input: leg.input, output: leg.output, fee: leg.fee, target: 'dev-fake-lightning-lockup' })
  }
}

function facilitatorOf (id: string): Facilitator {
  if (id === FAKE_LIGHTNING_ID) return lightningFacilitator()
  const custodial = id === FAKE_CUSTODIAL_ID
  return {
    id,
    origin: 'https://dev-fake.invalid',
    mechanisms: custodial ? ['swap'] : ['transfer', 'swap'],
    serves: (from, to) => isDevAsset(from) && isDevAsset(to) && !(custodial && sameAsset(from, to)),
    quote: async (request) => {
      const swap = !sameAsset(request.from, request.to)
      return [{ from: request.from, to: request.to, mechanism: swap ? 'swap' : 'transfer', input: request.amount, output: request.amount, fee: swap ? (custodial ? CUSTODIAL_FEE : SWAP_FEE) : FEE, expiresAt: Date.now() + 3_600_000, duration: { expected: swap ? 60 : 30, worst: 600 }, custody: custodial ? 'custodial' : 'none', whoCanStop: custodial ? ['provider'] : ['you'], ifItFails: 'nothing is lost' }]
    },
    prepare: async (leg, details) => ({ input: leg.input, output: leg.output, fee: leg.fee, target: details.destination })
  }
}

/** The rules a test sets: per kind of funds, the list `ORIVON_TEST_PAYMENT_RULES` names. Fees are priced only when they are zero, as with no price source. */
function rulesFromEnv (): PaymentRulesSource | undefined {
  const text = process.env['ORIVON_TEST_PAYMENT_RULES']
  if (text === undefined || text === '') return undefined
  const given = JSON.parse(text) as Partial<PaymentRules>
  const rules = Object.fromEntries(PAYMENT_TYPES.map((type) => [type, given[type] ?? NO_RULES[type]])) as unknown as PaymentRules
  return { rules: () => rules, ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount === 0n ? 0n : undefined }) }
}

/** The facilitators a test build plans over: the fake ones stand where the browser's own do, after those and before any row the person installed, so an installed route ranks after them as it does after the real ones. */
export function withDevQuoters (own: readonly Facilitator[], quoters: readonly Facilitator[]): readonly Facilitator[] {
  const installed = own.findIndex((facilitator) => !facilitator.id.startsWith('builtin:'))
  return installed === -1 ? [...own, ...quoters] : [...own.slice(0, installed), ...quoters, ...own.slice(installed)]
}

/** The fake facilitators and executors and the hook that starts a payment over them, in a build that carries the seam; undefined in an ordinary build. */
export function devPaymentsSeam (services: Pick<PaymentsServices, 'portsFor' | 'takeRefundIndex'>): DevPaymentsSeam | undefined {
  if (!SEAM_ENABLED) return undefined
  const plain = executorOf(FAKE_ID, false, services.portsFor)
  const locking = executorOf(FAKE_LOCK_ID, true, services.portsFor)
  const custodial = executorOf(FAKE_CUSTODIAL_ID, false, services.portsFor)
  const lightning = executorOf(FAKE_LIGHTNING_ID, false, services.portsFor, DEV_LIGHTNING_PREIMAGE)
  const stuck = stuckOf(executorOf(FAKE_STUCK_ID, false, services.portsFor))
  const poll = Number(process.env['ORIVON_TEST_PAYMENTS_POLL_MS'])
  return {
    executorFor: (id) => id === FAKE_ID ? plain : id === FAKE_LOCK_ID ? locking : id === FAKE_CUSTODIAL_ID ? custodial : id === FAKE_LIGHTNING_ID ? lightning : id === FAKE_STUCK_ID ? stuck : undefined,
    executorIds: [FAKE_ID, FAKE_LOCK_ID, FAKE_CUSTODIAL_ID, FAKE_LIGHTNING_ID, FAKE_STUCK_ID],
    facilitatorFor: (id) => id === FAKE_ID || id === FAKE_LOCK_ID || id === FAKE_CUSTODIAL_ID || id === FAKE_LIGHTNING_ID || id === FAKE_STUCK_ID ? facilitatorOf(id) : undefined,
    quoters: [facilitatorOf(FAKE_ID), facilitatorOf(FAKE_CUSTODIAL_ID), facilitatorOf(FAKE_LIGHTNING_ID)],
    assets: [{ asset: ETH, decimals: 18 }, { asset: USDC, decimals: 6 }, { asset: DAI, decimals: 18 }],
    rules: rulesFromEnv(),
    pollMs: Number.isFinite(poll) && poll > 0 ? poll : undefined,
    attach: (runner) => {
      const outcomes: DevPayments['outcomes'] = []
      globalThis.__orivonDevPayments = {
        outcomes,
        view: runner.view,
        problems: runner.problems,
        askAgain: runner.askAgain,
        dismiss: runner.dismiss,
        setAside: runner.setAside,
        resume: runner.resume,
        takeRefundIndex: services.takeRefundIndex ?? (() => { throw new Error('this build has no way to take a refund index') }),
        begin: (plan) => {
          const ids = plan.stuck === true ? [FAKE_STUCK_ID] : plan.legs === 2 ? [FAKE_ID, plan.lockLast === true ? FAKE_LOCK_ID : FAKE_ID] : [plan.lockLast === true ? FAKE_LOCK_ID : FAKE_ID]
          const legs = ids.map((facilitator, at) => legOf(at, at === ids.length - 1, facilitator))
          const first = legs[0] as Leg
          const begun = runner.begin(confirmedPayment({
            payer: { origin: plan.origin, sender: plan.sender },
            legs,
            details: legs.map(() => ({ destination: PAYEE })),
            first: { input: first.input, output: first.output, fee: first.fee, target: PAYEE },
            unit: { symbol: 'USD', decimals: 2 },
            amount: '25.00',
            waived: []
          }))
          if (!begun.ok) return { ok: false, reason: begun.reason }
          begun.outcome.then((outcome) => { outcomes.push({ id: begun.id, outcome }) }).catch((error: unknown) => { console.error('[payments] a fake payment\'s outcome could not be kept:', error) })
          return { ok: true, id: begun.id }
        }
      }
    }
  }
}

