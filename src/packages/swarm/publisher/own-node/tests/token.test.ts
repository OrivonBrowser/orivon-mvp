import { describe, expect, it } from 'vitest'
import { bearer, MAX_TOKEN, scrubbed, tokenOf } from '../token.js'

describe('the token of a node in restricted mode', () => {
  it('is read as typed, without the space round it or a leading Bearer', () => {
    expect(tokenOf('  abc123DEF-_.~+/=  ')).toBe('abc123DEF-_.~+/=')
    expect(tokenOf('Bearer abc123')).toBe('abc123')
    expect(tokenOf('bearer   abc123')).toBe('abc123')
  })

  it.each([
    '',
    '   ',
    'two words',
    'new\nline',
    'abc\r\nX-Injected: 1',
    'tab\tinside',
    'quote"inside',
    'semi;colon',
    'comma,inside',
    'héllo',
    'a'.repeat(MAX_TOKEN + 1)
  ])('is nothing when it is %j, so no byte of it can end a header or begin another', (typed) => {
    expect(tokenOf(typed)).toBeUndefined()
  })

  it('is nothing when it is not text', () => {
    for (const value of [undefined, null, 5, {}, ['abc']]) expect(tokenOf(value)).toBeUndefined()
  })

  it('makes the one header value', () => {
    expect(bearer('abc')).toBe('Bearer abc')
  })

  it('is taken out of any text that is about to reach a log or an error, wherever it stands', () => {
    expect(scrubbed('refused abc123 and again abc123', 'abc123')).toBe('refused •••• and again ••••')
    expect(scrubbed('nothing here', 'abc123')).toBe('nothing here')
    expect(scrubbed('no token', undefined)).toBe('no token')
  })
})
