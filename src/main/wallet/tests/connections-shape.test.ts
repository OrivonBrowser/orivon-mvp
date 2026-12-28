import { describe, expect, it } from 'vitest'
import { shown } from '../connections-shape.js'

describe('a name for a person to read in the list of items this version cannot read', () => {
  it('spells U+2800, U+3164 and a bidirectional mark and never replaces one with a question mark', () => {
    expect(shown('https://shop⠀.example')).toBe('https://shop\\u{2800}.example')
    expect(shown('an integration of https://shopㅤ.example')).toBe('an integration of https://shop\\u{3164}.example')
    expect(shown('https://shop.example‮')).toBe('https://shop.example\\u{202e}')
  })

  it('is cut to 100 characters as drawn, never inside a spelling', () => {
    const cut = shown(`https://${'⠀'.repeat(100)}`)
    expect(cut.length).toBeLessThanOrEqual(100)
    expect(cut).toBe(`https://${'\\u{2800}'.repeat(11)}...`)
    expect(shown('https://shop.example')).toBe('https://shop.example')
  })
})
