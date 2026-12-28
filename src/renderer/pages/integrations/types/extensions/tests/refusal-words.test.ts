import { describe, expect, it } from 'vitest'
import { refusalOf } from '../refusal.js'

describe('what an extension page says of an install, an update or a reload that did not happen', () => {
  it('says the reason main gave, and words of its own when it gave none', () => {
    expect(refusalOf({ installed: false, reason: 'no update pending' })).toBe('no update pending')
    expect(refusalOf({ installed: false })).toBe('That could not be installed.')
  })

  it('says nothing for one that happened, or one the person turned down', () => {
    for (const outcome of [{ installed: true }, { installed: false, reason: 'cancelled' }, { installed: false, reason: 'declined by the person' }, { installed: false, reason: 'the question was closed before it was answered' }]) {
      expect(refusalOf(outcome)).toBeNull()
    }
  })
})
