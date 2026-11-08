import { describe, expect, it } from 'vitest'
import { createLoadRefusals } from '../load-refusals.js'

describe('the loads a tab was refused, which the sheet over it explains', () => {
  it('claims the reason a load was refused for in that tab, once', () => {
    const refusals = createLoadRefusals<string>()
    refusals.note(7, 'https://id.orv/', '.orv')
    expect(refusals.claims(8, 'https://id.orv/')).toBeUndefined()
    expect(refusals.claims(7, 'https://other.orv/')).toBeUndefined()
    expect(refusals.claims(7, 'https://id.orv/')).toBe('.orv')
    expect(refusals.claims(7, 'https://id.orv/')).toBeUndefined()
  })

  it('remembers the newest refusal of a tab, and a bounded number of tabs', () => {
    const refusals = createLoadRefusals<string>(2)
    refusals.note(1, 'http://a.onion/', 'onion')
    refusals.note(1, 'http://b.onion/', 'onion')
    expect(refusals.claims(1, 'http://a.onion/')).toBeUndefined()
    expect(refusals.claims(1, 'http://b.onion/')).toBe('onion')
    refusals.note(1, 'http://a.onion/', 'onion')
    refusals.note(2, 'http://a.onion/', 'onion')
    refusals.note(3, 'http://a.onion/', 'onion')
    expect(refusals.claims(1, 'http://a.onion/')).toBeUndefined()
    expect(refusals.claims(3, 'http://a.onion/')).toBe('onion')
  })

  it('notes nothing for a request that belongs to no tab', () => {
    const refusals = createLoadRefusals<string>()
    refusals.note(undefined, 'http://abc.onion/', 'onion')
    expect(refusals.claims(0, 'http://abc.onion/')).toBeUndefined()
  })
})
