import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_BUDGET } from '../../../main/channels.js'

// ./pay.ts's closures run in the isolated world: the click check, one `pay.request` round trip, then the `pay.status` watch.
const invoke = vi.fn()
vi.mock('electron', () => ({ ipcRenderer: { invoke: (...args: unknown[]) => invoke(...args) } }))

const { payRequestBridge } = await import('../pay.js')
const { TIMEOUT_MS } = await import('../control-call.js')

const ok = (result: unknown): { id: string, ok: true, result: unknown } => ({ id: 'r', ok: true, result })
const refused = (code: string): { id: string, ok: false, code: string, message: string } => ({ id: 'r', ok: false, code, message: 'no' })
const RECEIPT = { accepted: 0, txid: '0xabc' }
const REQUEST = { amount: { value: '25.00', unit: 'USD' }, accepts: [{ code: 'ETH_0_1', to: '0x52908400098527886E0F7030069857D2E4169EE7' }] }
const sent = (): Array<{ method: string, payload: unknown, timeoutMs: number }> => invoke.mock.calls.map((entry) => entry[1] as { method: string, payload: unknown, timeoutMs: number })
const active = (isActive: boolean): void => { vi.stubGlobal('navigator', { userActivation: { isActive } }) }

beforeEach(() => { invoke.mockReset(); active(true) })
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('payRequestBridge: the click', () => {
  it('sends nothing when the isolated world saw no user activation', async () => {
    active(false)
    await expect(payRequestBridge(REQUEST)).rejects.toMatchObject({ code: 'denied' })
    expect(invoke).not.toHaveBeenCalled()
  })

  it('sends nothing when there is no userActivation at all', async () => {
    vi.stubGlobal('navigator', {})
    await expect(payRequestBridge(REQUEST)).rejects.toMatchObject({ code: 'denied' })
    expect(invoke).not.toHaveBeenCalled()
  })

  it('skips the check for the hidden host of an app, and lets main say unavailable', async () => {
    active(false)
    invoke.mockResolvedValueOnce(refused('unavailable'))
    await expect(payRequestBridge(REQUEST, false)).rejects.toMatchObject({ code: 'unavailable' })
    expect(sent().map((call) => call.method)).toEqual(['pay.request'])
  })
})

describe('payRequestBridge: the round trip and the watch', () => {
  it('sends the request alone, with no budget of the page, then polls from the status it last read until paid', async () => {
    invoke
      .mockResolvedValueOnce(ok({ id: 'pay_1' }))
      .mockResolvedValueOnce(ok({ status: 'asking' }))
      .mockResolvedValueOnce(ok({ status: 'paying' }))
      .mockResolvedValueOnce(ok({ status: 'paid', receipt: RECEIPT }))
    const payment = await payRequestBridge(REQUEST)
    expect(payment.id).toBe('pay_1')
    await expect(payment.done).resolves.toEqual(RECEIPT)
    await expect(payment.closed).resolves.toBeUndefined()
    expect(sent()).toEqual([
      expect.objectContaining({ method: 'pay.request', payload: { request: REQUEST }, timeoutMs: NO_BUDGET }),
      expect.objectContaining({ method: 'pay.status', payload: { id: 'pay_1' }, timeoutMs: TIMEOUT_MS.payStatus }),
      expect.objectContaining({ method: 'pay.status', payload: { id: 'pay_1', since: 'asking' } }),
      expect.objectContaining({ method: 'pay.status', payload: { id: 'pay_1', since: 'paying' } })
    ])
  })

  it('rejects done with denied and one message for an unpaid end, and settles closed', async () => {
    invoke.mockResolvedValueOnce(ok({ id: 'pay_1' })).mockResolvedValueOnce(ok({ status: 'denied' }))
    const payment = await payRequestBridge(REQUEST)
    await expect(payment.done).rejects.toMatchObject({ code: 'denied', message: 'orivon.pay: the payment was not made' })
    await expect(payment.closed).resolves.toBeUndefined()
  })

  it('rejects done with unreachable and one message for a payment that did not complete, and for a paid answer with no receipt', async () => {
    invoke.mockResolvedValueOnce(ok({ id: 'pay_1' })).mockResolvedValueOnce(ok({ status: 'failed' }))
    const failed = await payRequestBridge(REQUEST)
    await expect(failed.done).rejects.toMatchObject({ code: 'unreachable', message: 'orivon.pay: the payment did not complete' })
    invoke.mockResolvedValueOnce(ok({ id: 'pay_2' })).mockResolvedValueOnce(ok({ status: 'paid' }))
    const hollow = await payRequestBridge(REQUEST)
    await expect(hollow.done).rejects.toMatchObject({ code: 'unreachable' })
  })

  it('rejects done with internal for a status the browser does not define', async () => {
    invoke.mockResolvedValueOnce(ok({ id: 'pay_1' })).mockResolvedValueOnce(ok({ status: 'refunded' }))
    const payment = await payRequestBridge(REQUEST)
    await expect(payment.done).rejects.toMatchObject({ code: 'internal' })
  })

  it('asks again after a local timeout, and after a pause when called too often', async () => {
    vi.useFakeTimers()
    invoke
      .mockResolvedValueOnce(ok({ id: 'pay_1' }))
      .mockResolvedValueOnce(refused('timeout'))
      .mockResolvedValueOnce(refused('limit'))
      .mockResolvedValueOnce(ok({ status: 'denied' }))
    const payment = await payRequestBridge(REQUEST)
    payment.done.catch(() => {})
    await vi.advanceTimersByTimeAsync(2_000)
    await expect(payment.done).rejects.toMatchObject({ code: 'denied' })
    expect(sent().filter((call) => call.method === 'pay.status')).toHaveLength(3)
  })

  it('passes any other failure of a poll to done, and the watch ends', async () => {
    invoke.mockResolvedValueOnce(ok({ id: 'pay_1' })).mockResolvedValueOnce(refused('unavailable'))
    const payment = await payRequestBridge(REQUEST)
    await expect(payment.done).rejects.toMatchObject({ code: 'unavailable' })
    await expect(payment.closed).resolves.toBeUndefined()
  })

  it('reads the status once on request, without waiting for a change', async () => {
    invoke.mockResolvedValueOnce(ok({ id: 'pay_1' })).mockReturnValue(new Promise(() => {}))
    const payment = await payRequestBridge(REQUEST)
    invoke.mockResolvedValueOnce(ok({ status: 'paying' }))
    await expect(payment.status()).resolves.toBe('paying')
  })

  it('close settles closed and leaves the watch, and so the payment, running', async () => {
    let answer: (value: unknown) => void = () => {}
    invoke.mockResolvedValueOnce(ok({ id: 'pay_1' })).mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    const payment = await payRequestBridge(REQUEST)
    await payment.close()
    await expect(payment.closed).resolves.toBeUndefined()
    answer(ok({ status: 'paid', receipt: RECEIPT }))
    await expect(payment.done).resolves.toEqual(RECEIPT)
  })

  it('raises nothing unhandled when the page never reads done', async () => {
    const unhandled: unknown[] = []
    const listener = (reason: unknown): void => { unhandled.push(reason) }
    process.on('unhandledRejection', listener)
    try {
      invoke.mockResolvedValueOnce(ok({ id: 'pay_1' })).mockResolvedValueOnce(ok({ status: 'denied' }))
      await payRequestBridge(REQUEST)
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', listener)
    }
  })
})
