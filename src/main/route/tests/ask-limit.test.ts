// The places a front has for connections waiting on the chain.

import { describe, expect, it } from 'vitest'
import { createAskLimit, MAX_ASKS_PER_FRONT } from '../ask-limit.js'

describe('the places a front has for waiting connections', () => {
  it('are as many as the limit, and one more finds none', () => {
    const limit = createAskLimit(2)
    expect(limit.enter()).toBeDefined()
    expect(limit.enter()).toBeDefined()
    expect(limit.enter()).toBeUndefined()
  })

  it('come back one at a time, and giving one back twice gives back only one', () => {
    const limit = createAskLimit(1)
    const give = limit.enter()
    give?.()
    give?.()
    expect(limit.enter()).toBeDefined()
    expect(limit.enter()).toBeUndefined()
  })

  it('are MAX_ASKS_PER_FRONT unless a front says otherwise', () => {
    const limit = createAskLimit()
    for (let index = 0; index < MAX_ASKS_PER_FRONT; index++) expect(limit.enter()).toBeDefined()
    expect(limit.enter()).toBeUndefined()
  })

  it('belong to the front that made them', () => {
    const one = createAskLimit(1)
    const other = createAskLimit(1)
    expect(one.enter()).toBeDefined()
    expect(other.enter()).toBeDefined()
  })
})
