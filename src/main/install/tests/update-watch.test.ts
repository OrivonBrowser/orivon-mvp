import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { onTheFlySinks } from '../../integrations/on-the-fly-sinks.js'
import { INTEGRATION_CHECK_MS, OPEN_TAB_CHECK_MS, startUpdateWatch } from '../update-watch.js'

// An open app tab is looked at every interval, once per origin however many
// windows show it, and a check that is slow or throws never piles up.

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('startUpdateWatch', () => {
  it('checks each origin with an open tab once per interval, though two windows show it', async () => {
    const check = vi.fn(async (_origin: string) => {})
    startUpdateWatch({ openOrigins: () => ['https://a.eth', 'https://a.eth', 'https://b.eth'], check, intervalMs: 1000 })
    await vi.advanceTimersByTimeAsync(999)
    expect(check).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(check.mock.calls.map(([origin]) => origin)).toEqual(['https://a.eth', 'https://b.eth'])
    await vi.advanceTimersByTimeAsync(1000)
    expect(check).toHaveBeenCalledTimes(4)
  })

  it('checks nothing when no tab is open', async () => {
    const check = vi.fn(async (_origin: string) => {})
    startUpdateWatch({ openOrigins: () => [], check, intervalMs: 1000 })
    await vi.advanceTimersByTimeAsync(5000)
    expect(check).not.toHaveBeenCalled()
  })

  it('does not start a second check of an origin whose last one has not finished', async () => {
    let release: () => void = () => {}
    const check = vi.fn(async (_origin: string) => await new Promise<void>((resolve) => { release = resolve }))
    startUpdateWatch({ openOrigins: () => ['https://a.eth'], check, intervalMs: 1000 })
    await vi.advanceTimersByTimeAsync(3000)
    expect(check).toHaveBeenCalledTimes(1)
    release()
    await vi.advanceTimersByTimeAsync(1000)
    expect(check).toHaveBeenCalledTimes(2)
  })

  it('survives a check that throws, and stops when asked', async () => {
    const check = vi.fn(async (_origin: string) => { throw new Error('offline') })
    const stop = startUpdateWatch({ openOrigins: () => ['https://a.eth'], check, intervalMs: 1000 })
    await vi.advanceTimersByTimeAsync(2000)
    expect(check).toHaveBeenCalledTimes(2)
    stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(check).toHaveBeenCalledTimes(2)
  })

  it('leaves out an origin that is paused, and looks at it when it is not', async () => {
    const check = vi.fn(async (_origin: string) => {})
    let routed = true
    startUpdateWatch({ openOrigins: () => ['https://a.eth', 'https://b.eth'], check, intervalMs: 1000, paused: (origin) => routed && origin === 'https://a.eth' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(check.mock.calls.map(([origin]) => origin)).toEqual(['https://b.eth'])
    routed = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(check.mock.calls.map(([origin]) => origin)).toEqual(['https://b.eth', 'https://a.eth', 'https://b.eth'])
  })

  it('looks once soon after the start when asked to, and no more than once for that', async () => {
    const check = vi.fn(async (_origin: string) => {})
    const stop = startUpdateWatch({ openOrigins: () => ['https://a.eth'], check, intervalMs: 10_000, initialDelayMs: 100 })
    await vi.advanceTimersByTimeAsync(99)
    expect(check).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(check).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5000)
    expect(check).toHaveBeenCalledTimes(1)
    stop()
  })

  it('does not look at the start when it is stopped first', async () => {
    const check = vi.fn(async (_origin: string) => {})
    startUpdateWatch({ openOrigins: () => ['https://a.eth'], check, intervalMs: 10_000, initialDelayMs: 100 })()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(check).not.toHaveBeenCalled()
  })

  it('says a failed check through the sink it was given, with what it looks at and the origin', async () => {
    const said: string[] = []
    startUpdateWatch({ openOrigins: () => ['https://a.eth'], check: async () => { throw new Error('refused') }, intervalMs: 1000, what: 'the integrations of a site', failed: (message, error) => { said.push(`${message} | ${(error as Error).message}`) } })
    await vi.advanceTimersByTimeAsync(1000)
    expect(said).toEqual(['[orivon] update check failed for the integrations of a site https://a.eth | refused'])
  })

  it('writes no site of a private session when the sink of a private session says it, whether the origin or the error quotes it', async () => {
    const lines: string[] = []
    const error = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(' ')) })
    startUpdateWatch({ openOrigins: () => ['https://bisq.eth'], check: async () => { throw new Error('getaddrinfo ENOTFOUND bisq.eth, fetching https://bisq.eth/orivon.json') }, intervalMs: 1000, failed: onTheFlySinks(true).failed })
    await vi.advanceTimersByTimeAsync(1000)
    error.mockRestore()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('update check failed')
    expect(lines[0]).not.toContain('bisq')
  })

  it('writes the origin to the console as it always did when no sink is given', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    startUpdateWatch({ openOrigins: () => ['https://a.eth'], check: async () => { throw new Error('refused') }, intervalMs: 1000 })
    await vi.advanceTimersByTimeAsync(1000)
    expect(error.mock.calls[0]?.slice(0, 2)).toEqual(['[orivon] update check failed for an open tab', 'https://a.eth'])
    error.mockRestore()
  })

  it('looks every 5 minutes at an open tab and every 30 at a site an integration came from', () => {
    expect(OPEN_TAB_CHECK_MS).toBe(5 * 60_000)
    expect(INTEGRATION_CHECK_MS).toBe(30 * 60_000)
  })
})
