import { stat } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createQuad9Fallback, ONLINE_POLL_MS, probeWithin, QUAD9_CHECK_MS, QUAD9_PATIENT_TIMEOUT_MS, QUAD9_PROBE_TIMEOUT_MS, QUAD9_RETRY_MS } from '../secure-dns-fallback.js'
import type { Quad9FallbackDeps } from '../secure-dns-fallback.js'
import { secureDnsOptions } from '../secure-dns.js'

const SECURE = secureDnsOptions('quad9', 'linux')
const FALLBACK = secureDnsOptions('quad9Fallback', 'linux')

/** A fake machine: `answers` is whether Quad9 answers now, `ticks` the registered timers, `calls` what was done in order. */
function harness (initial: { answers: boolean, online?: boolean, translated?: boolean }) {
  const state = { answers: initial.answers, online: initial.online ?? true, translated: initial.translated ?? false }
  const calls: string[] = []
  const logs: string[] = []
  const ticks: Array<{ task: () => void, ms: number, cancelled: boolean }> = []
  const waiting: Array<{ task: () => void, at: number, cancelled: boolean }> = []
  let clock = 0
  const deps: { -readonly [K in keyof Quad9FallbackDeps]: Quad9FallbackDeps[K] } = {
    ask: async () => { calls.push('ask'); return state.answers },
    translated: async () => state.translated,
    now: () => clock,
    after: (task, ms) => {
      const timer = { task, at: clock + ms, cancelled: false }
      waiting.push(timer)
      return () => { timer.cancelled = true }
    },
    configure: (options) => { calls.push(options.secureDnsMode === 'secure' ? 'secure' : options.secureDnsMode === 'off' ? 'system' : 'fallback') },
    probe: async () => { calls.push('probe'); return state.answers },
    clearCaches: async () => { calls.push('clear') },
    online: () => state.online,
    log: (line) => { logs.push(line) },
    every: (task, ms) => {
      const tick = { task, ms, cancelled: false }
      ticks.push(tick)
      return () => { tick.cancelled = true }
    }
  }
  const settle = async (): Promise<void> => { for (let i = 0; i < 20; i += 1) await Promise.resolve() }
  const fire = async (ms: number): Promise<void> => { for (const tick of ticks) if (tick.ms === ms && !tick.cancelled) tick.task(); await settle() }
  /** Lets `ms` pass, running each one-shot timer as it falls due. */
  const pass = async (ms: number): Promise<void> => {
    const until = clock + ms
    await settle()
    for (;;) {
      const due = waiting.filter((timer) => !timer.cancelled && timer.at <= until).sort((a, b) => a.at - b.at)[0]
      if (due === undefined) break
      due.cancelled = true
      clock = due.at
      due.task()
      await settle()
    }
    clock = until
  }
  return { state, calls, logs, ticks, deps, settle, fire, pass }
}

