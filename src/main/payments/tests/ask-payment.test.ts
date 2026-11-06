import { describe, expect, it, vi } from 'vitest'
import { FeeUnreadable } from '../../../payments/facilitator.js'
import type { Facilitator } from '../../../payments/facilitator.js'
import { NO_RULES } from '../../../payments/rules.js'
import type { PaymentRules } from '../../../payments/rules.js'
import type { Holding, Leg, NetworkCost, QuotedLeg } from '../../../payments/types.js'
import type { Confirmation, PaymentHold } from '../../shell/confirm-sheet/ask-confirmation.js'
import type { ConfirmAnswer, ConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import type { PaymentBody, PaymentControl } from '../../shell/confirm-sheet/payment-body.js'
import { AMOUNTS_CHANGED_WORDS, DEADLINE_PASSED_WORDS, NO_ROUTE_WORDS, NOT_PREPARED_WORDS, NOT_READY_WORDS, NOT_STARTED_WORDS, PRICE_CHANGED_WORDS, REFRESH_MARGIN_MS, TOO_LATE_WORDS, createPaymentSheet } from '../ask-payment.js'
import type { AskPaymentDeps } from '../ask-payment.js'
import { readOffer } from '../pay-offer.js'
import type { PaymentSheetInput, PaymentSheetResult } from '../pay-sheet.js'
import type { PlanServices } from '../payment-plan.js'
import { ADDRESS_WAIT_NOW } from '../payments-view.js'
import type { BeginResult, ConfirmedPayment, PaymentRunner } from '../runner.js'

const NOW = 1_800_000_000_000
const SITE = 'https://shop.eth'
const PAYEE = '0x2222222222222222222222222222222222222222'
const OWN = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const ETH = { code: 'ETH_0_1', asset: 'ETH' }
const USDC = { code: 'ETH_0_1', asset: 'USDC' }
const DAI = { code: 'ETH_0_1', asset: 'DAI' }
const TAB = { id: 7 }

interface Pair { readonly id: string, readonly custodial: boolean, fee: bigint, output?: bigint }

/** A facilitator that swaps ETH to USDC at a fee, custodial or not, and prepares what it quoted unless told otherwise. */
function swapper (pair: Pair, prepared: { current: ((leg: Leg) => { output?: bigint, fee?: bigint }) | undefined }): Facilitator {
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
      return { input: leg.input, output: change.output ?? leg.output, fee: { asset: leg.fee.asset, amount: change.fee ?? leg.fee.amount }, target: leg.target ?? '0xvault' }
    }
  }
}

/** A facilitator that swaps one named asset for another and quotes the durations it is given: two of them make a route of two legs. */
function hop (id: string, from: string, to: string, duration: { expected: number, worst: number }): Facilitator {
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

type PreparedRef = { current: ((leg: Leg) => { output?: bigint, fee?: bigint }) | undefined }

interface Opened { readonly spec: ConfirmSpec, readonly payment: PaymentControl, readonly answer: (answer: ConfirmAnswer) => void, finished: boolean }

function setup (options: { rules?: Partial<PaymentRules>, now?: { at: number }, holdings?: bigint, held?: Holding[], gone?: boolean, noRunner?: boolean, deadlineIn?: number, noLog?: boolean, unprotected?: boolean, code?: boolean | null, only?: (prepared: PreparedRef) => Facilitator[] } = {}) {
  const prepared: PreparedRef = { current: undefined }
  const pairs: Pair[] = [{ id: 'dex-a', custodial: false, fee: 400_000_000_000_000n }, { id: 'dex-b', custodial: true, fee: 100_000_000_000_000n }]
  const clock = options.now ?? { at: NOW }
  const rules: PaymentRules = { ...NO_RULES, ...options.rules }
  const logs: string[] = []
  const codes: string[] = []
  const plan: PlanServices = {
    facilitators: () => { if (state.facilitatorsDown) throw new Error('facilitator down'); return options.only !== undefined ? options.only(prepared) : pairs.map((pair) => swapper(pair, prepared)) },
    supportedAssets: () => [{ asset: ETH, decimals: 18 }, { asset: USDC, decimals: 6 }, { asset: DAI, decimals: 18 }],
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
  const state = { icon: 'asking' as string, status: 'running' as string, beginFails: false, facilitatorsDown: false, txid: '0xabc' as string | undefined, preimage: undefined as string | undefined, outcome: 'paid' as 'paid' | 'failed', ends: false, end: () => {}, stillOn: true, now: undefined as string | undefined }
  const ending = new Promise<void>((resolve) => { state.end = resolve })
  const runner = {
    begin: (payment: ConfirmedPayment): BeginResult => {
      begun.push(payment)
      return state.beginFails ? { ok: false, reason: 'busy' } : { ok: true, id: 'pay-1', outcome: state.ends ? ending.then(() => state.outcome) : Promise.resolve(state.outcome), txid: Promise.resolve(state.txid), preimage: Promise.resolve(state.preimage) }
    },
    view: () => ({ items: [{ id: 'pay-1', status: state.status, legs: [{ icon: state.icon }], ...(state.now === undefined ? {} : { now: state.now }) }] }),
    onChange: (listener: () => void) => { changes.push(listener); return () => { changes.splice(changes.indexOf(listener), 1) } }
  } as unknown as PaymentRunner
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
      hold: (_window, _tab, options) => { const hold = { released: 0, navigated: false, stepWords: options.stepWords }; holds.push(hold); return { release: () => { hold.released += 1 }, navigated: () => hold.navigated } satisfies PaymentHold },
      stillOn: () => state.stillOn
    },
    ownAddress: async () => OWN,
    siteScore: async () => ({ level: 4 }),
    facilitatorName: (id) => id,
    account: async () => 'Main account',
    ...(options.noLog === true ? {} : { log: (message: string) => { logs.push(message) } })
  }
  const sheet = createPaymentSheet(deps)
  const read = readOffer({ amount: { value: '25.00', unit: 'USD' }, accepts: [{ code: 'ETH_0_1', asset: 'USDC', to: PAYEE }], ...(options.deadlineIn === undefined ? {} : { deadline: new Date(NOW + options.deadlineIn).toISOString() }) }, NOW)
  if (!read.ok) throw new Error(read.message)
  const controller = new AbortController()
  const input: PaymentSheetInput = { origin: SITE, tab: TAB, offer: read.offer, ask: read.ask, unprotected: options.unprotected === true, signal: controller.signal }
  const shown = (): Promise<PaymentSheetResult> => sheet.show(input)
  const until = async (done: () => boolean): Promise<void> => { for (let turn = 0; turn < 200 && !done(); turn += 1) await new Promise((resolve) => setTimeout(resolve, 2)) }
  const bodyOf = (at = opens.length - 1): PaymentBody => (opens[at] as Opened).payment.frame().body
  return { shown, until, opens, holds, begun, changes, state, prepared, pairs, logs, codes, controller, bodyOf, clock, plan }
}

