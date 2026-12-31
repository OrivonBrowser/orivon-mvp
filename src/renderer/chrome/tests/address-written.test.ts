import { describe, expect, it } from 'vitest'
import { formatAddress } from '../address-format.js'

const written = { before: 'sub.', name: 'alice@place' }

describe('a name written with a sign in the bar', () => {
  it('tones what stands before the name and after it, and keeps the whole name strong', () => {
    expect(formatAddress('sub.alice@place/x', { full: false, written })).toEqual([
      { text: 'sub.', tone: 'dim' }, { text: 'alice@place', tone: 'strong', fixed: true }, { text: '/x', tone: 'dim' }
    ])
  })

  it('never lets what stands before the sign read as the site', () => {
    expect(formatAddress('example.com@place', { full: false, written: { before: 'example.', name: 'com@place' } })[1]).toEqual({ text: 'com@place', tone: 'strong', fixed: true })
  })
})
