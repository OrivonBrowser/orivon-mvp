import { describe, expect, it } from 'vitest'
import { createConnectionLevels } from '../connection-levels.js'

describe('the connection levels', () => {
  it('rates a provider only when someone rated it, and says "not rated" otherwise', () => {
    const levels = createConnectionLevels()
    expect(levels.levelOf('helios')).toBe('not rated')
    levels.rate('helios', { level: 2, by: 'Orivon' })
    expect(levels.levelOf('helios')).toEqual({ level: 2, by: 'Orivon' })
    expect(levels.levelOf('someone-else')).toBe('not rated')
  })

  it('replaces a rating and forgets one', () => {
    const levels = createConnectionLevels()
    levels.rate('node', { level: 3, by: 'Orivon' })
    levels.rate('node', { level: 1, by: 'Attila' })
    expect(levels.levelOf('node')).toEqual({ level: 1, by: 'Attila' })
    levels.forget('node')
    expect(levels.levelOf('node')).toBe('not rated')
  })

  it('refuses a level outside 1 to 4 and a rater with no name, keeping what was there', () => {
    const levels = createConnectionLevels()
    levels.rate('node', { level: 3, by: 'Orivon' })
    for (const bad of [0, 5, 2.5, Number.NaN, '3']) {
      expect(() => { levels.rate('node', { level: bad as never, by: 'x' }) }).toThrow('level')
    }
    expect(() => { levels.rate('node', { level: 2, by: '' }) }).toThrow('rater')
    expect(levels.levelOf('node')).toEqual({ level: 3, by: 'Orivon' })
  })

  it('hands out a copy of a rating', () => {
    const levels = createConnectionLevels()
    const given = { level: 2 as const, by: 'Orivon' }
    levels.rate('node', given)
    const read = levels.levelOf('node') as { level: number, by: string }
    read.level = 4
    ;(given as { level: number }).level = 4
    expect(levels.levelOf('node')).toEqual({ level: 2, by: 'Orivon' })
  })

  it('does not answer for a name that only the object prototype has', () => {
    expect(createConnectionLevels().levelOf('constructor')).toBe('not rated')
    expect(createConnectionLevels().levelOf('__proto__')).toBe('not rated')
  })
})