type Ready = ReturnType<typeof setup>

const NEVER_CUSTODIAL: Partial<PaymentRules> = { ethereum: [{ kind: 'never-custodial' }] }

/** The sheet is asked, and which row is which. */
async function asked (made: Ready): Promise<{ result: Promise<PaymentSheetResult>, pay: string, dimmed: string | undefined }> {
  const result = made.shown()
  await made.until(() => made.opens.length > 0)
  const rows = made.bodyOf().routes
  return { result, pay: rows.find((row) => row.broken === undefined)?.id ?? '', dimmed: rows.find((row) => row.broken !== undefined)?.id }
}

describe('the rows of the sheet', () => {
  it('lists the routes ranked, the first selected, with the rule line and the amount, and asks on the tab that held the page', async () => {
    const made = setup({ rules: NEVER_CUSTODIAL })
    const { result } = await asked(made)
    const body = made.bodyOf()
    expect(body.amount).toBe('25.00 USD')
    expect(body.rule).toBe('Your rule: Ethereum payments never custodial')
    expect(body.routes.map((row) => row.number)).toEqual([1, 2])
    expect(body.routes[0]).toMatchObject({ account: 'Main account', path: 'ETH (Ethereum) -> USDC (dex-a)', to: '0x2222..2222', toFull: PAYEE, broken: undefined })
    expect(body.routes[1]?.broken).toBe('breaks your rule: never custodial')
    expect(body.selected).toBe(body.routes[0]?.id)
    expect(body.canWaive).toBe(true)
    expect(made.opens[0]?.spec).toMatchObject({ asker: { kind: 'site', origin: SITE, scoreLevel: 4 }, verb: 'pay 25.00 USD', code: 'PAY_0_1', confirmLabel: 'Pay with 1', risk: 'medium' })
    made.opens[0]?.answer('reject')
    await expect(result).resolves.toEqual({ kind: 'closed' })
  })

  it('marks the sheet of a page whose files nothing checked, at a risk that takes two presses, and marks none that was checked', async () => {
    const marked = setup({ unprotected: true })
    const first = await asked(marked)
    expect(marked.opens[0]?.spec).toMatchObject({ unprotected: true, risk: 'high' })
    expect(marked.opens[0]?.payment.frame().risk, 'a row picked or a rule set aside draws the frame again at the same risk').toBe('high')
    marked.opens[0]?.answer('reject')
    await first.result
    const checked = setup()
    const second = await asked(checked)
    expect(checked.opens[0]?.spec.unprotected).toBeUndefined()
    expect(checked.opens[0]?.spec.risk).toBe('medium')
    checked.opens[0]?.answer('reject')
    await second.result
  })

  it('draws no sheet for a page that left while the routes were planned, and releases the hold', async () => {
    const made = setup()
    made.state.stillOn = false
    await expect(made.shown()).resolves.toEqual({ kind: 'closed' })
    expect(made.opens).toEqual([])
    expect(made.holds.map((hold) => hold.released)).toEqual([1])
  })

  it('describes every step of a route apart from what the provider says of it', async () => {
    const made = setup()
    const { result } = await asked(made)
    expect(made.bodyOf().routes[0]?.legs[0]).toMatchObject({ what: 'swap via dex-a', providerSays: 'the provider returns your funds' })
    made.opens[0]?.answer('reject')
    await result
  })

  it('says no route meets the rules when every row is dimmed, offers to pay without the rule once, and pays nothing selected', async () => {
    const made = setup({ rules: NEVER_CUSTODIAL })
    made.pairs.splice(0, 1)
    const { result, dimmed } = await asked(made)
    const body = made.bodyOf()
    expect(body.selected).toBeUndefined()
    expect(body.notice).toBe(NO_ROUTE_WORDS)
    expect(body.canWaive).toBe(true)
    expect(made.opens[0]?.payment.frame().confirmLabel).toBe('Pay')
    expect(made.opens[0]?.payment.payable(dimmed as string)).toBe(false)
    made.opens[0]?.answer('reject')
    await result
  })

  it('says nothing here can pay when the person holds nothing the page can be paid from', async () => {
    const made = setup({ holdings: 0n })
    const { result } = await asked(made)
    expect(made.bodyOf().routes).toEqual([])
    expect(made.bodyOf().notice).toBe('Nothing you hold can pay this right now.')
    made.opens[0]?.answer('reject')
    await result
  })
})

