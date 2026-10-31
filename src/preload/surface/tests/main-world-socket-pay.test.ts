import { describe, expect, it } from 'vitest'
import { PAY_LIMITS } from '../../../contracts/index.js'
import type { PaymentReceipt, PaymentRequest } from '../../../contracts/index.js'
import type { MainWorldPayBridge } from '../main-world-bridges.js'
import { LIMITS, asPage, fakeBridge, fakeSocketBridgeResult, installWithStreams } from './main-world-socket.test-helpers.js'

// `orivon.pay`'s installOrivon wiring: the request is copied out of what the page built before anything crosses, and the handle
// that comes back is frozen, reads one receipt and cannot leave an unhandled rejection behind.

interface OrivonPaySurface {
  pay: (request: unknown) => Promise<{
    id: string
    status: () => Promise<string>
    done: Promise<PaymentReceipt>
    closed: Promise<void>
    close: () => Promise<void>
  }>
}

const ETH_TO = '0x52908400098527886E0F7030069857D2E4169EE7'
const REQUEST: PaymentRequest = { amount: { value: '25.00', unit: 'USD' }, accepts: [{ code: 'ETH_0_1', asset: 'USDC', to: ETH_TO }], reference: 'order-1', deadline: '2026-10-18T20:00Z' }
const RECEIPT: PaymentReceipt = { accepted: 0, txid: '0xabc' }

function handle (over: Partial<MainWorldPayBridge> = {}): MainWorldPayBridge {
  return { id: 'pay_1', status: async () => 'asking', done: new Promise<PaymentReceipt>(() => {}), closed: new Promise<void>(() => {}), close: async () => {}, ...over }
}

function install (bridge: ReturnType<typeof fakeBridge>): OrivonPaySurface {
  const target: Record<string, unknown> = {}
  installWithStreams(bridge, LIMITS, target)
  return asPage(target.orivon) as unknown as OrivonPaySurface
}

function world (made: MainWorldPayBridge = handle()) {
  const bridge = fakeBridge(fakeSocketBridgeResult())
  const sent: unknown[] = []
  bridge.payRequest = async (request) => { sent.push(request); return made }
  return { orivon: install(bridge), sent }
}

