import { describe, expect, it } from 'vitest'
import { cleanFacts, isFromDecoderHost, isToDecoderHost } from '../protocol.js'

describe('cleanFacts', () => {
  it('splits at every line break, drops blank lines and trims', () => {
    expect(cleanFacts(' a \r\n\n b\u2028c\u0085 d ')).toEqual(['a', 'b', 'c', 'd'])
  })

  it('removes control, format and bidirectional characters', () => {
    expect(cleanFacts('pay\u202e 5\u0000 \u200bUSDC\u2066')).toEqual(['pay 5 USDC'])
  })

  it('keeps 8 lines of 200 characters and never splits a surrogate pair', () => {
    const lines = cleanFacts(Array.from({ length: 10 }, () => '\u{1F600}'.repeat(250)).join('\n'))
    expect(lines).toHaveLength(8)
    expect(Array.from(lines[0] as string)).toHaveLength(200)
  })

  it('answers nothing for text with no printable character', () => {
    expect(cleanFacts('\u0000\u200e \n')).toEqual([])
  })
})

describe('message checks', () => {
  it('accepts a decode request and refuses malformed ones', () => {
    const good = { type: 'decode', id: 1, module: new Uint8Array(4), export: 'decode', payload: new Uint8Array(2) }
    expect(isToDecoderHost(good)).toBe(true)
    expect(isToDecoderHost({ ...good, export: '../x' })).toBe(false)
    expect(isToDecoderHost({ ...good, payload: [1, 2] })).toBe(false)
    expect(isToDecoderHost({ ...good, id: -1 })).toBe(false)
    expect(isToDecoderHost({ ...good, payload: new Uint8Array(262_145) })).toBe(false)
    expect(isToDecoderHost(null)).toBe(false)
  })

  it('accepts the host\'s answers and refuses a malformed one', () => {
    expect(isFromDecoderHost({ type: 'ready' })).toBe(true)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: ['pay\u202e 5'] })).toBe(false)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: [' a'] })).toBe(false)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: ['a\nb'] })).toBe(false)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: [''] })).toBe(false)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: ['a'] })).toBe(true)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: false, reason: 'timeout' })).toBe(true)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: false, reason: 'because' })).toBe(false)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: new Array(9).fill('a') })).toBe(false)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: ['a'.repeat(201)] })).toBe(false)
  })
})