/** A facilitator that moves one asset to itself, 1:1, and states what the network charges on top of it. */
function carrier (id: string, asset: string, network: NetworkCost | undefined): Facilitator {
  return {
    id,
    origin: `https://${id}.example`,
    mechanisms: ['transfer'],
    serves: (from, to) => from.asset === asset && to.asset === asset,
    quote: async (request) => [{
      from: request.from, to: request.to, mechanism: 'transfer', input: request.amount, output: request.amount, fee: { asset: ETH, amount: 1_000n },
      ...(network === undefined ? {} : { network }), expiresAt: NOW + 3_600_000, duration: { expected: 60, worst: 600 }, custody: 'none', whoCanStop: ['nobody'], ifItFails: 'nothing leaves your wallet'
    } satisfies QuotedLeg],
    prepare: async (leg) => ({ input: leg.input, output: leg.output, fee: leg.fee, target: leg.target ?? '0xvault' })
  }
}

/** The only way to pay is two steps, ETH into DAI and DAI into the payee's USDC, and the last states what it costs. */
function twoHops (last: NetworkCost): Facilitator[] {
  const second = hop('hop-b', 'DAI', 'USDC', { expected: 60, worst: 600 })
  return [hop('hop-a', 'ETH', 'DAI', { expected: 60, worst: 600 }), { ...second, quote: async (request) => (await second.quote(request)).map((quoted) => ({ ...quoted, network: last })) }]
}

