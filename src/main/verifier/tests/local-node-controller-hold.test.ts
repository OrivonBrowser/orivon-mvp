import { afterEach, describe, expect, it, vi } from 'vitest'
import { harness, settle, tick } from './local-node-controller.test-helpers.js'
import type { Harness } from './local-node-controller.test-helpers.js'

afterEach(() => { vi.useRealTimers() })

describe('a node held while something is published', () => {
  async function running (h: Harness): Promise<void> {
    const asked = h.controller.ensure()
    await vi.advanceTimersByTimeAsync(0)
    h.nodes[0]?.say({ type: 'ready', peers: 8 })
    await asked
  }

  it('is not put to sleep by the ten minutes with no ask, however long they last', async () => {
    vi.useFakeTimers()
    const h = harness()
    await running(h)
    h.controller.hold(true)
    await tick(h, 3 * 60 * 60_000)
    expect(h.nodes[0]?.killed).toBe(false)
    expect(h.controller.state()).toEqual({ state: 'ready', peers: 8 })
    h.controller.stop()
  })

  it('sleeps ten minutes after it is released, when nothing asks meanwhile', async () => {
    vi.useFakeTimers()
    const h = harness()
    await running(h)
    h.controller.hold(true)
    await tick(h, 60 * 60_000)
    h.controller.hold(false)
    await tick(h, 5 * 60_000)
    expect(h.nodes[0]?.killed).toBe(false)
    await tick(h, 6 * 60_000)
    expect(h.nodes[0]?.killed).toBe(true)
    expect(h.controller.state()).toEqual({ state: 'off' })
    h.controller.stop()
  })

  it('is not put to sleep when the verifier host sleeps', async () => {
    vi.useFakeTimers()
    const h = harness()
    await running(h)
    h.controller.hold(true)
    h.controller.verifierIdle()
    expect(h.nodes[0]?.killed).toBe(false)
    expect(h.controller.state()).toEqual({ state: 'ready', peers: 8 })
    h.controller.hold(false)
    h.controller.verifierIdle()
    expect(h.nodes[0]?.killed).toBe(true)
    h.controller.stop()
  })

  it('is stopped by a forget, which deletes what it kept while it is held', async () => {
    vi.useFakeTimers()
    const removed: string[] = []
    const h = harness(undefined, removed)
    await running(h)
    h.controller.hold(true)
    const forgetting = h.controller.forget(['blocks.db'])
    await vi.advanceTimersByTimeAsync(0)
    expect(h.nodes[0]?.killed).toBe(true)
    expect(removed).toEqual([])
    h.nodes[0]?.exit(0)
    await forgetting
    expect(removed).toEqual(['/profile/swarm-node/blocks.db'])
    h.controller.stop()
  })

  it('is stopped for good at quit', async () => {
    vi.useFakeTimers()
    const h = harness()
    await running(h)
    h.controller.hold(true)
    h.controller.stop()
    expect(h.nodes[0]?.killed).toBe(true)
  })

  it('is stopped when it must not run, and is not asked for again by the hold', async () => {
    vi.useFakeTimers()
    const h = harness()
    await running(h)
    h.controller.hold(true)
    h.disabled = 'switched off'
    h.controller.reconsider()
    expect(h.nodes[0]?.killed).toBe(true)
    expect(h.controller.state()).toEqual({ state: 'off', reason: 'switched off' })
    expect(h.nodes).toHaveLength(1)
    h.controller.stop()
  })

  it('is started again on its backoff when it crashes', async () => {
    vi.useFakeTimers()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const h = harness()
    await running(h)
    h.controller.hold(true)
    h.nodes[0]?.exit(1)
    expect(h.timers.map((entry) => entry.ms)).toEqual([1000])
    h.timers[0]?.run()
    await vi.advanceTimersByTimeAsync(0)
    expect(h.nodes).toHaveLength(2)
    errors.mockRestore()
    h.controller.stop()
  })

  it('is stopped by a restart, which asks for it again', async () => {
    vi.useFakeTimers()
    const h = harness()
    await running(h)
    h.controller.hold(true)
    const restarting = h.controller.restart()
    await vi.advanceTimersByTimeAsync(0)
    expect(h.nodes[0]?.killed).toBe(true)
    h.nodes[0]?.exit(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.nodes).toHaveLength(2)
    h.nodes[1]?.say({ type: 'ready', peers: 0 })
    await restarting
    h.controller.stop()
  })

  it('is stopped by a change of what decides its arguments, and, while held, is started again with the new ones', async () => {
    vi.useFakeTimers()
    let relay = 'a'
    const h = harness(() => ({ publishRelay: relay }))
    await running(h)
    h.controller.hold(true)
    relay = 'b'
    h.controller.recycle()
    await vi.advanceTimersByTimeAsync(0)
    expect(h.nodes[0]?.killed).toBe(true)
    h.nodes[0]?.exit(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.nodes).toHaveLength(2)
    expect(h.nodes[1]?.sent).toEqual([expect.objectContaining({ config: expect.objectContaining({ options: { publishRelay: 'b' } }) as unknown })])
    h.controller.stop()
  })

  it('is only stopped by a change of its arguments when it is not held, and left off', async () => {
    vi.useFakeTimers()
    const h = harness()
    await running(h)
    h.controller.recycle()
    expect(h.nodes[0]?.killed).toBe(true)
    h.nodes[0]?.exit(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.nodes).toHaveLength(1)
    expect(h.controller.state()).toEqual({ state: 'off' })
    h.controller.stop()
  })

  it('starts nothing by being held: only an ask starts it', async () => {
    const h = harness()
    h.controller.hold(true)
    await settle()
    expect(h.nodes).toEqual([])
    expect(h.controller.held()).toBe(true)
  })
})
