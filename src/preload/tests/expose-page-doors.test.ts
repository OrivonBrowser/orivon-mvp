// The list a view was built with, and the closures the doors ask main through: they never reject, because an error thrown over `contextBridge` arrives without its `code`.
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

const { doorsOf, doorRequestBridge, doorWaitBridge } = await import('../expose-page-doors.js')
const { pageDoorsArg, providePageDoors } = await import('../../main/shell/page-doors-list.js')

beforeEach(() => {
  sent.calls = []
  sent.answer = undefined
  sent.failure = undefined
})

describe('the list', () => {
  it('reads what main put on the command line, words that are not ASCII included, and nothing from an argument it cannot read', () => {
    const drawn = [{ name: 'fixture', title: 'Portefeuille é', icon: '', methods: ['sign'], failure: 'throws' as const, declined: { code: 1 }, absent: { code: 2 } }]
    providePageDoors(() => drawn)
    expect(doorsOf(['electron', pageDoorsArg() as string])).toEqual(drawn)
    providePageDoors(() => [])
    expect(pageDoorsArg()).toBeUndefined()
    for (const argv of [[], ['--orivon-page-doors=%%%'], ['--orivon-page-doors=e30=']]) expect(doorsOf(argv)).toEqual([])
  })
})

describe('the closures', () => {
  it('send a call with no budget of the page, and hand a reply through', async () => {
    sent.answer = { ok: false, code: 4001, message: 'no' }
    expect(await doorRequestBridge('fixture', 'sign', ['a'])).toEqual(sent.answer)
    expect(sent.calls).toEqual([{ method: 'door.request', payload: { door: 'fixture', method: 'sign', args: ['a'] }, timeoutMs: NO_BUDGET }])
  })

  it('never reject a call: the channel\'s refusal is data, without its words', async () => {
    for (const [code, transport] of [['denied', 'denied'], ['limit', 'limit'], ['invalid', 'invalid'], ['timeout', 'internal']]) {
      sent.failure = Object.assign(new Error('/home/person/secret'), { code })
      expect(await doorRequestBridge('fixture', 'sign', [])).toEqual({ ok: false, transport })
    }
  })

  it('read a wait as events, idle, a pause or the end', async () => {
    sent.answer = [{ name: 'x', value: 1 }]
    expect(await doorWaitBridge('fixture')).toEqual({ kind: 'events', events: sent.answer })
    for (const answer of [null, []]) { sent.answer = answer; expect(await doorWaitBridge('fixture')).toEqual({ kind: 'idle' }) }
    for (const [code, kind] of [['timeout', 'idle'], ['limit', 'wait'], ['denied', 'stop'], ['unavailable', 'stop']]) {
      sent.failure = Object.assign(new Error('x'), { code })
      expect(await doorWaitBridge('fixture')).toEqual({ kind })
    }
  })
})