describe('what the sheet says of the network fee', () => {
  const GAS: NetworkCost = { kind: 'gas', asset: ETH, amount: 10n ** 19n }

  it('says what is held back when nothing else can pay: the amount is covered and the fee is not', async () => {
    const made = setup({ held: [{ asset: USDC, balance: 25_000_000n }], only: () => [carrier('direct', 'USDC', GAS)] })
    const { result } = await asked(made)
    expect(made.bodyOf().routes).toEqual([])
    expect(made.bodyOf().notice).toBe('Nothing you hold can pay this and its network fee right now. What you hold in USDC (Ethereum) covers the amount, but not the network fee, paid in ETH (Ethereum).')
    made.opens[0]?.answer('reject')
    await result
  })

  it('lists a way held back beside the routes that are offered, and offers the others', async () => {
    const made = setup({ held: [{ asset: ETH, balance: 10n ** 18n }, { asset: USDC, balance: 25_000_000n }], only: (prepared) => [swapper({ id: 'dex-a', custodial: false, fee: 400_000_000_000_000n }, prepared), carrier('direct', 'USDC', GAS)] })
    const { result } = await asked(made)
    const body = made.bodyOf()
    // Every route that is offered starts with the swap the Ether pays; the transfer of the token, which has no Ether for its gas, starts none.
    expect(body.routes.length).toBeGreaterThan(0)
    expect(body.routes.map((row) => row.legs[0]?.what)).toEqual(body.routes.map(() => 'swap via dex-a'))
    expect(body.notice).toBe('Not offered, because what you hold would not also cover the network fee: USDC (Ethereum), for which the network fee, paid in ETH (Ethereum), is not covered.')
    made.opens[0]?.answer('reject')
    await result
  })

  it('says it beside the words for rules that dim every row, since a way left out for the fee is still left out', async () => {
    const made = setup({ rules: NEVER_CUSTODIAL, held: [{ asset: ETH, balance: 10n ** 18n }, { asset: USDC, balance: 25_000_000n }], only: (prepared) => [swapper({ id: 'dex-b', custodial: true, fee: 100_000_000_000_000n }, prepared), carrier('direct', 'USDC', GAS)] })
    const { result } = await asked(made)
    const body = made.bodyOf()
    expect(body.selected).toBeUndefined()
    expect(body.notice).toBe(`${NO_ROUTE_WORDS} Not offered, because what you hold would not also cover the network fee: USDC (Ethereum), for which the network fee, paid in ETH (Ethereum), is not covered.`)
    made.opens[0]?.answer('reject')
    await result
  })

  it('says it beside the words for a deadline no offered route meets', async () => {
    const made = setup({ deadlineIn: 59_000, held: [{ asset: ETH, balance: 10n ** 18n }, { asset: USDC, balance: 25_000_000n }], only: (prepared) => [swapper({ id: 'dex-a', custodial: false, fee: 400_000_000_000_000n }, prepared), carrier('direct', 'USDC', GAS)] })
    const { result } = await asked(made)
    expect(made.bodyOf().routes).toEqual([])
    expect(made.bodyOf().notice).toBe(`${TOO_LATE_WORDS} Not offered, because what you hold would not also cover the network fee: USDC (Ethereum), for which the network fee, paid in ETH (Ethereum), is not covered.`)
    made.opens[0]?.answer('reject')
    await result
  })

  it('asks whether the payee holds code, with the payee\'s address and nothing else, and reserves the contract figure only for a payee that does or cannot be told', async () => {
    const stated: NetworkCost = { kind: 'gas', asset: ETH, amount: 1_000n, contractAmount: 10n ** 19n }
    const held = [{ asset: USDC, balance: 25_000_000n }, { asset: ETH, balance: 10n ** 18n }]
    for (const [code, offered] of [[false, 1], [true, 0], [null, 0]] as const) {
      const made = setup({ held, code, only: () => [carrier('direct', 'USDC', stated)] })
      const { result } = await asked(made)
      expect(made.bodyOf().routes, `code ${String(code)}`).toHaveLength(offered)
      expect(made.codes).toEqual([PAYEE])
      made.opens[0]?.answer('reject')
      await result
    }
  })

  it('says the fee could not be read, and logs it, when that is why nothing is offered', async () => {
    const down: Facilitator = { ...carrier('direct', 'USDC', undefined), quote: async () => { throw new FeeUnreadable() } }
    const made = setup({ held: [{ asset: USDC, balance: 25_000_000n }, { asset: ETH, balance: 10n ** 18n }], only: () => [down] })
    const { result } = await asked(made)
    expect(made.bodyOf().routes).toEqual([])
    expect(made.bodyOf().notice).toBe('The network fee could not be read, so no way to pay can be offered.')
    expect(made.logs).toEqual([`[pay] ways to pay for ${SITE} were left out: the network fee could not be read`])
    made.opens[0]?.answer('reject')
    await result
  })

  it('says a payee that is a contract cannot be paid through several steps, rather than that nothing is held', async () => {
    const stated: NetworkCost = { kind: 'gas', asset: ETH, amount: 1_000n, contractAmount: 10n ** 12n }
    for (const [code, words, logged] of [
      [true, 'This payee is a contract, which cannot be paid from here through more than one step, so those ways to pay are not offered.', 'the payee holds code, and a route of several steps cannot be priced for it'],
      [null, 'Whether this payee is a contract could not be read, so ways to pay it through more than one step are not offered.', 'the code at the payee could not be read, and a route of several steps cannot be priced without it']
    ] as const) {
      const made = setup({ held: [{ asset: ETH, balance: 10n ** 18n }], code, only: () => twoHops(stated) })
      const { result } = await asked(made)
      expect(made.bodyOf().routes).toEqual([])
      expect(made.bodyOf().notice).toBe(words)
      expect(made.logs).toEqual([`[pay] ways to pay for ${SITE} were left out: ${logged}`])
      made.opens[0]?.answer('reject')
      await result
    }
    const account = setup({ held: [{ asset: ETH, balance: 10n ** 18n }], code: false, only: () => twoHops(stated) })
    const offered = await asked(account)
    expect(account.bodyOf().routes).toHaveLength(1)
    expect(account.bodyOf().notice).toBeUndefined()
    expect(account.codes).toEqual([PAYEE])
    account.opens[0]?.answer('reject')
    await offered.result
  })

  it('says nothing of the fee when the way is covered with it, or when the amount itself is not held', async () => {
    const covered = setup({ held: [{ asset: USDC, balance: 25_000_000n }, { asset: ETH, balance: 10n ** 19n }], only: () => [carrier('direct', 'USDC', GAS)] })
    const first = await asked(covered)
    expect(covered.bodyOf().routes).toHaveLength(1)
    expect(covered.bodyOf().notice).toBeUndefined()
    covered.opens[0]?.answer('reject')
    await first.result
    const short = setup({ held: [{ asset: USDC, balance: 24_999_999n }], only: () => [carrier('direct', 'USDC', GAS)] })
    const second = await asked(short)
    expect(short.bodyOf().notice).toBe('Nothing you hold can pay this right now.')
    short.opens[0]?.answer('reject')
    await second.result
  })
})

