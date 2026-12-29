import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Facilitator } from '../../../payments/facilitator.js'
import type { Leg } from '../../../payments/types.js'
import { ADDRESSES } from '../../../protocols/address.js'
import { AMOUNTS_CHANGED_WORDS, BUSY_WORDS, DEADLINE_PASSED_WORDS, FULL_WORDS, KEPT_FULL_WORDS, NO_ROUTE_WORDS, NOT_PREPARED_WORDS, NOT_READY_WORDS, NOT_STARTED_WORDS, PRICE_CHANGED_WORDS, REFRESH_MARGIN_MS, TOO_LATE_WORDS } from '../ask-payment.js'
import { ADDRESS_WAIT_NOW } from '../payments-view.js'
import type { ConfirmedPayment } from '../runner.js'
import { NOW, SITE, PAYEE, OWN, ETH, USDC, DAI, hop, setup, NEVER_CUSTODIAL, asked, PAYING_WORDS } from './ask-payment-rig.js'
import type { Opened, Ready } from './ask-payment-rig.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

describe('the rows of the sheet', () => {
  afterEach(() => { ADDRESSES.learnSchemes(() => undefined) })

  it('lists the routes ranked, the first selected, with the rule line and the amount, and asks on the tab that held the page', async () => {
    const made = setup({ rules: NEVER_CUSTODIAL })
    const { result } = await asked(made)
    const body = made.bodyOf()
    expect(body.amount).toBe('25.00 USD')
    expect(body.rule).toBe('Your rule: Ethereum payments never custodial')
    expect(body.routes.map((row) => row.number)).toEqual([1, 2])
    expect(body.routes[0]).toMatchObject({ account: 'Main account', path: expect.stringMatching(/^[0-9.]+ ETH \(Ethereum\) -> USDC \(dex-a\)$/), to: '0x2222..2222', toFull: PAYEE, broken: undefined })
    expect(body.routes[1]?.broken).toBe('breaks your rule: never custodial')
    expect(body.selected).toBe(body.routes[0]?.id)
    expect(body.canWaive).toBe(true)
    expect(made.opens[0]?.spec).toMatchObject({ asker: { kind: 'site', origin: 'shop.eth', scoreLevel: 4 }, verb: 'pay 25.00 USD', code: 'PAY_0_1', confirmLabel: 'Pay with 1', risk: 'medium' })
    made.opens[0]?.answer('reject')
    await expect(result).resolves.toEqual({ kind: 'closed' })
  })

  it('names the site as the address bar spells it, while the payment is made for the origin', async () => {
    ADDRESSES.learnSchemes(() => 'ipfs')
    const made = setup()
    const { result, pay } = await asked(made)
    expect(made.opens[0]?.spec.asker).toMatchObject({ kind: 'site', origin: 'ipfs://shop.eth' })
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await result
    expect(made.begun[0]?.payer).toEqual({ origin: SITE, sender: 7 })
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
    expect(made.bodyOf().notice).toBe(`Nothing you hold can pay this right now. ${PAYING_WORDS}`)
    made.opens[0]?.answer('reject')
    await result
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

  it('says what leaves the wallet now and what it was when preparing raises it', async () => {
    const made = setup()
    made.prepared.current = () => ({ input: 2n * 10n ** 18n })
    const { result, pay } = await asked(made)
    const before = made.bodyOf().routes[0]?.path.split(' -> ')[0]
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await made.until(() => made.opens.length > 1)
    const after = made.bodyOf(1).routes[0]?.path.split(' -> ')[0]
    expect(after).toBe('2 ETH (Ethereum)')
    expect(made.opens[1]?.payment.frame().body.notice).toBe(`${AMOUNTS_CHANGED_WORDS} It now takes ${String(after)}, not ${String(before)}.`)
    made.opens[1]?.answer('reject')
    await expect(result).resolves.toEqual({ kind: 'closed' })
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
    expect(made.opens[1]?.payment.frame().body.notice).toContain(AMOUNTS_CHANGED_WORDS)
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

  it.each([
    ['private', NOT_STARTED_WORDS],
    ['busy', BUSY_WORDS],
    ['full', FULL_WORDS]
  ] as const)('draws the sheet again with words that fit why the runner cannot start the payment (%s)', async (reason, words) => {
    const made = setup()
    made.state.beginFails = true
    made.state.beginReason = reason
    const { result, pay } = await asked(made)
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await made.until(() => made.opens.length > 1)
    expect(made.opens[1]?.payment.frame().body.notice).toBe(words)
    made.opens[1]?.answer('reject')
    await result
  })

  it('does not send the person to dismiss a payment that was let go, which has no Dismiss: the words say that a payment still going ends by itself', () => {
    expect(FULL_WORDS).toMatch(/Dismiss a payment that stopped.*wait for one that is still going to end/)
  })

  it('says that no stopped payment can be dropped, and what to dismiss, when the file is full of payments that keep a send or a swap', async () => {
    const made = setup()
    made.state.beginFails = true
    made.state.beginKept = true
    const { result, pay } = await asked(made)
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await made.until(() => made.opens.length > 1)
    expect(made.opens[1]?.payment.frame().body.notice).toBe(KEPT_FULL_WORDS)
    expect(KEPT_FULL_WORDS).not.toBe(NOT_STARTED_WORDS)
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
    expect(words()).toBe('Waiting for an earlier payment from this address to go through')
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

  it('is free while the runner has a step waiting for something else than a signature on this tab, and is held again when the payment goes on', async () => {
    const made = setup()
    made.state.ends = true
    const { result, pay } = await asked(made)
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await result
    made.state.status = 'waiting'
    made.state.icon = 'waiting'
    made.changes.forEach((listener) => { listener() })
    expect(made.holds.map((hold) => hold.released)).toEqual([1])
    made.changes.forEach((listener) => { listener() })
    expect(made.holds).toHaveLength(1)
    made.state.status = 'running'
    made.state.icon = 'asking'
    made.changes.forEach((listener) => { listener() })
    expect(made.holds.map((hold) => hold.released)).toEqual([1, 0])
    made.changes.forEach((listener) => { listener() })
    expect(made.holds).toHaveLength(2)
    made.state.status = 'stopped'
    made.changes.forEach((listener) => { listener() })
    expect(made.holds.map((hold) => hold.released)).toEqual([1, 1])
    expect(made.changes).toEqual([])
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
