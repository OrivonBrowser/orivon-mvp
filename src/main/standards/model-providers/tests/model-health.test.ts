import { describe, expect, it } from 'vitest'
import { FAILURE_KINDS, FAILURE_WORDS } from '../failure-kinds.js'
import { USAGE_PROBE_MS, createModelHealth } from '../model-health.js'

describe('how a connection is doing', () => {
  it('is connected until a call fails', () => {
    const health = createModelHealth(() => 1)
    expect(health.stateOf('model-a')).toBe('connected')
    expect(health.conditionOf('model-a')).toBeUndefined()
  })

  it.each([
    ['auth', 'needs-sign-in'], ['usage-limit', 'usage-limit'], ['rate-limit', 'failing'], ['too-large', 'failing'],
    ['model-unavailable', 'failing'], ['timeout', 'failing'], ['connection', 'failing'], ['rejected', 'failing']
  ] as const)('is %s after a failure of that kind: %s', (reason, state) => {
    const health = createModelHealth(() => 5)
    health.failed('model-a', reason)
    expect(health.stateOf('model-a')).toBe(state)
    expect(health.conditionOf('model-a')).toEqual({ state, reason, words: FAILURE_WORDS[reason], since: 5, strikes: 1, ...(reason === 'usage-limit' ? { probeAt: 5 + USAGE_PROBE_MS } : {}) })
  })

  it('leaves a connection at its usage limit alone until the probe is due, then lets one call through, and pauses again when that call fails', () => {
    let clock = 100
    const health = createModelHealth(() => clock)
    health.failed('model-a', 'usage-limit')
    expect(health.paused('model-a')).toBe(true)
    clock += USAGE_PROBE_MS - 1
    expect(health.paused('model-a')).toBe(true)
    clock += 1
    expect(health.paused('model-a')).toBe(false)
    health.failed('model-a', 'usage-limit')
    expect(health.paused('model-a')).toBe(true)
    expect(health.conditionOf('model-a')).toMatchObject({ since: 100, strikes: 2, probeAt: clock + USAGE_PROBE_MS })
  })

  it('lets calls through at once when the person asks to try again, and is connected again at the next answer', () => {
    const health = createModelHealth(() => 100)
    health.failed('model-a', 'usage-limit')
    health.resume('model-a')
    expect(health.paused('model-a')).toBe(false)
    expect(health.stateOf('model-a')).toBe('usage-limit')
    health.answered('model-a')
    expect(health.stateOf('model-a')).toBe('connected')
  })

  it('pauses no connection that failed in another way, and resuming one that is not at its limit changes nothing', () => {
    const health = createModelHealth(() => 100)
    health.failed('model-a', 'rate-limit')
    health.failed('model-b', 'auth')
    health.resume('model-a')
    expect(health.paused('model-a')).toBe(false)
    expect(health.paused('model-b')).toBe(false)
    expect(health.paused('model-never')).toBe(false)
    expect(health.conditionOf('model-a')?.reason).toBe('rate-limit')
  })

  it('counts failures in a row from the first, and is connected again at the next answer', () => {
    let clock = 10
    const health = createModelHealth(() => clock)
    health.failed('model-a', 'connection')
    clock = 20
    health.failed('model-a', 'timeout')
    expect(health.conditionOf('model-a')).toMatchObject({ since: 10, strikes: 2, reason: 'timeout' })
    health.answered('model-a')
    expect(health.stateOf('model-a')).toBe('connected')
  })

  it('keeps each connection apart and tells a listener of each change', () => {
    const health = createModelHealth(() => 1)
    let heard = 0
    const stop = health.onChange(() => { heard += 1 })
    health.failed('model-a', 'auth')
    health.answered('model-b')
    expect(health.stateOf('model-b')).toBe('connected')
    health.forget('model-a')
    expect(heard).toBe(2)
    stop()
    health.failed('model-a', 'auth')
    expect(heard).toBe(2)
  })

  it('names every failure kind', () => {
    const health = createModelHealth(() => 1)
    for (const kind of FAILURE_KINDS) {
      health.failed('model-a', kind)
      expect(health.conditionOf('model-a')?.words).toBe(FAILURE_WORDS[kind])
    }
  })
})