describe('what an answer may name', () => {
  it('pays only the row main selected: an id main never sent, and a row that is not selected, name nothing', async () => {
    const made = setup()
    const { result, pay } = await asked(made)
    const control = (made.opens[0] as Opened).payment
    const other = made.bodyOf().routes.find((row) => row.id !== pay)?.id as string
    expect(control.payable('r99')).toBe(false)
    expect(control.payable('')).toBe(false)
    expect(control.payable('dex-a')).toBe(false)
    expect(control.payable(other)).toBe(false)
    expect(control.payable(pay)).toBe(true)
    expect(control.select('r99')).toBe(false)
    expect(control.select(pay)).toBe(false)
    made.opens[0]?.answer('reject')
    await result
  })

  it('refuses a dimmed row, selected or paid, until the rule is set aside once, and logs that before it ranks again', async () => {
    const made = setup({ rules: NEVER_CUSTODIAL })
    const { result, dimmed } = await asked(made)
    const control = (made.opens[0] as Opened).payment
    expect(control.select(dimmed as string)).toBe(false)
    expect(control.payable(dimmed as string)).toBe(false)
    control.pay(dimmed as string)
    expect(made.logs).toEqual([])
    expect(control.waive()).toBe(true)
    expect(made.logs).toEqual([`[pay] ${SITE} is paid with a rule set aside once: never-custodial`])
    const after = control.frame()
    expect(after.risk).toBe('high')
    expect(after.body.waived).toBe(true)
    expect(after.body.canWaive).toBe(false)
    expect(after.body.routes.every((row) => row.broken === undefined)).toBe(true)
    expect(control.select(dimmed as string)).toBe(true)
    expect(control.payable(dimmed as string)).toBe(true)
    expect(control.waive()).toBe(false)
    made.opens[0]?.answer('reject')
    await result
  })

  it('writes the line about a rule set aside once to the console when the sheet was given no log, so a payment made so is on record', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const made = setup({ rules: NEVER_CUSTODIAL, noLog: true })
      const { result } = await asked(made)
      expect((made.opens[0] as Opened).payment.waive()).toBe(true)
      expect(warn).toHaveBeenCalledWith(`[pay] ${SITE} is paid with a rule set aside once: never-custodial`)
      made.opens[0]?.answer('reject')
      await result
    } finally {
      warn.mockRestore()
    }
  })

  it('does not change the person\'s rules when it sets one aside', async () => {
    const rules = { ethereum: [{ kind: 'never-custodial' }] } as const
    const made = setup({ rules })
    const { result } = await asked(made)
    ;(made.opens[0] as Opened).payment.waive()
    expect(rules.ethereum).toEqual([{ kind: 'never-custodial' }])
    made.opens[0]?.answer('reject')
    await result
  })

  it('moves the selection to a payable row and says which in the button', async () => {
    const made = setup()
    const { result, pay } = await asked(made)
    const control = (made.opens[0] as Opened).payment
    const other = made.bodyOf().routes.find((row) => row.id !== pay)?.id as string
    expect(control.select(other)).toBe(true)
    expect(control.frame().body.selected).toBe(other)
    expect(control.frame().confirmLabel).toBe('Pay with 2')
    expect(control.payable(pay)).toBe(false)
    made.opens[0]?.answer('reject')
    await result
  })
})

