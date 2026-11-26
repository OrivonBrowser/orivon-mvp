// The closure the isolated world hands the installer: it asks main over `compat.nostr`, and it never rejects, because an error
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

const { nostrRequestBridge } = await import('../expose-nostr.js')

beforeEach(() => {
  sent.calls = []
  sent.answer = undefined
  sent.failure = undefined
})

describe('the request closure', () => {
  it('sends the method and params over compat.nostr with no budget of the page, so an Account that takes as long as it needs is waited for', async () => {
    sent.answer = { ok: true, result: 'key' }
    expect(await nostrRequestBridge('getPublicKey', undefined)).toEqual({ ok: true, result: 'key' })
    expect(await nostrRequestBridge('signEvent', [{ kind: 1 }])).toEqual({ ok: true, result: 'key' })
    expect(sent.calls).toEqual([
      { method: 'compat.nostr', payload: { method: 'getPublicKey' }, timeoutMs: NO_BUDGET },
      { method: 'compat.nostr', payload: { method: 'signEvent', params: [{ kind: 1 }] }, timeoutMs: NO_BUDGET }
    ])
  })

  it('hands a reply that carries an error code through as data', async () => {
    sent.answer = { ok: false, code: 'denied', message: 'User rejected the request.' }
    expect(await nostrRequestBridge('getPublicKey', undefined)).toEqual({ ok: false, code: 'denied', message: 'User rejected the request.' })
  })

  it('never rejects: a refused frame is denied, too many requests is limit and anything else is internal without its words', async () => {
    sent.failure = Object.assign(new Error('refused'), { code: 'denied' })
    expect(await nostrRequestBridge('getPublicKey', undefined)).toMatchObject({ ok: false, code: 'denied' })
    sent.failure = Object.assign(new Error('busy'), { code: 'limit' })
    expect(await nostrRequestBridge('getPublicKey', undefined)).toMatchObject({ ok: false, code: 'limit' })
    sent.failure = Object.assign(new Error('/home/person/secret'), { code: 'timeout' })
    expect(await nostrRequestBridge('getPublicKey', undefined)).toEqual({ ok: false, code: 'internal', message: 'Internal error' })
    sent.failure = 'a string'
    expect(await nostrRequestBridge('getPublicKey', undefined)).toEqual({ ok: false, code: 'internal', message: 'Internal error' })
  })
})
