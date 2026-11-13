// The places a front, and an app's reach, have for connections waiting on the chain.

import { describe, expect, it } from 'vitest'
import { MAX_ASKS_IN_FLIGHT } from '../../verifier/name-outcome-asker.js'
import { createAskLimit, createKeyedAskLimit, MAX_ASKS_PER_APP, MAX_ASKS_PER_FRONT } from '../ask-limit.js'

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

describe('the shares of the places the whole browser has for walks', () => {
  it('are each smaller than the places in all, an app\'s smaller than a front\'s, so no front and no app can take every place', () => {
    expect(MAX_ASKS_PER_FRONT).toBeLessThan(MAX_ASKS_IN_FLIGHT)
    expect(MAX_ASKS_PER_APP).toBeLessThan(MAX_ASKS_PER_FRONT)
  })

  it('leave a front its own places when another front has taken its share', () => {
    const busy = createAskLimit()
    const other = createAskLimit()
    for (let index = 0; index < MAX_ASKS_PER_FRONT; index++) expect(busy.enter()).toBeDefined()
    expect(busy.enter()).toBeUndefined()
    for (let index = 0; index < MAX_ASKS_PER_FRONT; index++) expect(other.enter()).toBeDefined()
  })
})

describe('the places each origin has apart', () => {
  it('are as many as the limit for each, and an origin that filled its share leaves another its own', () => {
    const limits = createKeyedAskLimit(2)
    const one = limits.of('https://one.example')
    const other = limits.of('https://other.example')
    expect(one.enter()).toBeDefined()
    expect(one.enter()).toBeDefined()
    expect(one.enter()).toBeUndefined()
    expect(other.enter()).toBeDefined()
    expect(other.enter()).toBeDefined()
    expect(other.enter()).toBeUndefined()
  })

  it('are MAX_ASKS_PER_APP for each origin unless a caller says otherwise, and are shared by every request of one origin', () => {
    const limits = createKeyedAskLimit()
    for (let index = 0; index < MAX_ASKS_PER_APP; index++) expect(limits.of('https://app.example').enter()).toBeDefined()
    expect(limits.of('https://app.example').enter()).toBeUndefined()
    expect(limits.of('https://another.example').enter()).toBeDefined()
  })

  it('come back one at a time, and giving one back twice gives back only one', () => {
    const limits = createKeyedAskLimit(1)
    const give = limits.of('https://app.example').enter()
    give?.()
    give?.()
    expect(limits.of('https://app.example').enter()).toBeDefined()
    expect(limits.of('https://app.example').enter()).toBeUndefined()
  })

  it('forget an origin once none of its places is held, so the table follows the origins waiting now and not every one that ever asked', () => {
    const limits = createKeyedAskLimit(2)
    const first = limits.of('https://one.example').enter()
    const second = limits.of('https://one.example').enter()
    limits.of('https://other.example').enter()?.()
    expect(limits.origins()).toBe(1)
    first?.()
    expect(limits.origins()).toBe(1)
    second?.()
    expect(limits.origins()).toBe(0)
  })
})
