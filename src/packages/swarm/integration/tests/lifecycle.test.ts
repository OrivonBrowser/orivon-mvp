import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNodeLifecycle } from '../lifecycle.js'
import type { RunningNode } from '../lifecycle.js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function fakeNode (): RunningNode & { ended: () => void, stops: number } {
  let ended: () => void = () => {}
  const node = { stops: 0, finished: new Promise<void>((resolve) => { ended = resolve }), stop: () => { node.stops += 1; ended() }, ended: () => { ended() } }
  return node
}

describe('when the node runs', () => {
  it('starts once for calls that arrive together, and stops after the idle time with nothing asking', async () => {
    const node = fakeNode()
    const start = vi.fn(async () => node)
    const lifecycle = createNodeLifecycle({ start, idleMs: 1000 })
    await Promise.all([lifecycle.ensure(), lifecycle.ensure()])
    expect(start).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(900)
    lifecycle.touch()
    await vi.advanceTimersByTimeAsync(900)
    expect(node.stops).toBe(0)
    await vi.advanceTimersByTimeAsync(200)
    expect(node.stops).toBe(1)
    expect(lifecycle.running()).toBe(false)
  })

  it('stays while an upload is under way and stops once it is done', async () => {
    let uploading = true
    const node = fakeNode()
    const lifecycle = createNodeLifecycle({ start: async () => node, busy: () => uploading, idleMs: 1000 })
    await lifecycle.ensure()
    await vi.advanceTimersByTimeAsync(3500)
    expect(node.stops).toBe(0)
    uploading = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(node.stops).toBe(1)
  })

  it('starts again for the next call after the node ended by itself, and starts again after a failed start', async () => {
    const first = fakeNode()
    const second = fakeNode()
    const start = vi.fn<() => Promise<RunningNode>>().mockRejectedValueOnce(new Error('no files')).mockResolvedValueOnce(first).mockResolvedValueOnce(second)
    const lifecycle = createNodeLifecycle({ start, idleMs: 1000 })
    await expect(lifecycle.ensure()).rejects.toThrow('no files')
    await lifecycle.ensure()
    first.ended()
    await vi.advanceTimersByTimeAsync(0)
    expect(lifecycle.running()).toBe(false)
    expect(await lifecycle.ensure()).toBe(second)
    await lifecycle.stop()
    expect(second.stops).toBe(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})
