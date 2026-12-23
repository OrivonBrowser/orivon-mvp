// A read of the settings that failed or was late: made again, waited for, and never taken for a finding.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ANSWER_EVERY_MS, FAILS_FOR_GOOD, PROBE_FRESH_MS, READ_EVERY_MS, RETRY_AFTER_MS } from '../proxy-mirror.js'
import { nothingTold } from '../mirror-status.js'
import type { SystemSettings } from '../settings-source.js'
import { answer, setup } from './proxy-mirror.test-helpers.js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('a read that failed or was late', () => {
  const DETECT: SystemSettings = { kind: 'detect' }
  const UNREADABLE: SystemSettings = { kind: 'unreadable' }

  it('is made again at once with longer, and one failure is no finding', async () => {
    const { mirror, world, lines } = setup({ settings: DETECT })
    world.nextReads = [UNREADABLE]
    await mirror.start()
    expect(world.reads).toBe(2)
    expect(world.patient).toEqual([2])
    expect(mirror.status()).toMatchObject({ mode: 'detect', probe: 'direct' })
    expect(lines).toEqual(['[route] system proxy: left to the system (gnome, detect, detect)'])
    mirror.stop()
  })

  it('lets nothing be told while the second read is under way', async () => {
    const { mirror, world } = setup({ settings: DETECT })
    await mirror.start()
    let release: () => void = () => {}
    world.nextReads = [UNREADABLE]
    const second = new Promise<void>((resolve) => { release = resolve })
    const before = world.reads
    Object.defineProperty(world.gates, 'read', { get: () => (world.reads >= before + 2 ? second : undefined), configurable: true })
    const pass = mirror.refresh()
    await vi.advanceTimersByTimeAsync(0)
    expect(nothingTold(mirror.status())).toBe(true)
    let found = false
    const finding = mirror.nextFinding().then(() => { found = true })
    await vi.advanceTimersByTimeAsync(0)
    expect(found).toBe(false)
    release()
    await pass
    await finding
    expect(nothingTold(mirror.status())).toBe(false)
    mirror.stop()
  })

  it('is made again soon when both fail, and says so to whoever waits once one works', async () => {
    const { mirror, world } = setup({ settings: UNREADABLE })
    await mirror.start()
    expect(mirror.status()).toMatchObject({ reason: 'unreadable' })
    const told = vi.fn()
    const stop = mirror.onTold(told)
    world.settings = DETECT
    await vi.advanceTimersByTimeAsync(RETRY_AFTER_MS[0] as number)
    expect(mirror.status()).toMatchObject({ mode: 'detect' })
    expect(told).toHaveBeenCalled()
    stop()
    mirror.stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('that keeps failing is said once, tells nobody, and a name no longer starts a read', async () => {
    const { mirror, world, lines } = setup({ settings: UNREADABLE })
    const told = vi.fn()
    mirror.onTold(told)
    await mirror.start()
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS * 3)
    expect(lines.filter((line) => line.startsWith('[route] proxy settings: cannot be read (gnome)'))).toHaveLength(1)
    expect(world.reads).toBeGreaterThan(FAILS_FOR_GOOD * 2)
    expect(told).not.toHaveBeenCalled()
    const reads = world.reads
    await mirror.nextFinding()
    expect(world.reads).toBe(reads)
    mirror.stop()
  })

  it('asks Chromium again for a name that waits on a probe too old to go by', async () => {
    const { mirror } = setup({ settings: DETECT })
    await mirror.start()
    mirror.stop()
    const running = setup({ settings: DETECT })
    await running.mirror.refresh()
    vi.setSystemTime(Date.now() + PROBE_FRESH_MS + 1)
    expect(running.mirror.status()).toMatchObject({ probe: 'unsure' })
    await running.mirror.nextFinding()
    expect(running.mirror.status()).toMatchObject({ probe: 'direct' })
    running.mirror.stop()
  })
})

describe('an answer that came after a stall', () => {
  it('is as old as its question, so it says nothing of the network main is on now', async () => {
    const { mirror, world } = setup({ settings: { kind: 'detect' } })
    await mirror.start()
    let release: () => void = () => {}
    world.gates.answer = new Promise<void>((resolve) => { release = resolve })
    const asked = vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS)
    await asked
    vi.setSystemTime(Date.now() + PROBE_FRESH_MS * 6)
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(mirror.status()).toMatchObject({ probe: 'unsure' })
    mirror.stop()
  })
})
