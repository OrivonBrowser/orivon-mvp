// What the tests of the payment sheet share: a sheet over fake services, the facilitators it plans with, and the helper that opens it and tells the rows apart.

import type { Facilitator } from '../../../payments/facilitator.js'
import { NO_RULES } from '../../../payments/rules.js'
import type { PaymentRules } from '../../../payments/rules.js'
import type { Holding, Leg, QuotedLeg } from '../../../payments/types.js'
import type { OwnSendFacts } from '../../wallet/send-door.js'
import type { Confirmation, PaymentHold } from '../../shell/confirm-sheet/ask-confirmation.js'
import type { ConfirmAnswer, ConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import type { PaymentBody, PaymentControl } from '../../shell/confirm-sheet/payment-body.js'
import { createPaymentSheet } from '../ask-payment.js'
import type { AskPaymentDeps } from '../ask-payment.js'
import type { PaymentSheetInput, PaymentSheetResult } from '../pay-sheet.js'
import type { PlanServices } from '../payment-plan.js'
import { goodOffer } from './payees.js'
import { mostHeld } from '../../../packages/wallet/btc/money/tests/held-coins.js'
import type { BeginResult, ConfirmedPayment, PaymentRunner } from '../runner.js'

export const NOW = 1_800_000_000_000
export const SITE = 'https://shop.eth'
export const PAYEE = '0x2222222222222222222222222222222222222222'
export const OWN = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
/** What the sheet adds to the words for holdings that fall short, for the paying address `OWN` that the rig answers with. */
export const PAYING_WORDS = 'Of Ether and tokens, only what the paying address, 0x9858..da94, holds counts, not what sits at your other addresses. To pay with those, send them to it: the wallet page lists your addresses and copies them.'
export const ETH = { code: 'ETH_0_1', asset: 'ETH' }
export const USDC = { code: 'ETH_0_1', asset: 'USDC' }
export const DAI = { code: 'ETH_0_1', asset: 'DAI' }
export const TAB = { id: 7 }

export interface Pair { readonly id: string, readonly custodial: boolean, fee: bigint, output?: bigint }

/** A facilitator that swaps ETH to USDC at a fee, custodial or not, and prepares what it quoted unless told otherwise. */
export function swapper (pair: Pair, prepared: { current: ((leg: Leg) => { input?: bigint, output?: bigint, fee?: bigint }) | undefined }): Facilitator {
  return {
    id: pair.id,
    origin: `https://${pair.id}.example`,
    mechanisms: ['swap'],
    serves: (from, to) => from.asset === 'ETH' && to.asset === 'USDC',
    quote: async (request) => [{
      from: request.from, to: request.to, mechanism: 'swap', input: 1_000_000_000_000_000n, output: pair.output ?? 25_000_000n, fee: { asset: ETH, amount: pair.fee },
      expiresAt: NOW + 3_600_000, duration: { expected: 60, worst: 600 }, custody: pair.custodial ? 'custodial' : 'none', whoCanStop: pair.custodial ? ['provider'] : ['you'], ifItFails: 'the provider returns your funds'
    } satisfies QuotedLeg],
    prepare: async (leg) => {
      const change = prepared.current?.(leg) ?? {}
      return { input: change.input ?? leg.input, output: change.output ?? leg.output, fee: { asset: leg.fee.asset, amount: change.fee ?? leg.fee.amount }, target: leg.target ?? '0xvault' }
    }
  }
}

/** A facilitator that swaps one named asset for another and quotes the durations it is given: two of them make a route of two legs. */
export function hop (id: string, from: string, to: string, duration: { expected: number, worst: number }): Facilitator {
  return {
    id,
    origin: `https://${id}.example`,
    mechanisms: ['swap'],
    serves: (a, b) => a.asset === from && b.asset === to,
    quote: async (request) => [{
      from: request.from, to: request.to, mechanism: 'swap', input: request.amount, output: request.amount, fee: { asset: ETH, amount: 1_000_000_000_000n },
      expiresAt: NOW + 3_600_000, duration, custody: 'none', whoCanStop: ['you'], ifItFails: 'the provider returns your funds'
    } satisfies QuotedLeg],
    prepare: async (leg) => ({ input: leg.input, output: leg.output, fee: leg.fee, target: leg.target ?? '0xvault' })
  }
}

export type PreparedRef = { current: ((leg: Leg) => { input?: bigint, output?: bigint, fee?: bigint }) | undefined }

export interface Opened { readonly spec: ConfirmSpec, readonly payment: PaymentControl, readonly answer: (answer: ConfirmAnswer) => void, finished: boolean }

const READ = await goodOffer({ amount: { value: '25.00', unit: 'USD' }, accepts: [{ code: 'ETH_0_1', asset: 'USDC', to: PAYEE }] }, NOW)

export function setup (options: { rules?: Partial<PaymentRules>, now?: { at: number }, holdings?: bigint, held?: Holding[], gone?: boolean, noRunner?: boolean, deadlineIn?: number, noLog?: boolean, unprotected?: boolean, code?: boolean | null, payeeCost?: bigint, only?: (prepared: PreparedRef) => Facilitator[], runner?: PaymentRunner, exclusiveHold?: boolean, ownAddress?: AskPaymentDeps['ownAddress'], origin?: string, own?: OwnSendFacts, onConfirm?: () => void } = {}) {
  const prepared: PreparedRef = { current: undefined }
  const pairs: Pair[] = [{ id: 'dex-a', custodial: false, fee: 400_000_000_000_000n }, { id: 'dex-b', custodial: true, fee: 100_000_000_000_000n }]
  const clock = options.now ?? { at: NOW }
  const rules: PaymentRules = { ...NO_RULES, ...options.rules }
  const logs: string[] = []
  const codes: string[] = []
  const plan: PlanServices = {
    facilitators: () => { if (state.facilitatorsDown) throw new Error('facilitator down'); return options.only !== undefined ? options.only(prepared) : pairs.map((pair) => swapper(pair, prepared)) },
    supportedAssets: () => [{ asset: ETH, decimals: 18 }, { asset: USDC, decimals: 6 }, { asset: DAI, decimals: 18 }],
    most: async (_origin, asked) => await mostHeld(asked),
    transferCost: async () => await Promise.resolve(options.payeeCost),
    holdings: async () => options.held ?? [{ asset: ETH, balance: options.holdings ?? 10n ** 18n }],
    rules: () => ({ rules: () => rules, ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount === 0n ? 0n : fee.amount / 10n ** 14n }) }),
    scores: { rate: async (routes) => routes },
    now: () => clock.at,
    codeAt: async (_origin, address) => { codes.push(address); return options.code === undefined ? false : options.code }
  }
  const opens: Opened[] = []
  const holds: Array<{ released: number, navigated: boolean, stepWords: () => string | undefined }> = []
  const begun: ConfirmedPayment[] = []
  const changes: Array<() => void> = []
  const state = { icon: 'asking' as string, status: 'running' as string, beginFails: false, beginKept: false, beginReason: 'busy' as 'busy' | 'full' | 'private', facilitatorsDown: false, txid: '0xabc' as string | undefined, preimage: undefined as string | undefined, outcome: 'paid' as 'paid' | 'failed', ends: false, end: () => {}, stillOn: true, now: undefined as string | undefined }
  const ending = new Promise<void>((resolve) => { state.end = resolve })
  const fake = {
    begin: (payment: ConfirmedPayment): BeginResult => {
      begun.push(payment)
      return state.beginFails ? { ok: false, reason: state.beginReason, ...(state.beginKept ? { kept: true as const } : {}) } : { ok: true, id: 'pay-1', outcome: state.ends ? ending.then(() => state.outcome) : Promise.resolve(state.outcome), txid: Promise.resolve(state.txid), preimage: Promise.resolve(state.preimage) }
    },
    view: () => ({ items: [{ id: 'pay-1', status: state.status, legs: [{ icon: state.icon }], ...(state.now === undefined ? {} : { now: state.now }) }] }),
    onChange: (listener: () => void) => { changes.push(listener); return () => { changes.splice(changes.indexOf(listener), 1) } }
  } as unknown as PaymentRunner
  const runner = options.runner ?? fake
  const deps: AskPaymentDeps = {
    plan: () => plan,
    runner: () => options.noRunner === true ? undefined : runner,
    shell: {
      findTab: () => options.gone === true ? null : ({ window: {} as never, tabId: 'a', sender: 7 }),
      open: (_window, _tab, spec, opened) => {
        let resolve: (answer: ConfirmAnswer) => void = () => {}
        const answer = new Promise<ConfirmAnswer>((done) => { resolve = done })
        const entry: Opened = { spec, payment: opened.payment as PaymentControl, answer: (value) => { resolve(value) }, finished: false }
        opens.push(entry)
        const confirmation: Confirmation = { answer, failed: async () => {}, finish: () => { entry.finished = true } }
        return confirmation
      },
      // As the shell's hold: with `exclusiveHold`, a tab that is held gives no second hold until the first is released.
      hold: (_window, _tab, held) => {
        if (options.exclusiveHold === true && holds.some((other) => other.released === 0)) return undefined
        const hold = { released: 0, navigated: false, stepWords: held.stepWords }
        holds.push(hold)
        return { release: () => { hold.released += 1 }, navigated: () => hold.navigated } satisfies PaymentHold
      },
      stillOn: () => state.stillOn
    },
    ownAddress: options.ownAddress ?? (async () => OWN),
    pending: () => [],
    siteScore: async () => ({ level: 4 }),
    facilitatorName: (id) => id,
    account: async () => 'Main account',
    ...(options.noLog === true ? {} : { log: (message: string) => { logs.push(message) } })
  }
  const sheet = createPaymentSheet(deps)
  const offer = options.deadlineIn === undefined ? READ.offer : { ...READ.offer, deadlineAt: NOW + options.deadlineIn }
  const controller = new AbortController()
  const input: PaymentSheetInput = { origin: options.origin ?? SITE, tab: TAB, offer, ask: READ.ask, unprotected: options.unprotected === true, signal: controller.signal, ...(options.own === undefined ? {} : { own: options.own }), ...(options.onConfirm === undefined ? {} : { onConfirm: options.onConfirm }) }
  const shown = (): Promise<PaymentSheetResult> => sheet.show(input)
  const until = async (done: () => boolean): Promise<void> => { for (let turn = 0; turn < 200 && !done(); turn += 1) await new Promise((resolve) => setTimeout(resolve, 2)) }
  const bodyOf = (at = opens.length - 1): PaymentBody => (opens[at] as Opened).payment.frame().body
  return { shown, until, opens, holds, begun, changes, state, prepared, pairs, logs, codes, controller, bodyOf, clock, plan }
}

export type Ready = ReturnType<typeof setup>

export const NEVER_CUSTODIAL: Partial<PaymentRules> = { ethereum: [{ kind: 'never-custodial' }] }

/** The sheet is asked, and which row is which. */
export async function asked (made: Ready): Promise<{ result: Promise<PaymentSheetResult>, pay: string, dimmed: string | undefined }> {
  const result = made.shown()
  await made.until(() => made.opens.length > 0)
  const rows = made.bodyOf().routes
  return { result, pay: rows.find((row) => row.broken === undefined)?.id ?? '', dimmed: rows.find((row) => row.broken !== undefined)?.id }
}
