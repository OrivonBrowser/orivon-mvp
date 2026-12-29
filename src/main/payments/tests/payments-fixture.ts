// What the tests of the in-progress store and the runner share: a leg, a payment, and executors that run on counted fakes.
import type { Facilitator } from '../../../payments/facilitator.js'
import type { Leg } from '../../../payments/types.js'
import type { ConfirmedLeg, LegExecutor, LegState } from '../executors/executor.js'
import { LegError } from '../executors/executor.js'
import type { StoredLeg, StoredPayment } from '../in-progress-model.js'
import { confirmedPayment } from '../runner.js'
import type { ConfirmedPayment, PaymentPlan } from '../runner.js'

export const SITE = 'https://shop.eth'
export const PAYEE = '0x2222222222222222222222222222222222222222'
export const OWN = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
export const NOW = 1_800_000_000_000
const ETH = { code: 'ETH_0_1', asset: 'ETH' }
const USDC = { code: 'ETH_0_1', asset: 'USDC' }

export function legOf (last: boolean, facilitator = 'fake', over: Partial<Leg> = {}): Leg {
  return {
    from: last ? USDC : ETH,
    to: USDC,
    mechanism: last ? 'transfer' : 'swap',
    input: last ? 25_000_000n : 1_000_000_000_000_000n,
    output: 25_000_000n,
    fee: { asset: ETH, amount: 10n },
    expiresAt: NOW + 3_600_000,
    duration: { expected: 60, worst: 600 },
    custody: 'none',
    ifItFails: 'nothing is lost',
    facilitator,
    provider: 'https://fake.example',
    score: 'not-rated',
    inputs: { custody: over.custody ?? 'none', timelockBlocks: null, whoCanStop: ['you'] },
    ...over
  }
}

export function planOf (legs: readonly Leg[], over: Partial<PaymentPlan> = {}): ConfirmedPayment {
  const first = legs[0] as Leg
  return confirmedPayment({
    payer: { origin: SITE, sender: 7 },
    legs,
    details: legs.map((_, at) => ({ destination: at === legs.length - 1 ? PAYEE : OWN })),
    first: { input: first.input, output: first.output, fee: first.fee, target: PAYEE },
    unit: { symbol: 'USD', decimals: 2 },
    amount: '25.00',
    waived: [],
    ...over
  })
}

export function heldOf (over: Partial<LegState> = {}): LegState {
  return {
    executor: 'fake',
    phase: 'signed',
    network: 'ethereum',
    payer: SITE,
    chainId: 1,
    from: OWN,
    nonce: 3,
    signedHex: '02f8aa',
    txid: `0x${'ab'.repeat(32)}`,
    expected: { kind: 'ether', to: PAYEE, amount: '25000000' },
    signedAt: NOW,
    ...over
  }
}

export function storedLeg (over: Partial<StoredLeg> = {}): StoredLeg {
  const leg = over.leg ?? legOf(false)
  return { leg, destination: OWN, prepared: { input: leg.input, output: leg.output, fee: leg.fee, target: OWN }, state: 'quoted', since: NOW, ...over }
}

export function paymentOf (over: Partial<StoredPayment> = {}): StoredPayment {
  return { id: 'a1b2c3d4e5f60718', payer: SITE, unit: { symbol: 'USD', decimals: 2 }, amount: '25.00', waived: [], createdAt: NOW, legs: [storedLeg(), storedLeg({ leg: legOf(true), destination: PAYEE })], ...over }
}

