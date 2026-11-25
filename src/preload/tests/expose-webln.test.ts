// The closure the isolated world hands the installer: it starts a payment over compat.webln, follows it with long polls the way orivon.pay
// does, and never rejects, because an error thrown over `contextBridge` arrives without its words.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_BUDGET } from '../../main/channels.js'

const sent = vi.hoisted(() => ({ calls: [] as Array<{ method: string, payload: unknown, timeoutMs: number }>, answers: [] as unknown[], active: true }))

vi.mock('electron', () => ({ contextBridge: {} }))
vi.mock('../surface/control-call.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../surface/control-call.js')>(),
  call: async (method: string, payload: unknown, timeoutMs: number) => {
    sent.calls.push({ method, payload, timeoutMs })
    const next = sent.answers.shift()
    if (next instanceof Error) throw next
    return next
  }
}))

const { weblnSendPayment } = await import('../expose-webln.js')
const PREIMAGE = 'ab'.repeat(32)
const failure = (code: string): Error => Object.assign(new Error('transport'), { code })

beforeEach(() => {
  sent.calls = []
  sent.answers = []
  vi.stubGlobal('navigator', { userActivation: { isActive: true } })
})

describe('the sendPayment closure', () => {
  it('refuses at once, sending nothing, when the page has no click or key press to spend', async () => {
    vi.stubGlobal('navigator', { userActivation: { isActive: false } })
    expect(await weblnSendPayment('lnbc1')).toEqual({ ok: false, message: 'A payment needs a click or key press in the page.' })
    vi.stubGlobal('navigator', {})
    expect(await weblnSendPayment('lnbc1')).toMatchObject({ ok: false })
    expect(sent.calls).toEqual([])
  })

  it('starts the payment with one call and no budget of the page, then follows it from the status it last read until the preimage comes', async () => {
    sent.answers = [{ ok: true, result: { id: 'pay_1' } }, { ok: true, result: { status: 'asking' } }, { ok: true, result: { status: 'paying' } }, { ok: true, result: { preimage: PREIMAGE } }]
    expect(await weblnSendPayment('lnbc1')).toEqual({ ok: true, result: { preimage: PREIMAGE } })
    expect(sent.calls).toEqual([
      { method: 'compat.webln', payload: { method: 'sendPayment', params: { invoice: 'lnbc1' } }, timeoutMs: NO_BUDGET },
      { method: 'compat.webln', payload: { method: 'status', params: { id: 'pay_1' } }, timeoutMs: 30_000 },
      { method: 'compat.webln', payload: { method: 'status', params: { id: 'pay_1', since: 'asking' } }, timeoutMs: 30_000 },
      { method: 'compat.webln', payload: { method: 'status', params: { id: 'pay_1', since: 'paying' } }, timeoutMs: 30_000 }
    ])
  })

  it('hands the words of main\'s refusal through, at the start and in the middle', async () => {
    sent.answers = [{ ok: false, code: -32000, message: 'This invoice has expired.' }]
    expect(await weblnSendPayment('lnbc1')).toEqual({ ok: false, message: 'This invoice has expired.' })
    sent.answers = [{ ok: true, result: { id: 'pay_1' } }, { ok: false, code: -32000, message: 'The payment was not made.' }]
    expect(await weblnSendPayment('lnbc1')).toEqual({ ok: false, message: 'The payment was not made.' })
  })

  it('asks again after a local timeout, and after a wait when it called too often', async () => {
    vi.useFakeTimers()
    sent.answers = [{ ok: true, result: { id: 'pay_1' } }, failure('timeout'), failure('limit'), { ok: true, result: { preimage: PREIMAGE } }]
    const pending = weblnSendPayment('lnbc1')
    await vi.advanceTimersByTimeAsync(1_500)
    expect(await pending).toEqual({ ok: true, result: { preimage: PREIMAGE } })
    expect(sent.calls.filter((entry) => (entry.payload as { method: string }).method === 'status')).toHaveLength(3)
    vi.useRealTimers()
  })

  it('never rejects: a refused frame is the denied words, no provider is not supported, anything else the unreachable words without its own', async () => {
    sent.answers = [failure('denied')]
    expect(await weblnSendPayment('lnbc1')).toEqual({ ok: false, message: 'The payment was not made.' })
    sent.answers = [failure('unavailable')]
    expect(await weblnSendPayment('lnbc1')).toEqual({ ok: false, message: 'not supported' })
    sent.answers = [Object.assign(new Error('/home/person/secret'), { code: 'internal' })]
    expect(await weblnSendPayment('lnbc1')).toEqual({ ok: false, message: 'The payment did not complete.' })
    sent.answers = [{ ok: true, result: { id: 'pay_1' } }, { ok: true, result: { status: 'surprise' } }]
    expect(await weblnSendPayment('lnbc1')).toEqual({ ok: false, message: 'The payment did not complete.' })
    sent.answers = [{ ok: true, result: {} }]
    expect(await weblnSendPayment('lnbc1')).toEqual({ ok: false, message: 'The payment did not complete.' })
  })
})
