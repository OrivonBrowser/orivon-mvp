import { describe, expect, it } from 'vitest'
import { shown } from '../wallet-popover-view.js'

describe('text a provider or a site wrote, as the popover shows it', () => {
  it('spells U+2800, U+3164 and a bidirectional mark and never draws one as a space or drops it', () => {
    expect(shown('Main⠀account', 60)).toBe('Main\\u{2800}account')
    expect(shown('Vaultㅤ', 60)).toBe('Vault\\u{3164}')
    expect(shown('shop‮.example‏', 60)).toBe('shop\\u{202e}.example\\u{200f}')
  })

  it('draws a break as a space, shrinks white space and counts the cut by what is drawn', () => {
    expect(shown(' my\n  node\t', 60)).toBe('my node')
    const cut = shown(`Node ${'⠀'.repeat(40)}`, 30)
    expect(cut.length).toBeLessThanOrEqual(30)
    expect(cut).toBe(`Node ${'\\u{2800}'.repeat(2)}...`)
  })
})
