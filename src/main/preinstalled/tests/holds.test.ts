// The sites a pass has in hand are counted: two passes that list one site hold it until both let it go, and a hold is let go once.
import { describe, expect, it } from 'vitest'
import { createHolds } from '../holds.js'

describe('the sites passes of the pre-install have in hand', () => {
  it('hold each origin a pass lists until the pass lets it go', () => {
    const holds = createHolds()
    const leave = holds.enter(['https://a.example', 'https://b.example'])
    expect([holds.holds('https://a.example'), holds.holds('https://b.example'), holds.holds('https://c.example')]).toEqual([true, true, false])
    leave()
    expect([holds.holds('https://a.example'), holds.holds('https://b.example')]).toEqual([false, false])
  })

  it('keep a site held while any pass lists it, and let a hold go only once', () => {
    const holds = createHolds()
    const first = holds.enter(['https://a.example'])
    const second = holds.enter(['https://a.example'])
    first()
    first()
    expect(holds.holds('https://a.example'), 'the second pass still has it').toBe(true)
    second()
    expect(holds.holds('https://a.example')).toBe(false)
  })
})
