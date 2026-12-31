import { describe, expect, it, vi } from 'vitest'
import { createGpuLossLimit, NO_LIMIT_SWITCH } from '../gpu-loss-limit.js'

function rig () {
  const set = new Set<string>()
  let time = 0
  const log = vi.fn()
  const limit = createGpuLossLimit({ appendSwitch: (name) => { set.add(name) }, removeSwitch: (name) => { set.delete(name) } }, () => time, log)
  const lose = (times: number, everyMs: number, reason = 'crashed'): void => {
    for (let i = 0; i < times; i++) { time += everyMs; limit.ended('GPU', reason) }
  }
  return { limit, lose, log, lifted: () => set.has(NO_LIMIT_SWITCH) }
}

describe('the limit on losses of the graphics process', () => {
  it('stays Chromium\'s until the first window painted', () => {
    const { limit, lose, lifted } = rig()
    lose(2, 100)
    expect(lifted()).toBe(false)
    limit.painted()
    expect(lifted()).toBe(true)
  })

  it('stays lifted through losses a person comes back from', () => {
    const { limit, lose, lifted, log } = rig()
    limit.painted()
    lose(19, 20_000)
    expect(lifted()).toBe(true)
    expect(log).not.toHaveBeenCalled()
  })

  it('is given back at the fifth loss in a minute, for good, and says so once', () => {
    const { limit, lose, lifted, log } = rig()
    limit.painted()
    lose(4, 1000)
    expect(lifted()).toBe(true)
    lose(3, 1000)
    limit.painted()
    expect(lifted()).toBe(false)
    expect(log).toHaveBeenCalledTimes(1)
  })

  it('is given back at the twentieth loss in an hour', () => {
    const { limit, lose, lifted } = rig()
    limit.painted()
    lose(20, 60_000)
    expect(lifted()).toBe(false)
  })

  it('forgets losses older than an hour', () => {
    const { limit, lose, lifted } = rig()
    limit.painted()
    lose(40, 4 * 60_000)
    expect(lifted()).toBe(true)
  })

  it('stays Chromium\'s when the losses came before the window painted', () => {
    const { limit, lose, lifted } = rig()
    lose(5, 100)
    limit.painted()
    expect(lifted()).toBe(false)
  })

  it('counts neither an orderly end nor another process', () => {
    const { limit, lose, lifted } = rig()
    limit.painted()
    lose(9, 100, 'clean-exit')
    for (let i = 0; i < 9; i++) limit.ended('Utility', 'crashed')
    expect(lifted()).toBe(true)
  })
})
