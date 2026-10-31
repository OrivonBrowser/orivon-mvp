import { describe, expect, it } from 'vitest'
import { createPageLoads } from '../page-loads.js'

describe('createPageLoads', () => {
  it('hands each noted load to exactly one request, and to none that nothing noted', () => {
    const loads = createPageLoads()
    expect(loads.take('https://site.eth/')).toBe(false)
    loads.note('https://site.eth/')
    expect(loads.take('https://site.eth/')).toBe(true)
    expect(loads.take('https://site.eth/')).toBe(false)
  })

  it('counts two loads of the same address as two', () => {
    const loads = createPageLoads()
    loads.note('https://site.eth/')
    loads.note('https://site.eth/')
    expect([loads.take('https://site.eth/'), loads.take('https://site.eth/'), loads.take('https://site.eth/')]).toEqual([true, true, false])
  })

  it('keeps one address from standing for another, and reads a fragment as no part of the address a request names', () => {
    const loads = createPageLoads()
    loads.note('https://site.eth/a#top')
    expect(loads.take('https://site.eth/b')).toBe(false)
    expect(loads.take('https://other.eth/a')).toBe(false)
    expect(loads.take('https://site.eth/a')).toBe(true)
  })

  it('lets a load go unclaimed after a moment, so a request long after cannot claim it', () => {
    let now = 1000
    const loads = createPageLoads(() => now, 5000)
    loads.note('https://site.eth/')
    now += 5001
    expect(loads.take('https://site.eth/')).toBe(false)
    loads.note('https://site.eth/')
    now += 4999
    expect(loads.take('https://site.eth/')).toBe(true)
  })

  it('holds a bounded number, the oldest forgotten first', () => {
    const loads = createPageLoads(() => 0, 5000, 3)
    for (const path of ['a', 'b', 'c', 'd']) loads.note(`https://site.eth/${path}`)
    expect(['a', 'b', 'c', 'd'].map((path) => loads.take(`https://site.eth/${path}`))).toEqual([false, true, true, true])
  })

  it('ignores an address that is not one', () => {
    const loads = createPageLoads()
    loads.note('not a url')
    expect(loads.take('not a url')).toBe(false)
  })
})
