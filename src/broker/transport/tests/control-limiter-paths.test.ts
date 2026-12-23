import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { admitControlCall, createControlLimiter } from '../control-limiter.js'
import type { ControlLimiter } from '../control-limiter.js'
import { APP } from './ipc.test-helpers.js'

// A call that names a file path draws on a budget of its own, which makes a call past the rate wait for its turn.

const OTHER_APP = 'https://other.example'

const PATH_METHODS = [
  'fs.readFile', 'fs.writeFile', 'fs.mkdir', 'fs.readdir', 'fs.stat', 'fs.rm', 'fs.rename', 'fs.open',
  'fs.rmdir', 'fs.utimes', 'fs.chmod', 'fs.dirRmdir',
  'fs.dirReaddir', 'fs.dirStat', 'fs.dirMkdir', 'fs.dirRm', 'fs.dirRename', 'fs.dirReadFile', 'fs.dirWriteFile', 'fs.dirOpen'
]

/** A limiter recording which budget each call reached. */
function recording (): ControlLimiter & { readonly reached: string[] } {
  const reached: string[] = []
  return {
    reached,
    tryConsume: () => { reached.push('control'); return true },
    admitHandleIo: async () => { reached.push('handle'); return true },
    admitPathIo: async () => { reached.push('path'); return true }
  }
}

describe('which budget a call draws on', () => {
  it.each(PATH_METHODS)('%s draws on the path-call budget', async (method) => {
    const limiter = recording()
    await admitControlCall(limiter, APP, method)
    expect(limiter.reached).toEqual(['path'])
  })

  it.each(['fs.userSelected', 'net.connect', 'net.listen', 'net.lookup', 'app.grants', 'id.sign', 'web.openContext', 'secrets.encrypt', 'trust.websiteScore'])(
    '%s stays on the control budget', async (method) => {
      const limiter = recording()
      await admitControlCall(limiter, APP, method)
      expect(limiter.reached).toEqual(['control'])
    })
})

describe('the production path-call budget', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  const burst = async (limiter: ControlLimiter, count: number, method = 'fs.stat', origin = APP): Promise<boolean[]> => {
    const calls = Array.from({ length: count }, async () => await admitControlCall(limiter, origin, method))
    await vi.advanceTimersByTimeAsync(5_000)
    return await Promise.all(calls)
  }

  it('makes a call past the burst wait for its turn and admits it, where the control budget refuses', async () => {
    const limiter = createControlLimiter(() => Date.now())
    let done = 0
    const calls = Array.from({ length: 1_200 }, async () => { const ok = await admitControlCall(limiter, APP, 'fs.stat'); done += 1; return ok })
    await vi.advanceTimersByTimeAsync(0)
    expect(done).toBe(800)
    await vi.advanceTimersByTimeAsync(499)
    expect(done).toBeLessThan(1_200)
    await vi.advanceTimersByTimeAsync(10)
    expect((await Promise.all(calls)).every(Boolean)).toBe(true)
  })

  it('refuses the calls that would wait more than a second, and only those', async () => {
    const answers = await burst(createControlLimiter(() => Date.now()), 1_700)
    expect(answers.filter(Boolean)).toHaveLength(1_600)
  })

  it('leaves the control budget whole, and is counted for each origin apart', async () => {
    const limiter = createControlLimiter(() => Date.now())
    await burst(limiter, 1_700)
    expect(await admitControlCall(limiter, APP, 'app.grants')).toBe(true)
    expect((await burst(limiter, 800, 'fs.stat', OTHER_APP)).every(Boolean)).toBe(true)
  })

  it('lets a synchronous call through while asynchronous ones wait, and refuses it past a bounded debt', async () => {
    const limiter = createControlLimiter(() => Date.now())
    const waiting = Array.from({ length: 1_600 }, async () => await admitControlCall(limiter, APP, 'fs.stat'))
    expect(limiter.tryPathIo?.(APP)).toBe(true)
    let admitted = 1
    while (limiter.tryPathIo?.(APP) === true) admitted += 1
    expect(admitted).toBe(800)
    await vi.advanceTimersByTimeAsync(5_000)
    expect((await Promise.all(waiting)).every(Boolean)).toBe(true)
  })
})
