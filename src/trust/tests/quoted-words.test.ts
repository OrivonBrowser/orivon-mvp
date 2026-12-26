import { describe, expect, it } from 'vitest'
import { quotedWords } from '../quoted-words.js'

describe('quotedWords', () => {
  it('quotes ordinary words as they are', () => {
    expect(quotedWords('Fast, and the reader\'s own')).toBe('"Fast, and the reader\'s own"')
  })

  it('leaves no mark inside that reads as the end of the quotation', () => {
    expect(quotedWords('The "best" peers')).toBe('"The \'best\' peers"')
    expect(quotedWords('\u201ca\u201d \u00abb\u00bb \uff02c')).toBe('"\'a\' \'b\' \'c"')
  })
})
