// The closure the isolated world hands the Bitcoin installer: it asks main over `compat.bitcoin`, and it never rejects, because an error
// thrown over `contextBridge` arrives without its `code`.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_BUDGET } from '../../main/channels.js'

const sent = vi.hoisted(() => ({ calls: [] as Array<{ method: string, payload: unknown, timeoutMs: number }>, answer: undefined as unknown, failure: undefined as unknown }))

vi.mock('electron', () => ({ contextBridge: {} }))
vi.mock('../surface/control-call.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../surface/control-call.js')>(),
  call: async (method: string, payload: unknown, timeoutMs: number) => {
    sent.calls.push({ method, payload, timeoutMs })
    if (sent.failure !== undefined) throw sent.failure
    return sent.answer
  }
}))

const { bitcoinRequestBridge } = await import('../expose-bitcoin.js')

beforeEach(() => {
  sent.calls = []
  sent.answer = undefined
  sent.failure = undefined
})

describe('the request closure', () => {
  it('sends the method and params over compat.bitcoin with no budget of the page, so a wallet that takes as long as it needs is waited for', async () => {
    sent.answer = { ok: true, result: { addresses: [] } }
    expect(await bitcoinRequestBridge('getAddresses', undefined)).toEqual({ ok: true, result: { addresses: [] } })
    expect(await bitcoinRequestBridge('signPsbt', { psbt: 'cHNidP8=', broadcast: true })).toEqual({ ok: true, result: { addresses: [] } })
    expect(sent.calls).toEqual([
      { method: 'compat.bitcoin', payload: { method: 'getAddresses' }, timeoutMs: NO_BUDGET },
      { method: 'compat.bitcoin', payload: { method: 'signPsbt', params: { psbt: 'cHNidP8=', broadcast: true } }, timeoutMs: NO_BUDGET }
    ])
  })

  it('hands a reply that carries an error code through as data', async () => {
    sent.answer = { ok: false, code: -32000, message: 'User rejected the request.' }
    expect(await bitcoinRequestBridge('getAddresses', undefined)).toEqual({ ok: false, code: -32000, message: 'User rejected the request.' })
  })

  it('never rejects: a refused frame is -32002, too many requests is -32603 in its words and anything else is -32603 without the cause', async () => {
    sent.failure = Object.assign(new Error('refused'), { code: 'denied' })
    expect(await bitcoinRequestBridge('getInfo', undefined)).toMatchObject({ ok: false, code: -32002 })
    sent.failure = Object.assign(new Error('busy'), { code: 'limit' })
    expect(await bitcoinRequestBridge('getInfo', undefined)).toEqual({ ok: false, code: -32603, message: 'Too many requests.' })
    sent.failure = Object.assign(new Error('/home/person/secret'), { code: 'timeout' })
    expect(await bitcoinRequestBridge('getInfo', undefined)).toEqual({ ok: false, code: -32603, message: 'Internal error' })
    sent.failure = 'a string'
    expect(await bitcoinRequestBridge('getInfo', undefined)).toEqual({ ok: false, code: -32603, message: 'Internal error' })
  })
})
