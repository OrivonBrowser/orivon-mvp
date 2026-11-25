// The closure the isolated world hands the installer: it asks main over `compat.ethereum`, and it never rejects, because an error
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

const { ethereumEventsBridge, ethereumRequestBridge } = await import('../expose-ethereum.js')

beforeEach(() => {
  sent.calls = []
  sent.answer = undefined
  sent.failure = undefined
})

describe('the request closure', () => {
  it('sends the method and params over compat.ethereum with no budget of the page, so a wallet that takes as long as it needs is waited for', async () => {
    sent.answer = { ok: true, result: '0x1' }
    expect(await ethereumRequestBridge('eth_chainId', undefined)).toEqual({ ok: true, result: '0x1' })
    expect(await ethereumRequestBridge('personal_sign', ['0x01', '0x02'])).toEqual({ ok: true, result: '0x1' })
    expect(sent.calls).toEqual([
      { method: 'compat.ethereum', payload: { method: 'eth_chainId' }, timeoutMs: NO_BUDGET },
      { method: 'compat.ethereum', payload: { method: 'personal_sign', params: ['0x01', '0x02'] }, timeoutMs: NO_BUDGET }
    ])
  })

  it('hands a reply that carries an error code through as data', async () => {
    sent.answer = { ok: false, code: 4001, message: 'User rejected the request.' }
    expect(await ethereumRequestBridge('eth_requestAccounts', undefined)).toEqual({ ok: false, code: 4001, message: 'User rejected the request.' })
  })

  it('never rejects: a refused frame is 4100, too many requests is -32005 and anything else is -32603 without its words', async () => {
    sent.failure = Object.assign(new Error('refused'), { code: 'denied' })
    expect(await ethereumRequestBridge('eth_accounts', undefined)).toMatchObject({ ok: false, code: 4100 })
    sent.failure = Object.assign(new Error('busy'), { code: 'limit' })
    expect(await ethereumRequestBridge('eth_accounts', undefined)).toMatchObject({ ok: false, code: -32005 })
    sent.failure = Object.assign(new Error('/home/person/secret'), { code: 'timeout' })
    expect(await ethereumRequestBridge('eth_accounts', undefined)).toEqual({ ok: false, code: -32603, message: 'Internal error' })
    sent.failure = 'a string'
    expect(await ethereumRequestBridge('eth_accounts', undefined)).toEqual({ ok: false, code: -32603, message: 'Internal error' })
  })
})

describe('the events closure', () => {
  it('waits on compat.awaitEvent with no payload and a budget above the 25 s main waits, and sends no abandon message', async () => {
    sent.answer = [{ name: 'chainChanged', value: '0x1' }]
    expect(await ethereumEventsBridge()).toEqual({ kind: 'events', events: [{ name: 'chainChanged', value: '0x1' }] })
    expect(sent.calls).toEqual([{ method: 'compat.awaitEvent', payload: undefined, timeoutMs: 30_000 }])
    expect(30_000).toBeGreaterThan(25_000)
  })

  it('answers idle for a wait that found none, and for a transport timeout', async () => {
    sent.answer = null
    expect(await ethereumEventsBridge()).toEqual({ kind: 'idle' })
    sent.answer = []
    expect(await ethereumEventsBridge()).toEqual({ kind: 'idle' })
    sent.failure = Object.assign(new Error('late'), { code: 'timeout' })
    expect(await ethereumEventsBridge()).toEqual({ kind: 'idle' })
  })

  it('answers wait when the origin is calling too often, and stop for any final refusal, never rejecting', async () => {
    sent.failure = Object.assign(new Error('busy'), { code: 'limit' })
    expect(await ethereumEventsBridge()).toEqual({ kind: 'wait' })
    for (const code of ['denied', 'unavailable', 'invalid', 'internal']) {
      sent.failure = Object.assign(new Error(code), { code })
      expect(await ethereumEventsBridge(), code).toEqual({ kind: 'stop' })
    }
    sent.failure = 'a string'
    expect(await ethereumEventsBridge()).toEqual({ kind: 'stop' })
  })
})
