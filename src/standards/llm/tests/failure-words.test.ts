import { describe, expect, it } from 'vitest'
import { FAILURE_KINDS, FAILURE_WORDS, failureError, failureKindOf } from '../failure-words.js'

describe('the words of a failed call', () => {
  it('names the kind of a road that was refused in words that say where the server is', () => {
    expect(FAILURE_WORDS['local-address']).toMatch(/this computer or a local network/)
  })

  it.each(FAILURE_KINDS)('is unavailable with the reason %s and fixed words', (kind) => {
    const error = failureError(kind)
    expect(error.code).toBe('unavailable')
    expect(error.message).toBe(FAILURE_WORDS[kind])
    expect(failureKindOf(error)).toBe(kind)
  })

  it('names no kind for an error of another origin', () => {
    expect(failureKindOf(new Error('x'))).toBeUndefined()
    expect(failureKindOf({ platformCode: 'ECONNRESET' })).toBeUndefined()
    expect(failureKindOf(undefined)).toBeUndefined()
  })

  it('never puts what the wire said into the words', () => {
    for (const kind of FAILURE_KINDS) expect(FAILURE_WORDS[kind]).not.toMatch(/sk-|bearer|\{|\}/i)
  })
})
