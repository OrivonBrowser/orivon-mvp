import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HARD_LIMIT_FACTOR, MountDeadline } from '../mount-deadline.js'

const QUIET = 45_000

function deadline (): { made: MountDeadline, expired: number[] } {
  const expired: number[] = []
  return { made: new MountDeadline(QUIET, (afterMs) => { expired.push(afterMs) }), expired }
}

async function pass (ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms)
}

describe('MountDeadline', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('expires after the quiet time when nothing arrives', async () => {
    const { made, expired } = deadline()
    made.loadingContent()
    await pass(QUIET - 1)
    expect(expired).toEqual([])
    await pass(1)
    expect(expired).toEqual([QUIET])
  })

  it('gives content that keeps arriving the quiet time again each time, up to the hard limit', async () => {
    const { made, expired } = deadline()
    made.loadingContent()
    for (let at = 0; at < 200_000; at += 5_000) {
      await pass(5_000)
      made.received()
    }
    expect(expired).toEqual([QUIET * HARD_LIMIT_FACTOR])
  })

  it('counts nothing that arrives while the name is still being proved', async () => {
    const { made, expired } = deadline()
    await pass(30_000)
    made.received()
    await pass(15_000)
    expect(expired).toEqual([QUIET])
  })

  it('does not count the wait for a starting node', async () => {
    const { made, expired } = deadline()
    let ready: () => void = () => {}
    const waited = made.waiting(new Promise<void>((resolve) => { ready = resolve }))
    await pass(20_000)
    ready()
    await waited
    await pass(QUIET - 1)
    expect(expired).toEqual([])
    await pass(1)
    expect(expired).toHaveLength(1)
  })

  it('ends a wait for a node that never comes at the hard limit', async () => {
    const { made, expired } = deadline()
    void made.waiting(new Promise<void>(() => {}))
    await pass(QUIET * HARD_LIMIT_FACTOR)
    expect(expired).toEqual([QUIET * HARD_LIMIT_FACTOR])
  })

  it('says nothing once stopped', async () => {
    const { made, expired } = deadline()
    made.stop()
    await made.waiting(Promise.resolve())
    await pass(QUIET * 10)
    expect(expired).toEqual([])
  })
})
