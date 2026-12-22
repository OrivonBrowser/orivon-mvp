import { afterEach, describe, expect, it, vi } from 'vitest'
import { PACKETS_WEB_WAIT_MS } from '../../preinstalled/launch.js'
import { afterFirstPass } from '../bring-at-first-pass.js'

const later = (): { promise: Promise<void>, resolve: () => void } => {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}
const turn = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)) }

describe('what is brought into the registry after the first pass', () => {
  it('runs once the stores are read and the pass has ended, never before', async () => {
    const [read, pass] = [later(), later()]
    const step = vi.fn()
    const done = afterFirstPass(read.promise, pass.promise, step)
    pass.resolve()
    await turn()
    expect(step).not.toHaveBeenCalled()
    read.resolve()
    await done
    expect(step).toHaveBeenCalledOnce()
  })

  it('waits for a pass that has not ended, and runs after one that failed', async () => {
    const pass = later()
    const step = vi.fn()
    const done = afterFirstPass(Promise.resolve(), pass.promise, step)
    await turn()
    expect(step).not.toHaveBeenCalled()
    pass.resolve()
    await done
    const after = vi.fn()
    await afterFirstPass(Promise.resolve(), Promise.reject(new Error('broke')), after)
    expect(after).toHaveBeenCalledOnce()
  })

  it('says a step that failed and never rejects', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await afterFirstPass(Promise.resolve(), undefined, () => { throw new Error('boom') })
    expect(error).toHaveBeenCalledOnce()
    error.mockRestore()
  })
})

describe('a pass that reaches the bound of web pages', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.resetModules() })

  async function start (firstPass: Promise<unknown>, quitting = false) {
    vi.resetModules()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const gate = await import('../../startup/web-ready.js')
    const { bringAtFirstPass, resumeOnceBrought } = await import('../bring-at-first-pass.js')
    const calls: string[] = []
    const brought = bringAtFirstPass({ read: Promise.resolve(), firstPass, bring: () => { calls.push('brought') }, bringModes: () => { calls.push('modes') }, quitting: () => quitting })
    void resumeOnceBrought(brought, () => quitting, () => { calls.push('resumed') })
    gate.openWebContent()
    return { calls, gate }
  }

  it('gives the kept modes and resumes the payments once when the gate gives up, and brings the rest when the pass ends', async () => {
    let end: () => void = () => {}
    const { calls, gate } = await start(new Promise<void>((resolve) => { end = resolve }))
    await vi.advanceTimersByTimeAsync(PACKETS_WEB_WAIT_MS - 1)
    expect(calls).toEqual([])
    expect(gate.isWebContentReady()).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(gate.isWebContentReady()).toBe(true)
    expect(calls).toEqual(['modes', 'resumed'])
    end()
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toEqual(['modes', 'resumed', 'brought'])
  })

  it('brings everything before the gate opens when the pass ends in time, and gives no modes apart', async () => {
    const { calls, gate } = await start(Promise.resolve())
    await gate.webContentReady()
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toEqual(['brought', 'resumed'])
  })

  it('brings nothing and resumes nothing in a browser that is quitting', async () => {
    const { calls } = await start(Promise.resolve(), true)
    await vi.advanceTimersByTimeAsync(PACKETS_WEB_WAIT_MS)
    expect(calls).toEqual([])
  })
})

describe('the order what is kept is brought in', () => {
  it('reads the earlier provider, then gives the kept modes, then the order', async () => {
    const { bringKeptSettings } = await import('../bring-at-first-pass.js')
    const calls: string[] = []
    const service = { privateSession: false, entries: () => [], onChange: () => () => {}, carryModes: () => { calls.push('modes'); return 0 }, change: () => ({ ok: true }) }
    const settings = { retiredValue: (key: string) => { calls.push(key); return undefined }, dropRetired: () => {} }
    bringKeptSettings({ service: service as never, install: undefined, settings: settings as never, isDevEthName: () => false })
    expect(calls).toEqual(['web3.scoreProvider', 'modes', 'web3.loadOrder'])
  })
})
