import { describe, expect, it } from 'vitest'
import type { PaymentRequest } from '../../../contracts/index.js'
import { fail } from '../../../broker/errors.js'
import { createLinkPayer } from '../pay-link.js'
import { createPayRequests } from '../pay-request.js'
import type { InternalBegin } from '../pay-request.js'
import { PAYEES } from './payees.js'
import type { PaymentSheetResult } from '../pay-sheet.js'

const MERCHANT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const REQUEST: PaymentRequest = { amount: { value: '0.001', unit: 'BTC' }, accepts: [{ code: 'BTC_0_1', to: MERCHANT }], reference: 'Order: 1042' }
const TAB = { id: 3 }
const INPUT = { fresh: true, giveBack: () => {} }

function setup (begin: (call: InternalBegin) => Promise<{ id: string }> = async () => ({ id: 'pay_1' }), stillOn = true) {
  const begun: InternalBegin[] = []
  const pay = createLinkPayer({
payee: () => PAYEES,     requests: { beginInternal: async (call) => { begun.push(call); return await begin(call) } },
    now: () => 1_800_000_000_000,
    stillOn: () => stillOn,
    log: () => {}
  })
  return { pay, begun }
}

describe('a link\'s request handed to the payment gate', () => {
  it('reads the request as a page\'s would be and begins it for the tab and origin that held the link', async () => {
    const { pay, begun } = setup()
    await expect(pay({ tab: TAB, origin: 'https://shop.example' }, REQUEST, 'Pay links', INPUT)).resolves.toEqual({ kind: 'begun' })
    expect(begun).toHaveLength(1)
    expect(begun[0]).toMatchObject({ origin: 'https://shop.example', sender: TAB, offer: { amount: { value: '0.001', unit: 'BTC' }, reference: 'Order: 1042', accepts: [{ index: 0, to: MERCHANT }] } })
    expect(begun[0]?.ask.accepts).toHaveLength(1)
  })

  it('hands the gate the name of the integration that read the link, as the one whose reading the amount is', async () => {
    const { pay, begun } = setup()
    await pay({ tab: TAB, origin: 'https://shop.example' }, REQUEST, 'Pay links', INPUT)
    expect(begun[0]?.offer.amountBy).toBe('Pay links')
  })

  it('holds a right that no one takes back, and never abandons the call', async () => {
    const { pay, begun } = setup()
    await pay({ tab: TAB, origin: 'https://shop.example' }, REQUEST, 'Pay links', INPUT)
    const call = begun[0] as InternalBegin
    const grant = await call.grant()
    expect(grant.signal.aborted).toBe(false)
    expect(call.abandoned.aborted).toBe(false)
    expect(() => { grant.release(); grant.release() }).not.toThrow()
  })

  it('passes the tab\'s own check that the page is still the one that asked', async () => {
    const left = setup(undefined, false)
    await left.pay({ tab: TAB, origin: 'https://shop.example' }, REQUEST, 'Pay links', INPUT)
    expect(left.begun[0]?.stillOn?.()).toBe(false)
  })

  it('refuses a request that does not read, without asking the gate', async () => {
    const { pay, begun } = setup()
    const bad: PaymentRequest = { amount: { value: '0.001', unit: 'BTC' }, accepts: [{ code: 'BTC_0_1', to: 'not an address' }] }
    await expect(pay({ tab: TAB, origin: 'https://shop.example' }, bad, 'Pay links', INPUT)).resolves.toEqual({ kind: 'refused', why: 'unreadable' })
    expect(begun).toEqual([])
  })

  it('tells an address nobody could judge from one that does not read', async () => {
    const pay = createLinkPayer({ payee: () => async () => await Promise.resolve('unjudged'), requests: { beginInternal: async () => await Promise.reject(new Error('not asked')) }, now: () => 1_800_000_000_000, stillOn: () => true, log: () => {} })
    await expect(pay({ tab: TAB, origin: 'https://shop.example' }, REQUEST, 'Pay links', INPUT)).resolves.toEqual({ kind: 'refused', why: 'unjudged' })
  })

  it('refuses a request whose Ethereum payee is the zero address, as one that does not read', async () => {
    const { pay, begun } = setup()
    const zero: PaymentRequest = { amount: { value: '1', unit: 'ETH' }, accepts: [{ code: 'ETH_0_1', to: '0x0000000000000000000000000000000000000000' }] }
    await expect(pay({ tab: TAB, origin: 'https://shop.example' }, zero, 'Pay links', INPUT)).resolves.toEqual({ kind: 'refused', why: 'unreadable' })
    expect(begun).toEqual([])
  })

  it('names why the gate refused: a sheet already up is busy, a click not seen or a page gone is declined, anything else failed', async () => {
    for (const [code, why] of [['limit', 'busy'], ['denied', 'declined'], ['closed', 'declined'], ['unavailable', 'failed']] as const) {
      const { pay } = setup(async () => { throw fail(code, 'no') })
      await expect(pay({ tab: TAB, origin: 'https://shop.example' }, REQUEST, 'Pay links', INPUT)).resolves.toEqual({ kind: 'refused', why })
    }
    const { pay } = setup(async () => { throw new Error('boom') })
    await expect(pay({ tab: TAB, origin: 'https://shop.example' }, REQUEST, 'Pay links', INPUT)).resolves.toEqual({ kind: 'refused', why: 'failed' })
  })
})

