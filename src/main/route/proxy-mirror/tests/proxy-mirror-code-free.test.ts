// Where no copy of manual settings agrees with Chromium's own answer: whether the mirror says that asking the system's session
// about a name runs no code of the system's.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MANUAL, setup } from './mirror-world.test-helpers.js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('manual settings no copy agrees with', () => {
  it('says no code of the system\'s can run only where the settings name no script and no search for one', async () => {
    for (const [settings, free] of [[{ ...MANUAL, detect: true }, undefined], [{ kind: 'unsupported' }, undefined], [MANUAL, true]] as const) {
      const { mirror, world } = setup({ settings })
      world.corrupt = (url) => url === 'https://example.com/' ? 'DIRECT' : undefined
      await mirror.start()
      expect(mirror.status().codeFree, settings.kind).toBe(free)
      mirror.stop()
    }
  })

  it('stops saying so as soon as a second read finds a search for a script, before the pass ends', async () => {
    const { mirror, world } = setup()
    world.corrupt = (url) => url === 'https://example.com/' ? 'DIRECT' : undefined
    await mirror.start()
    const before = world.reads
    Object.defineProperty(world.gates, 'set', { get: () => world.reads >= before + 2 ? new Promise<void>(() => {}) : undefined })
    world.nextReads = [MANUAL, { ...MANUAL, detect: true }]
    void mirror.refresh()
    await vi.advanceTimersByTimeAsync(0)
    expect(mirror.status()).toMatchObject({ reason: 'starting' })
    expect(mirror.status().codeFree).toBeUndefined()
    mirror.stop()
  })
})