describe('installOrivon: orivon.pay', () => {
  it('is on window.orivon and hands the bridge a copy of the request, equal to what the page wrote', async () => {
    const { orivon, sent } = world()
    expect(typeof orivon.pay).toBe('function')
    const payment = await orivon.pay(REQUEST)
    expect(payment.id).toBe('pay_1')
    expect(sent).toEqual([REQUEST])
    expect(sent[0]).not.toBe(REQUEST)
  })

  it('leaves out an optional field the page did not write, and carries none the page added', async () => {
    const { orivon, sent } = world()
    await orivon.pay({ amount: { value: '1', unit: 'USD', note: 'x' }, accepts: [{ code: 'BTC_0_1', to: 'bc1q', extra: 1 }], tip: 5 })
    expect(sent).toEqual([{ amount: { value: '1', unit: 'USD' }, accepts: [{ code: 'BTC_0_1', to: 'bc1q' }] }])
  })

  it('never runs a getter or a toString the page built: only own data properties are read', async () => {
    const { orivon, sent } = world()
    let ran = 0
    const request = { amount: { value: '1', unit: 'USD' }, accepts: [{ code: 'BTC_0_1', to: 'bc1q' }] }
    Object.defineProperty(request.amount, 'unit', { get () { ran += 1; return 'USD' }, enumerable: true })
    await expect(orivon.pay(request)).rejects.toMatchObject({ code: 'invalid' })
    await expect(orivon.pay({ amount: { value: { toString: () => { ran += 1; return '1' } }, unit: 'USD' }, accepts: request.accepts })).rejects.toMatchObject({ code: 'invalid' })
    expect(ran).toBe(0)
    expect(sent).toEqual([])
  })

  it.each([
    ['no request', undefined],
    ['a string', 'ten dollars'],
    ['no amount', { accepts: REQUEST.accepts }],
    ['an amount that is a number', { amount: 25, accepts: REQUEST.accepts }],
    ['a value that is a number', { amount: { value: 25, unit: 'USD' }, accepts: REQUEST.accepts }],
    ['no accepts', { amount: REQUEST.amount }],
    ['accepts that is not a list', { amount: REQUEST.amount, accepts: { length: 1, 0: REQUEST.accepts[0] } }],
    ['an empty list', { amount: REQUEST.amount, accepts: [] }],
    ['a code that is a number', { amount: REQUEST.amount, accepts: [{ code: 1, to: ETH_TO }] }],
    ['a reference that is a number', { ...REQUEST, reference: 5 }]
  ])('refuses %s with invalid, before the bridge is called', async (_name, request) => {
    const { orivon, sent } = world()
    await expect(orivon.pay(request)).rejects.toMatchObject({ code: 'invalid' })
    expect(sent).toEqual([])
  })

  it('accepts as many ways to be paid as the contract allows and refuses one more', async () => {
    const { orivon, sent } = world()
    expect(PAY_LIMITS.accepts).toBe(8)
    const accepts = (count: number) => Array.from({ length: count }, () => REQUEST.accepts[0])
    await orivon.pay({ amount: REQUEST.amount, accepts: accepts(PAY_LIMITS.accepts) })
    await expect(orivon.pay({ amount: REQUEST.amount, accepts: accepts(PAY_LIMITS.accepts + 1) })).rejects.toMatchObject({ code: 'invalid' })
    expect(sent).toHaveLength(1)
  })

  it('gives back a frozen handle whose done reads the receipt field by field', async () => {
    const { orivon } = world(handle({ done: Promise.resolve({ ...RECEIPT, secret: 'x' } as PaymentReceipt) }))
    const payment = await orivon.pay(REQUEST)
    expect(Object.isFrozen(payment)).toBe(true)
    await expect(payment.done).resolves.toEqual(RECEIPT)
    expect(Object.isFrozen(await payment.done)).toBe(true)
  })

  it('reads a Lightning receipt, and refuses one that proves nothing', async () => {
    const preimage = 'ab'.repeat(32)
    const paid = await world(handle({ done: Promise.resolve({ accepted: 1, preimage }) })).orivon.pay(REQUEST)
    await expect(paid.done).resolves.toEqual({ accepted: 1, preimage })
    const hollow = await world(handle({ done: Promise.resolve({ accepted: 1 } as PaymentReceipt) })).orivon.pay(REQUEST)
    await expect(hollow.done).rejects.toMatchObject({ code: 'internal' })
  })

  it('rejects done with the browser\'s one answer for an unpaid end, and raises nothing unhandled when the page never reads it', async () => {
    const unhandled: unknown[] = []
    const listener = (reason: unknown): void => { unhandled.push(reason) }
    process.on('unhandledRejection', listener)
    try {
      const failing = Object.assign(new Error('orivon.pay: the payment was not made'), { name: 'OrivonError', code: 'denied' })
      const payment = await world(handle({ done: Promise.reject(failing) })).orivon.pay(REQUEST)
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(unhandled).toEqual([])
      await expect(payment.done).rejects.toMatchObject({ code: 'denied' })
    } finally {
      process.off('unhandledRejection', listener)
    }
  })

  it('reads the status through the bridge and closes only the page\'s watch', async () => {
    let closed = 0
    const { orivon } = world(handle({ status: async () => 'paying', close: async () => { closed += 1 } }))
    const payment = await orivon.pay(REQUEST)
    const { status, close } = asPage({ status: payment.status, close: payment.close })
    await expect(status()).resolves.toBe('paying')
    await close()
    expect(closed).toBe(1)
  })

  it('settles closed when the bridge\'s does', async () => {
    const { orivon } = world(handle({ closed: Promise.resolve() }))
    const payment = await orivon.pay(REQUEST)
    await expect(payment.closed).resolves.toBeUndefined()
  })

  it('rejects with what the bridge refused: a call with no click reads denied', async () => {
    const bridge = fakeBridge(fakeSocketBridgeResult())
    bridge.payRequest = async () => { throw Object.assign(new Error('orivon.pay needs a click or key press in the page'), { name: 'OrivonError', code: 'denied' }) }
    await expect(install(bridge).pay(REQUEST)).rejects.toMatchObject({ code: 'denied' })
  })
})