describe('Pay', () => {
  it('is the row pressed: it is prepared for the payee, handed to the runner, and the receipt names the accept and the transaction', async () => {
    const made = setup()
    const { result, pay } = await asked(made)
    const control = (made.opens[0] as Opened).payment
    control.pay(pay)
    made.opens[0]?.answer('confirm')
    const shown = await result
    expect(shown.kind).toBe('confirmed')
    expect(made.begun).toHaveLength(1)
    const begun = made.begun[0] as ConfirmedPayment
    expect(begun.payer).toEqual({ origin: SITE, sender: 7 })
    expect(begun.legs.map((leg) => leg.facilitator)).toEqual(['dex-a'])
    expect(begun.details).toEqual([{ destination: PAYEE }])
    expect(begun.amount).toBe('25.00')
    expect(begun.waived).toEqual([])
    if (shown.kind === 'confirmed') await expect(shown.completion).resolves.toEqual({ kind: 'paid', receipt: { accepted: 0, txid: '0xabc' } })
  })

  it('records the rules set aside with the payment, and the rest of the payment is as the person saw it', async () => {
    const made = setup({ rules: NEVER_CUSTODIAL })
    const { result, dimmed } = await asked(made)
    const control = (made.opens[0] as Opened).payment
    control.waive()
    control.select(dimmed as string)
    control.pay(dimmed as string)
    made.opens[0]?.answer('confirm')
    await result
    expect((made.begun[0] as ConfirmedPayment).waived).toEqual(['never-custodial'])
    expect((made.begun[0] as ConfirmedPayment).legs[0]?.facilitator).toBe('dex-b')
  })

  it('ends as a failed payment when the runner says it did not complete, and when the transaction is unknown', async () => {
    for (const change of [{ outcome: 'failed' as const }, { txid: undefined }]) {
      const made = setup()
      Object.assign(made.state, change)
      const { result, pay } = await asked(made)
      ;(made.opens[0] as Opened).payment.pay(pay)
      made.opens[0]?.answer('confirm')
      const shown = await result
      if (shown.kind === 'confirmed') await expect(shown.completion).resolves.toEqual({ kind: 'failed' })
      else throw new Error('not confirmed')
    }
  })

  it('draws the sheet again, and starts nothing, when the facilitator\'s prepared amounts differ from the quote', async () => {
    const made = setup()
    made.prepared.current = () => ({ fee: 500_000_000_000_000n })
    const { result, pay } = await asked(made)
    const quoted = made.bodyOf().routes[0]?.fee
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await made.until(() => made.opens.length > 1)
    expect(made.begun).toEqual([])
    expect(made.opens[1]?.payment.frame().body.notice).toBe(AMOUNTS_CHANGED_WORDS)
    expect(quoted).toBe('fee 0.04 USD')
    expect(made.bodyOf(1).routes[0]?.fee).toBe('fee 0.05 USD')
    // The new sheet is asked before the old one is closed, so the page is never left without one.
    expect(made.opens[0]?.finished).toBe(true)
    made.opens[1]?.answer('reject')
    await expect(result).resolves.toEqual({ kind: 'closed' })
  })

  it('does not start the payment on a press that names no row', async () => {
    const made = setup()
    const { result } = await asked(made)
    made.opens[0]?.answer('confirm')
    await made.until(() => made.opens.length > 1)
    expect(made.begun).toEqual([])
    expect(made.opens[1]?.payment.frame().body.notice).toBe(PRICE_CHANGED_WORDS)
    made.opens[1]?.answer('reject')
    await result
  })

  it('reads a quote that runs out within the margin again, and draws the sheet again when it changed', async () => {
    const made = setup()
    const { result, pay } = await asked(made)
    made.pairs[0]!.fee = 700_000_000_000_000n
    made.clock.at = NOW + 3_600_000 - REFRESH_MARGIN_MS + 1
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await made.until(() => made.opens.length > 1)
    expect(made.begun).toEqual([])
    expect(made.opens[1]?.payment.frame().body.notice).toBe(PRICE_CHANGED_WORDS)
    made.opens[1]?.answer('reject')
    await result
  })

  it('draws the sheet again with a notice, and starts nothing, when reading the quote again fails', async () => {
    const made = setup()
    const { result, pay } = await asked(made)
    made.clock.at = NOW + 3_600_000 - REFRESH_MARGIN_MS + 1
    made.state.facilitatorsDown = true
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await made.until(() => made.opens.length > 1)
    expect(made.begun).toEqual([])
    expect(made.opens[1]?.payment.frame().body.notice).toBe(NOT_PREPARED_WORDS)
    made.opens[1]?.answer('reject')
    await result
  })

  it('goes on with a quote read again that is the same sheet', async () => {
    const made = setup()
    const { result, pay } = await asked(made)
    made.clock.at = NOW + 3_600_000 - REFRESH_MARGIN_MS + 1
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await result
    expect(made.begun).toHaveLength(1)
    expect(made.opens).toHaveLength(1)
  })

  it('draws the sheet again when the runner cannot start the payment', async () => {
    const made = setup()
    made.state.beginFails = true
    const { result, pay } = await asked(made)
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await made.until(() => made.opens.length > 1)
    expect(made.opens[1]?.payment.frame().body.notice).toBe(NOT_STARTED_WORDS)
    made.opens[1]?.answer('reject')
    await result
  })
})

describe('Pay: the payee of a later leg', () => {
  /** A route of two legs whose second facilitator answers for the payee before anything is signed, and counts what each is asked. */
  function twoLegs (refusal: string | undefined) {
    const asks: Array<{ leg: Leg, destination: string }> = []
    const prepares: string[] = []
    const first = hop('hop-a', 'ETH', 'DAI', { expected: 60, worst: 600 })
    const second: Facilitator = { ...hop('hop-b', 'DAI', 'USDC', { expected: 60, worst: 600 }), checkDestination: async (leg, destination) => { asks.push({ leg, destination }); return refusal } }
    const counting = (facilitator: Facilitator): Facilitator => ({ ...facilitator, prepare: async (leg, details) => { prepares.push(`${facilitator.id}:${details.destination}`); return await facilitator.prepare(leg, details) } })
    return { asks, prepares, only: (): Facilitator[] => [counting(first), counting(second)] }
  }

  it('is refused at Pay when its facilitator refuses it, before the first leg is prepared or signed, and nothing reaches the runner', async () => {
    const rig = twoLegs('funds sent there could not be taken back')
    const made = setup({ only: rig.only })
    const { result, pay } = await asked(made)
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await made.until(() => made.opens.length > 1)
    expect(rig.asks).toHaveLength(1)
    expect(rig.asks[0]).toMatchObject({ destination: PAYEE, leg: { facilitator: 'hop-b' } })
    expect(rig.prepares).toEqual([])
    expect(made.begun).toEqual([])
    expect(made.opens[1]?.payment.frame().body.notice).toBe(NOT_PREPARED_WORDS)
    made.opens[1]?.answer('reject')
    await expect(result).resolves.toEqual({ kind: 'closed' })
  })

  it('starts the payment when its facilitator has no objection, having been asked for the payee and not for the person\'s own address', async () => {
    const rig = twoLegs(undefined)
    const made = setup({ only: rig.only })
    const { result, pay } = await asked(made)
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await result
    expect(rig.asks.map((asked) => asked.destination)).toEqual([PAYEE])
    expect(rig.prepares).toEqual([`hop-a:${OWN}`])
    expect(made.begun).toHaveLength(1)
  })
})

