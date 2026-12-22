import { describe, expect, it } from 'vitest'
import { CONTENT_RELOADS_S, FORGET_MS, ReloadSchedule } from '../reload-schedule.js'

describe('ReloadSchedule', () => {
  it('backs off and then stops', () => {
    const schedule = new ReloadSchedule(() => 0)
    expect([1, 2, 3, 4, 5].map(() => schedule.next('a'))).toEqual([...CONTENT_RELOADS_S, undefined, undefined])
    expect(schedule.next('b')).toBe(CONTENT_RELOADS_S[0])
  })

  it('starts over once the page loads, or long after the last failure', () => {
    const clock = { now: 0 }
    const schedule = new ReloadSchedule(() => clock.now)
    for (let i = 0; i < 4; i++) schedule.next('a')
    schedule.done('a')
    expect(schedule.next('a')).toBe(CONTENT_RELOADS_S[0])
    for (let i = 0; i < 4; i++) schedule.next('a')
    clock.now = FORGET_MS
    expect(schedule.next('a')).toBe(CONTENT_RELOADS_S[0])
  })
})
