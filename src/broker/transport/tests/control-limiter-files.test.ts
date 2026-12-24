import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { admitControlCall, createControlLimiter } from '../control-limiter.js'
import type { ControlLimiter } from '../control-limiter.js'
import { FILE_CALL_METHODS } from '../file-calls.js'
import { APP } from './ipc.test-helpers.js'

// A file call draws on no rate budget: it is admitted at once, however many came before it.

/** A limiter recording which budget each call reached, and refusing all of them. */
function recording (): ControlLimiter & { readonly reached: string[] } {
  const reached: string[] = []
  return {
    reached,
    tryConsume: () => { reached.push('control'); return false },
    admitHandleIo: async () => { reached.push('handle'); return false }
  }
}

describe('which budget a call draws on', () => {
  it.each([...FILE_CALL_METHODS])('%s draws on none', async (method) => {
    const limiter = recording()
    expect(await admitControlCall(limiter, APP, method)).toBe(true)
    expect(limiter.reached).toEqual([])
  })

  it.each(['fs.userSelected', 'net.connect', 'net.listen', 'net.lookup', 'app.grants', 'id.sign', 'web.openContext', 'secrets.encrypt', 'trust.websiteScore'])(
    '%s stays on the control budget', async (method) => {
      const limiter = recording()
      await admitControlCall(limiter, APP, method)
      expect(limiter.reached).toEqual(['control'])
    })
})

describe('the production budgets', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('admits ten thousand file calls with the clock standing still, and leaves the control budget whole', async () => {
    const limiter = createControlLimiter(() => Date.now())
    let refused = 0
    for (let i = 0; i < 10_000; i++) if (!(await admitControlCall(limiter, APP, 'fs.stat'))) refused += 1
    expect(refused).toBe(0)
    expect(await admitControlCall(limiter, APP, 'app.grants')).toBe(true)
  })

  it('runs a call that is not a file call at once', async () => {
    const limiter = createControlLimiter(() => Date.now())
    expect(await limiter.inLine?.(APP, 'app.grants', undefined, new AbortController().signal, async () => 'ran')).toBe('ran')
  })
})
