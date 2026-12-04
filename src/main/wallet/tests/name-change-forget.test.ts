import { describe, expect, it, vi } from 'vitest'
import { NAME_CHANGE_SETTLE_MS, nameChangeForgetter } from '../name-change-forget.js'

const rig = (forget: (name: string) => void = () => {}) => {
  const timers: { run: () => void, ms: number }[] = []
  const told = nameChangeForgetter({ forget, later: (run, ms) => { timers.push({ run, ms }) } })
  return { told, timers }
}

describe('what the browser drops of a name once a call that changes it was signed', () => {
  it('drops each name at once, and again after the change has had time to be mined', () => {
    const forget = vi.fn()
    const { told, timers } = rig(forget)
    told(['site.eth', 'other.eth'])
    expect(forget.mock.calls).toEqual([['site.eth'], ['other.eth']])
    expect(timers.map((timer) => timer.ms)).toEqual([NAME_CHANGE_SETTLE_MS])
    timers[0]?.run()
    expect(forget.mock.calls.slice(2)).toEqual([['site.eth'], ['other.eth']])
  })

  it('drops a name once for a call that carries it twice, and drops nothing for a call that carries none', () => {
    const forget = vi.fn()
    const { told, timers } = rig(forget)
    told(['site.eth', 'site.eth', ''])
    expect(forget.mock.calls).toEqual([['site.eth']])
    told([])
    expect(forget).toHaveBeenCalledTimes(1)
    expect(timers).toHaveLength(1)
  })

  it('never throws: a failure to drop is nothing to the call that was signed, and the other names are still dropped', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const forget = vi.fn((name: string) => { if (name === 'a.eth') throw new Error('host gone') })
    const { told } = rig(forget)
    expect(() => { told(['a.eth', 'b.eth']) }).not.toThrow()
    expect(forget.mock.calls).toEqual([['a.eth'], ['b.eth']])
    error.mockRestore()
  })

  it('drops at most a few names of one call', () => {
    const forget = vi.fn()
    const { told } = rig(forget)
    told(Array.from({ length: 40 }, (_, index) => `n${String(index)}.eth`))
    expect(forget).toHaveBeenCalledTimes(8)
  })
})
