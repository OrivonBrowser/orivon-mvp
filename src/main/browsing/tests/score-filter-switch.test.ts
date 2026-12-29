import { describe, expect, it } from 'vitest'
import { MAX_LISTED_IDS, isIdList } from '../../settings/list-checks.js'
import { filterOffIds, withFilterSwitch } from '../score-filter-switch.js'

describe('the per-provider switch of a block list', () => {
  it('names no provider by default, so every list is used', () => {
    expect([...filterOffIds('')]).toEqual([])
  })

  it('turns a provider off by naming it and on by taking its name away, keeping the others in place', () => {
    const one = withFilterSwitch('', 'https://first.example#first', false)
    expect(one).toBe('https://first.example#first')
    const two = withFilterSwitch(one ?? '', 'https://kann.example#kann', false)
    expect([...filterOffIds(two ?? '')]).toEqual(['https://first.example#first', 'https://kann.example#kann'])
    expect(withFilterSwitch(two ?? '', 'https://first.example#first', true)).toBe('https://kann.example#kann')
    expect(withFilterSwitch('https://kann.example#kann', 'https://kann.example#kann', true)).toBe('')
  })

  it('names a provider once however often it is switched off', () => {
    expect(withFilterSwitch('a', 'a', false)).toBe('a')
  })

  it('does not name more providers than the setting holds, and writes what the setting accepts', () => {
    const full = Array.from({ length: MAX_LISTED_IDS }, (_, n) => `p${String(n)}`).join('\n')
    expect(isIdList(full)).toBe(true)
    expect(withFilterSwitch(full, 'one-more', false)).toBeUndefined()
    expect(withFilterSwitch(full, 'p3', true)).toBeDefined()
    expect(isIdList(withFilterSwitch(full, 'p3', true) ?? '!')).toBe(true)
  })
})

describe('isIdList', () => {
  it('takes nothing, one id and many ids on separate lines', () => {
    expect(isIdList('')).toBe(true)
    expect(isIdList('https://first.example#first')).toBe(true)
    expect(isIdList('https://kann.example#kann\nhttps://first.example#first')).toBe(true)
  })

  it('refuses a blank line, a control character, an id past its length and more ids than it holds', () => {
    expect(isIdList('a\n\nb')).toBe(false)
    expect(isIdList('a\n')).toBe(false)
    expect(isIdList('a\tb')).toBe(false)
    expect(isIdList('a'.repeat(1025))).toBe(false)
    expect(isIdList(Array.from({ length: MAX_LISTED_IDS + 1 }, (_, n) => `p${String(n)}`).join('\n'))).toBe(false)
  })
})