export interface Script {
  /** What a start does: answer, or throw (a `LegError` for a decision of the person). */
  start?: (input: ConfirmedLeg, call: number, signal: AbortSignal) => void | Promise<void>
  /** The state a start returns; the default is a signed Ethereum transaction. */
  held?: (input: ConfirmedLeg) => LegState
  /** The state `advance` returns for the one it was given; the default walks signed, broadcast, confirming, done. */
  advance?: (state: LegState, call: number) => LegState
  refund?: (state: LegState, call: number) => LegState
  /** Gives the executor an `abandon`, answering as the network would for the held bytes: the state given up (`failed`), as it was (known), or undefined (cannot say). */
  abandon?: (state: LegState, call: number) => LegState | undefined
  delivered?: string
  /** Gives the executor a `watch`, answering as the chain would for a leg whose lockup is watched: the leg as it was, or moved on. */
  watch?: (state: LegState, call: number) => LegState
}

export interface Fake extends LegExecutor {
  readonly started: ConfirmedLeg[]
  readonly advanced: LegState[]
  readonly refunds: LegState[]
  readonly adopted: LegState[]
  readonly abandoned: LegState[]
  readonly released: LegState[]
  /** The states of `released` that were let go because the person dismissed the payment. */
  readonly dismissed: LegState[]
  readonly watched: LegState[]
  script: Script
}

const WALK: Readonly<Record<string, LegState['phase']>> = { signed: 'broadcast', broadcast: 'confirming', confirming: 'done' }

export function fakeExecutor (id = 'fake', script: Script = {}): Fake {
  const fake: Fake = {
    id,
    started: [],
    advanced: [],
    refunds: [],
    adopted: [],
    abandoned: [],
    released: [],
    dismissed: [],
    watched: [],
    script,
    async start (input, signal) {
      fake.started.push(input)
      await fake.script.start?.(input, fake.started.length, signal)
      return fake.script.held?.(input) ?? heldOf({ executor: id, expected: { kind: 'ether', to: PAYEE, amount: input.leg.output.toString() } })
    },
    advance: async (state) => {
      fake.advanced.push(state)
      if (fake.script.advance !== undefined) return fake.script.advance(state, fake.advanced.length)
      const phase = WALK[state.phase]
      return phase === undefined ? state : { ...state, phase, ...(phase === 'done' ? { delivered: fake.script.delivered ?? state.expected.amount } : {}) }
    },
    refund: async (state) => {
      fake.refunds.push(state)
      if (fake.script.refund !== undefined) return fake.script.refund(state, fake.refunds.length)
      return { ...state, phase: 'refunded' }
    },
    adopt: (state) => { fake.adopted.push(state) },
    release: (state, dismissed) => { fake.released.push(state); if (dismissed === true) fake.dismissed.push(state) }
  }
  if (script.watch !== undefined) {
    fake.watch = async (state) => {
      fake.watched.push(state)
      return fake.script.watch?.(state, fake.watched.length) ?? state
    }
  }
  if (script.abandon !== undefined) {
    fake.abandon = async (state) => {
      fake.abandoned.push(state)
      return fake.script.abandon?.(state, fake.abandoned.length)
    }
  }
  return fake
}

export const rejects = (): never => { throw new LegError('declined', 'no') }
export const closes = (): never => { throw new LegError('cancelled', 'closed') }

export function fakeFacilitator (over: Partial<Facilitator> = {}): Facilitator & { prepared: unknown[], quotes: unknown[] } {
  const prepared: unknown[] = []
  const quotes: unknown[] = []
  return {
    id: 'fake',
    origin: 'https://fake.example',
    mechanisms: ['transfer', 'swap'],
    prepared,
    quotes,
    quote: async (request) => {
      quotes.push(request)
      return [{ from: request.from, to: request.to, mechanism: request.from.asset === request.to.asset ? 'transfer' : 'swap', input: request.amount, output: request.amount, fee: { asset: ETH, amount: 10n }, expiresAt: NOW + 600_000, duration: { expected: 60, worst: 600 }, custody: 'none', whoCanStop: ['you'], ifItFails: 'nothing is lost' }]
    },
    prepare: async (leg, details) => {
      prepared.push(details)
      return { input: leg.input, output: leg.output, fee: leg.fee, target: details.destination }
    },
    ...over
  }
}