describe('Pay: a first leg the facilitator prepares for less than the payee is owed', () => {
  it('is not offered again with the lower payout: the routes are read again, and a second Pay never reaches the runner', async () => {
    const made = setup()
    made.prepared.current = (leg) => ({ output: leg.output - 1n })
    const { result, pay } = await asked(made)
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await made.until(() => made.opens.length > 1)
    expect(made.begun).toEqual([])
    expect(made.opens[1]?.payment.frame().body.notice).toBe(PRICE_CHANGED_WORDS)
    const again = made.bodyOf(1).routes.find((row) => row.broken === undefined)?.id as string
    ;(made.opens[1] as Opened).payment.pay(again)
    made.opens[1]?.answer('confirm')
    await made.until(() => made.opens.length > 2)
    expect(made.begun).toEqual([])
    expect(made.opens[2]?.payment.frame().body.notice).toBe(PRICE_CHANGED_WORDS)
    made.opens[2]?.answer('reject')
    await expect(result).resolves.toEqual({ kind: 'closed' })
  })
})

describe('the tab\'s hold', () => {
  it('is taken before anything is planned, and ends with the sheet when the person says no', async () => {
    const made = setup()
    const { result } = await asked(made)
    expect(made.holds).toHaveLength(1)
    expect(made.holds[0]?.released).toBe(0)
    made.opens[0]?.answer('reject')
    await result
    expect(made.holds[0]?.released).toBe(1)
  })

  it('stays from Pay until the last leg has been asked for its signature, then ends', async () => {
    const made = setup()
    made.state.ends = true
    const { result, pay } = await asked(made)
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await result
    expect(made.holds[0]?.released).toBe(0)
    made.changes.forEach((listener) => { listener() })
    expect(made.holds[0]?.released).toBe(0)
    made.state.icon = 'sending'
    made.changes.forEach((listener) => { listener() })
    expect(made.holds[0]?.released).toBe(1)
    expect(made.changes).toEqual([])
  })

  it('words the sheet held over a payment that waits for an earlier one from its address as a wait, and not as a request for a signature', async () => {
    const made = setup()
    made.state.ends = true
    const { result, pay } = await asked(made)
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await result
    const words = made.holds[0]?.stepWords as () => string | undefined
    expect(words()).toBeUndefined()
    made.state.now = ADDRESS_WAIT_NOW
    expect(words()).toBe('Waiting for an earlier payment from this address to be sent')
    made.state.now = undefined
    expect(words()).toBeUndefined()
  })

  it('ends when the runner lets the payment go before its last signature', async () => {
    const made = setup()
    made.state.ends = true
    const { result, pay } = await asked(made)
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await result
    made.state.status = 'stopped'
    made.changes.forEach((listener) => { listener() })
    expect(made.holds[0]?.released).toBe(1)
  })

  it('ends when the runner parks a refund, which is the person\'s to sign and asks nothing of the page', async () => {
    const made = setup()
    made.state.ends = true
    const { result, pay } = await asked(made)
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await result
    made.state.status = 'waiting'
    made.state.icon = 'refund'
    made.changes.forEach((listener) => { listener() })
    expect(made.holds[0]?.released).toBe(1)
  })

  it('stays while the runner has a leg parked for its signature, which is asked on this tab again, so the page cannot take the place by cancelling the sheet', async () => {
    const made = setup()
    made.state.ends = true
    const { result, pay } = await asked(made)
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await result
    made.state.status = 'waiting'
    made.state.icon = 'asking-parked'
    made.changes.forEach((listener) => { listener() })
    expect(made.holds[0]?.released).toBe(0)
    made.state.status = 'stopped'
    made.changes.forEach((listener) => { listener() })
    expect(made.holds[0]?.released).toBe(1)
  })

  it('draws no sheet again over a document that replaced the asking one, however the page came to it', async () => {
    const reasons: Array<(made: Ready) => void> = [(made) => { (made.holds[0] as { navigated: boolean }).navigated = true }, (made) => { made.state.stillOn = false }]
    for (const replace of reasons) {
      const made = setup()
      made.prepared.current = () => ({ fee: 500_000_000_000_000n })
      const { result, pay } = await asked(made)
      ;(made.opens[0] as Opened).payment.pay(pay)
      replace(made)
      made.opens[0]?.answer('confirm')
      await expect(result).resolves.toEqual({ kind: 'closed' })
      expect(made.opens).toHaveLength(1)
      expect(made.begun).toEqual([])
      expect(made.holds[0]?.released).toBe(1)
    }
  })

  it('ends with an abort, and the sheet is closed', async () => {
    const made = setup()
    const { result } = await asked(made)
    made.controller.abort()
    made.opens[0]?.answer('cancelled')
    await expect(result).resolves.toEqual({ kind: 'closed' })
    expect(made.holds[0]?.released).toBe(1)
  })

  it('is never taken for a tab that is gone, and no sheet is shown', async () => {
    const made = setup({ gone: true })
    await expect(made.shown()).resolves.toEqual({ kind: 'closed' })
    expect(made.holds).toEqual([])
    expect(made.opens).toEqual([])
  })

  it('lists no row and says the payments are not ready when the runner has not started', async () => {
    const made = setup({ noRunner: true })
    const { result } = await asked(made)
    expect(made.bodyOf().routes).toEqual([])
    expect(made.bodyOf().notice).toBe(NOT_READY_WORDS)
    made.opens[0]?.answer('reject')
    await result
  })
})

