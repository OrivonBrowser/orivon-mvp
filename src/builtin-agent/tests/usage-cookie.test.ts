import { describe, expect, it } from 'vitest'
import { NO_TASKS } from '../bounds.js'
import { parseUsage, usageValue } from '../usage-cookie.js'

const tasks = { done: 5, stopped: 2, paused: 1, stepLimit: 1, tokenLimit: 0, failed: 1, running: 0, steps: 40, tokens: 9000 }

describe('the counts the hidden page leaves for a bug report', () => {
  it('are written as numbers only, in a fixed order, so a report can say them and never anything else', () => {
    expect(usageValue({ conversations: 3, bytes: 2048, tasks })).toBe('3:2048:5,2,1,1,0,1,0,40,9000')
    expect(usageValue({ conversations: 0, bytes: 0, tasks: NO_TASKS })).toBe('0:0:0,0,0,0,0,0,0,0,0')
  })

  it('are read back as they were written', () => {
    expect(parseUsage(usageValue({ conversations: 3, bytes: 2048, tasks }))).toEqual({ conversations: 3, bytes: 2048, tasks })
    expect(parseUsage(usageValue({ conversations: 0, bytes: 0, tasks: NO_TASKS }))).toEqual({ conversations: 0, bytes: 0, tasks: NO_TASKS })
  })

  it('are read from the form with no tasks, which carries none', () => {
    expect(parseUsage('3:2048')).toEqual({ conversations: 3, bytes: 2048 })
  })

  it('are read from nothing else: a value with the wrong number of fields or a word in it is no counts', () => {
    for (const value of ['3:2048:1,2,3', '3:2048:1,2,3,4,5,6,7,8,9,10', '3:2048:a,b,c,d,e,f,g,h,i', '3:2048:what is my balance', '3:2048:1,2,3,4,5,6,7,8,-9', '3:2048:1,2,3,4,5,6,7,8,9:1']) expect(parseUsage(value), value).toBeNull()
  })
})