describe('createQuad9Fallback', () => {
  it('leaves this computer\'s DNS to answer on a network that translates IPv4, and asks Quad9 nothing more there', async () => {
    const h = harness({ answers: true, translated: true })
    const guard = createQuad9Fallback(h.deps)
    guard.start()
    await h.settle()
    await h.fire(QUAD9_CHECK_MS)
    await h.fire(ONLINE_POLL_MS)
    expect(h.calls).toEqual(['secure', 'clear', 'probe', 'system', 'clear'])
    expect(guard.mode()).toBe('translated')
    expect(h.logs).toHaveLength(1)
  })

  it('takes up the translating network\'s rule when the computer moves to it, and Quad9 again when it leaves', async () => {
    const h = harness({ answers: true })
    const guard = createQuad9Fallback(h.deps)
    guard.start()
    await h.settle()
    h.state.translated = true
    await h.fire(ONLINE_POLL_MS)
    expect(guard.mode()).toBe('translated')
    h.state.translated = false
    await h.fire(ONLINE_POLL_MS)
    expect(guard.mode()).toBe('secure')
    expect(h.calls).toEqual(['secure', 'clear', 'probe', 'system', 'clear', 'secure', 'clear', 'probe'])
  })

  it('says since when it has answered as it does, and how many checks failed', async () => {
    const h = harness({ answers: false })
    const guard = createQuad9Fallback(h.deps)
    guard.start()
    await h.pass(0)
    expect(guard.history()).toEqual({ since: 0, failedTries: 2 })
    h.state.answers = true
    await h.pass(QUAD9_RETRY_MS[1] ?? 0)
    expect(guard.history()).toEqual({ since: QUAD9_RETRY_MS[1], failedTries: 0 })
  })

  it('starts in secure mode with Quad9, and stays there while Quad9 answers', async () => {
    const h = harness({ answers: true })
    createQuad9Fallback(h.deps).start()
    await h.settle()
    expect(h.calls).toEqual(['secure', 'clear', 'probe'])
    expect(h.logs).toEqual([])
  })

  it('applies the platform fallback, and logs one line, when Quad9 does not answer', async () => {
    const h = harness({ answers: false })
    createQuad9Fallback(h.deps).start()
    await h.settle()
    expect(h.calls).toEqual(['secure', 'clear', 'probe', 'fallback'])
    expect(h.logs).toHaveLength(1)
    expect(h.logs[0]).toMatch(/Quad9/)
  })

  it('treats a probe that throws as Quad9 not answering', async () => {
    const h = harness({ answers: true })
    h.deps.probe = async () => { throw new Error('net::ERR_NAME_NOT_RESOLVED') }
    createQuad9Fallback(h.deps).start()
    await h.settle()
    expect(h.calls).toEqual(['secure', 'clear', 'fallback'])
  })

  it('ends the fallback at once when Quad9 answers late, at 4 s', async () => {
    const h = harness({ answers: false })
    const patience: number[] = []
    h.deps.ask = async (timeoutMs) => { patience.push(timeoutMs); h.calls.push('ask'); return timeoutMs >= 4000 }
    h.deps.probe = async (timeoutMs) => { h.calls.push('probe'); return timeoutMs >= 4000 }
    const guard = createQuad9Fallback(h.deps)
    guard.start()
    await h.pass(0)
    expect(h.calls).toEqual(['secure', 'clear', 'probe', 'fallback', 'ask', 'secure', 'probe', 'clear'])
    expect(patience).toEqual([QUAD9_PATIENT_TIMEOUT_MS])
    expect(guard.mode()).toBe('secure')
  })

  it('asks a blocked Quad9 five times in the first five minutes, and never sets the resolver to wait on it again', async () => {
    const h = harness({ answers: false })
    createQuad9Fallback(h.deps).start()
    await h.pass(5 * 60_000)
    expect(h.calls.filter((call) => call === 'ask')).toHaveLength(5)
    expect(h.calls.filter((call) => call === 'secure')).toHaveLength(1)
    expect(h.calls.filter((call) => call === 'probe')).toHaveLength(1)
    expect(h.logs).toHaveLength(1)
    await h.pass(QUAD9_CHECK_MS)
    expect(h.calls.filter((call) => call === 'ask')).toHaveLength(6)
  })

  it('returns to secure mode within seconds when Quad9 is back after 10 s', async () => {
    const h = harness({ answers: false })
    const guard = createQuad9Fallback(h.deps)
    guard.start()
    await h.pass(QUAD9_RETRY_MS[1] ?? 0)
    h.calls.length = 0
    h.logs.length = 0
    h.state.answers = true
    await h.pass(QUAD9_RETRY_MS[2] ?? 0)
    expect(h.calls).toEqual(['ask', 'secure', 'probe', 'clear'])
    expect(h.logs).toHaveLength(1)
    expect(guard.mode()).toBe('secure')
  })

  it('goes back to the fallback when Quad9 answers directly and not through the resolver, and waits longer', async () => {
    const h = harness({ answers: false })
    h.deps.ask = async () => { h.calls.push('ask'); return true }
    createQuad9Fallback(h.deps).start()
    await h.pass(0)
    expect(h.calls).toEqual(['secure', 'clear', 'probe', 'fallback', 'ask', 'secure', 'probe', 'fallback'])
    h.calls.length = 0
    await h.pass((QUAD9_RETRY_MS[1] ?? 0) - 1)
    expect(h.calls).toEqual([])
  })

  it('goes back to the fallback when a periodic check in secure mode fails', async () => {
    const h = harness({ answers: true })
    createQuad9Fallback(h.deps).start()
    await h.settle()
    h.calls.length = 0
    h.state.answers = false
    await h.fire(QUAD9_CHECK_MS)
    expect(h.calls).toEqual(['probe', 'fallback'])
    expect(h.logs).toHaveLength(1)
  })

  it('says when the network comes back, once', async () => {
    const h = harness({ answers: true, online: false })
    const reconnected = vi.fn()
    h.deps.reconnected = reconnected
    createQuad9Fallback(h.deps).start()
    await h.fire(ONLINE_POLL_MS)
    expect(reconnected).not.toHaveBeenCalled()
    h.state.online = true
    await h.fire(ONLINE_POLL_MS)
    await h.fire(ONLINE_POLL_MS)
    expect(reconnected).toHaveBeenCalledTimes(1)
  })

  it('checks again when the network comes back online, and not while it stays online', async () => {
    const h = harness({ answers: false, online: false })
    createQuad9Fallback(h.deps).start()
    await h.settle()
    h.calls.length = 0
    await h.fire(10_000)
    expect(h.calls, 'still offline').toEqual([])
    h.state.online = true
    h.state.answers = true
    await h.fire(10_000)
    expect(h.calls).toEqual(['ask', 'secure', 'probe', 'clear'])
    h.calls.length = 0
    await h.fire(10_000)
    expect(h.calls, 'already online').toEqual([])
  })

  it('runs one check at a time', async () => {
    const h = harness({ answers: true })
    let release: (answered: boolean) => void = () => {}
    h.deps.probe = async () => { h.calls.push('probe'); return await new Promise<boolean>((resolve) => { release = resolve }) }
    createQuad9Fallback(h.deps).start()
    await h.settle()
    await h.fire(QUAD9_CHECK_MS)
    expect(h.calls.filter((call) => call === 'probe')).toHaveLength(1)
    release(true)
    await h.settle()
  })

  it('stops checking, and ignores a probe still in flight, once stopped', async () => {
    const h = harness({ answers: false })
    const guard = createQuad9Fallback(h.deps)
    guard.start()
    guard.stop()
    await h.settle()
    expect(h.calls).toEqual(['secure', 'clear', 'probe'])
    expect(h.ticks.every((tick) => tick.cancelled)).toBe(true)
    await h.pass(QUAD9_CHECK_MS)
    expect(h.calls).not.toContain('ask')
  })
})