describe('the deadline the site set', () => {
  it('offers the routes expected to finish before it, and none that would end after it', async () => {
    const early = setup({ deadlineIn: 61_000 })
    const shown = await asked(early)
    expect(early.bodyOf().routes).toHaveLength(2)
    early.opens[0]?.answer('reject')
    await shown.result

    const late = setup({ deadlineIn: 59_000 })
    const none = await asked(late)
    expect(late.bodyOf().routes).toEqual([])
    expect(late.bodyOf().notice).toBe(TOO_LATE_WORDS)
    expect(late.bodyOf().selected).toBeUndefined()
    late.opens[0]?.answer('reject')
    await none.result
  })

  it('keeps a route of two legs to its worst case, since the second leg is refused once the deadline has passed and the first has moved the funds', async () => {
    const hops = (): Facilitator[] => [hop('hop-a', 'ETH', 'DAI', { expected: 600, worst: 3600 }), hop('hop-b', 'DAI', 'USDC', { expected: 600, worst: 3600 })]
    const open = setup({ only: hops })
    const listed = await asked(open)
    expect(open.bodyOf().routes).toHaveLength(1)
    open.opens[0]?.answer('reject')
    await listed.result

    const tight = setup({ only: hops, deadlineIn: 1_500_000 })
    const none = await asked(tight)
    expect(tight.bodyOf().routes).toEqual([])
    expect(tight.bodyOf().notice).toBe(TOO_LATE_WORDS)
    tight.opens[0]?.answer('reject')
    await none.result

    const roomy = setup({ only: hops, deadlineIn: 7_300_000 })
    const kept = await asked(roomy)
    expect(roomy.bodyOf().routes).toHaveLength(1)
    roomy.opens[0]?.answer('reject')
    await kept.result
  })

  it('hands the deadline to the runner with the payment, and none when the page set none', async () => {
    const dated = setup({ deadlineIn: 600_000 })
    const first = await asked(dated)
    ;(dated.opens[0] as Opened).payment.pay(first.pay)
    dated.opens[0]?.answer('confirm')
    await first.result
    expect((dated.begun[0] as ConfirmedPayment).deadlineAt).toBe(NOW + 600_000)

    const open = setup()
    const second = await asked(open)
    ;(open.opens[0] as Opened).payment.pay(second.pay)
    open.opens[0]?.answer('confirm')
    await second.result
    expect(open.begun[0] as ConfirmedPayment).not.toHaveProperty('deadlineAt')
  })

  it('refuses Pay for a row that is now expected to finish after the deadline, though the deadline has not passed, and starts nothing', async () => {
    const made = setup({ deadlineIn: 120_000 })
    const { result, pay } = await asked(made)
    made.clock.at = NOW + 70_000
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await made.until(() => made.opens.length > 1)
    expect(made.begun).toEqual([])
    expect(made.opens[1]?.payment.frame().body.notice).toBe(TOO_LATE_WORDS)
    made.opens[1]?.answer('reject')
    await result
  })

  it('pays nothing once it has passed: Pay draws the sheet again with no row to pay, and starts nothing', async () => {
    const made = setup({ deadlineIn: 120_000 })
    const { result, pay } = await asked(made)
    made.clock.at = NOW + 120_000
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await made.until(() => made.opens.length > 1)
    expect(made.begun).toEqual([])
    expect(made.opens[1]?.payment.frame().body.notice).toBe(DEADLINE_PASSED_WORDS)
    expect(made.bodyOf(1).routes).toEqual([])
    expect(made.bodyOf(1).selected).toBeUndefined()
    made.opens[1]?.answer('reject')
    await expect(result).resolves.toEqual({ kind: 'closed' })
  })
})