describe('a link on a page whose files nothing checked, through the real gate', () => {
  /** The gate of `pay-request.ts` with a sheet that records what it was asked to show; `unprotected` is what the browser's trust says of the page the tab shows. */
  function gate (unprotected: boolean, origin = 'https://shop.example', over: { commitDuringTrust?: boolean } = {}) {
    const shown: Array<{ origin: string, unprotected: boolean }> = []
    const listeners = new Set<() => void>()
    const commit = (): void => { for (const listener of Array.from(listeners)) listener() }
    const requests = createPayRequests({
payee: () => PAYEES,       isTab: (sender) => sender === TAB,
      personInput: () => true,
      holdInput: () => () => () => {},
      watchDocument: (_tab, onChange) => { listeners.add(onChange); return () => { listeners.delete(onChange) } },
      servedUnprotected: async () => { if (over.commitDuringTrust === true) commit(); return unprotected },
      sheet: { show: async (call) => { shown.push({ origin: call.origin, unprotected: call.unprotected }); return await new Promise<PaymentSheetResult>(() => {}) } },
      notify: async () => {},
      privateSession: false,
      now: () => 1_800_000_000_000,
      randomId: () => 'pay_1',
      log: () => {}
    })
    const pay = createLinkPayer({ payee: () => PAYEES, requests, now: () => 1_800_000_000_000, stillOn: () => true, log: () => {} })
    return { pay, shown, from: { tab: TAB, origin } }
  }
  const settle = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)) }

  it('opens the sheet marked unprotected, which the sheet draws at the risk that takes two presses (ask-payment.test.ts)', async () => {
    const { pay, shown, from } = gate(true)
    await expect(pay(from, REQUEST, 'Pay links', INPUT)).resolves.toEqual({ kind: 'begun' })
    await settle()
    expect(shown).toEqual([{ origin: 'https://shop.example', unprotected: true }])
  })

  it('opens the sheet unmarked for a page whose files were checked', async () => {
    const { pay, shown, from } = gate(false)
    await expect(pay(from, REQUEST, 'Pay links', INPUT)).resolves.toEqual({ kind: 'begun' })
    await settle()
    expect(shown).toEqual([{ origin: 'https://shop.example', unprotected: false }])
  })

  it('opens no sheet, and reads as a payment the person declined, when the tab commits another document while the link\'s trust is read', async () => {
    const { pay, shown, from } = gate(false, 'https://shop.example', { commitDuringTrust: true })
    await expect(pay(from, REQUEST, 'Pay links', INPUT)).resolves.toEqual({ kind: 'refused', why: 'declined' })
    await settle()
    expect(shown).toEqual([])
  })

  it('still refuses a link on a page that is plain http to a name that is not this computer, as failed', async () => {
    const { pay, shown, from } = gate(true, 'http://shop.example')
    await expect(pay(from, REQUEST, 'Pay links', INPUT)).resolves.toEqual({ kind: 'refused', why: 'failed' })
    await settle()
    expect(shown).toEqual([])
  })
})