describe('probeWithin', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('is true when the name resolves with an address, asking with the cache disallowed', async () => {
    const resolveHost = vi.fn(async () => ({ endpoints: [{ address: '93.184.216.34', family: 'ipv4' as const }] }))
    expect(await probeWithin(resolveHost, 'example.com', QUAD9_PROBE_TIMEOUT_MS)).toBe(true)
    expect(resolveHost).toHaveBeenCalledWith('example.com', { cacheUsage: 'disallowed' })
  })

  it('is false when the name resolves to nothing or the resolver fails', async () => {
    expect(await probeWithin(async () => ({ endpoints: [] }), 'example.com', 3000)).toBe(false)
    expect(await probeWithin(async () => { throw new Error('net::ERR_NAME_NOT_RESOLVED') }, 'example.com', 3000)).toBe(false)
  })

  it('is false when the resolver is silent past the timeout', async () => {
    const outcome = probeWithin(async () => await new Promise<never>(() => {}), 'example.com', 3000)
    await vi.advanceTimersByTimeAsync(3000)
    expect(await outcome).toBe(false)
  })
})

describe('probeWithin, while the event loop is held up', () => {
  it('takes an answer that was there in time although the wait ran out before it could be read', async () => {
    // The answer arrives as I/O does, which a late timer runs ahead of.
    const resolveHost = async (): Promise<{ endpoints: unknown[] }> => await new Promise((resolve) => { stat('.', () => { resolve({ endpoints: [{}] }) }) })
    const outcome = probeWithin(resolveHost, 'example.com', 20)
    const until = Date.now() + 300
    while (Date.now() < until) { /* the start's own work */ }
    expect(await outcome).toBe(true)
  })
})
