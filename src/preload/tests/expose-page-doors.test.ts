// The list a document asks main for, and the closures the doors ask main through: they never reject, because an error thrown over `contextBridge` arrives without its `code`.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_BUDGET, PAGE_DOORS_CHANNEL } from '../../main/channels.js'

const sent = vi.hoisted(() => ({ calls: [] as Array<{ method: string, payload: unknown, timeoutMs: number }>, answer: undefined as unknown, failure: undefined as unknown }))

const page = vi.hoisted(() => ({ sendSync: vi.fn(), executeInMainWorld: vi.fn() }))

vi.mock('electron', () => ({ contextBridge: { executeInMainWorld: page.executeInMainWorld }, ipcRenderer: { sendSync: page.sendSync } }))
vi.mock('../surface/control-call.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../surface/control-call.js')>(),
  call: async (method: string, payload: unknown, timeoutMs: number) => {
    sent.calls.push({ method, payload, timeoutMs })
    if (sent.failure !== undefined) throw sent.failure
    return sent.answer
  }
}))

const { doorBridge, doorRequestBridge, doorWaitBridge, exposePageDoors } = await import('../expose-page-doors.js')
const { installPageDoors } = await import('../surface/page-doors.js')

beforeEach(() => {
  sent.calls = []
  sent.answer = undefined
  sent.failure = undefined
  page.sendSync.mockReset()
  page.executeInMainWorld.mockReset()
})

describe('the list', () => {
  const drawn = [{ name: 'fixture', title: 'Portefeuille \u00e9', icon: '', methods: ['sign'], failure: 'throws' as const, declined: { code: 1 }, absent: { code: 2 } }]

  it('is asked for once, synchronously, and drawn before anything else of the page can run', () => {
    page.sendSync.mockReturnValue(drawn)
    exposePageDoors()
    expect(page.sendSync).toHaveBeenCalledExactlyOnceWith(PAGE_DOORS_CHANNEL)
    expect(page.executeInMainWorld).toHaveBeenCalledExactlyOnceWith({ func: installPageDoors, args: [doorBridge, drawn] })
  })

  it('draws nothing where there is no door, nor of an answer that is no list', () => {
    for (const answer of [[], null, undefined, {}, 'doors']) {
      page.sendSync.mockReturnValue(answer)
      exposePageDoors()
    }
    expect(page.executeInMainWorld).not.toHaveBeenCalled()
  })

  it('costs the page its doors and nothing more when main cannot be asked', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    page.sendSync.mockImplementation(() => { throw new Error('closed') })
    expect(() => { exposePageDoors() }).not.toThrow()
    expect(error).toHaveBeenCalledOnce()
    error.mockRestore()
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
