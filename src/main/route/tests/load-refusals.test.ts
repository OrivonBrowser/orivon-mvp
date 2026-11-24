import { describe, expect, it } from 'vitest'
import { createLoadRefusals, LOAD_REFUSAL_MEMORY_MS } from '../load-refusals.js'

describe('the loads a tab was refused, which the sheet over it explains', () => {
  it('claims the address that was refused in that tab, with its reason, once', () => {
    const refusals = createLoadRefusals()
    refusals.note(7, 'http://abc.tunnelled/', 'found-proxy')
    expect(refusals.claims(8, 'http://abc.tunnelled/')).toBeUndefined()
    expect(refusals.claims(7, 'http://other.tunnelled/')).toBeUndefined()
    expect(refusals.claims(7, 'http://abc.tunnelled/')).toBe('found-proxy')
    expect(refusals.claims(7, 'http://abc.tunnelled/')).toBeUndefined()
  })

  it('keeps the reason each refusal was noted with', () => {
    const refusals = createLoadRefusals()
    refusals.note(1, 'https://a.eth/', 'would-see')
    refusals.note(2, 'https://b.eth/', 'unsure')
    refusals.note(3, 'http://c.eth/', 'plain')
    expect([refusals.claims(1, 'https://a.eth/'), refusals.claims(2, 'https://b.eth/'), refusals.claims(3, 'http://c.eth/')]).toEqual(['would-see', 'unsure', 'plain'])
  })

  it('remembers the newest refusal of a tab, and a bounded number of tabs', () => {
    const refusals = createLoadRefusals(2)
    refusals.note(1, 'http://a.tunnelled/', 'found-proxy')
    refusals.note(1, 'http://b.tunnelled/', 'found-proxy')
    expect(refusals.claims(1, 'http://a.tunnelled/')).toBeUndefined()
    expect(refusals.claims(1, 'http://b.tunnelled/')).toBe('found-proxy')
    refusals.note(1, 'http://a.tunnelled/', 'found-proxy')
    refusals.note(2, 'http://a.tunnelled/', 'found-proxy')
    refusals.note(3, 'http://a.tunnelled/', 'found-proxy')
    expect(refusals.claims(1, 'http://a.tunnelled/')).toBeUndefined()
    expect(refusals.claims(3, 'http://a.tunnelled/')).toBe('found-proxy')
  })

  it('keeps the refusal for every load of the same address that was cancelled before the first failure was reported', () => {
    const refusals = createLoadRefusals()
    refusals.note(7, 'http://abc.tunnelled/', 'found-proxy')
    refusals.note(7, 'http://abc.tunnelled/', 'found-proxy')
    expect(refusals.claims(7, 'http://abc.tunnelled/')).toBe('found-proxy')
    expect(refusals.claims(7, 'http://abc.tunnelled/')).toBe('found-proxy')
    expect(refusals.claims(7, 'http://abc.tunnelled/'), 'a third failure has no cancelled load behind it').toBeUndefined()
  })

  it('gives a load that was cancelled and reported before the next one the same answer as before', () => {
    const refusals = createLoadRefusals()
    for (let load = 0; load < 3; load += 1) {
      refusals.note(7, 'http://abc.tunnelled/', 'found-proxy')
      expect(refusals.claims(7, 'http://abc.tunnelled/')).toBe('found-proxy')
      expect(refusals.claims(7, 'http://abc.tunnelled/')).toBeUndefined()
    }
  })

  it('counts the loads of one address in one tab, and no other', () => {
    const refusals = createLoadRefusals()
    refusals.note(7, 'http://abc.tunnelled/', 'found-proxy')
    refusals.note(8, 'http://abc.tunnelled/', 'found-proxy')
    refusals.note(7, 'http://abc.tunnelled/', 'found-proxy')
    expect(refusals.claims(8, 'http://abc.tunnelled/')).toBe('found-proxy')
    expect(refusals.claims(8, 'http://abc.tunnelled/')).toBeUndefined()
    refusals.note(7, 'http://other.tunnelled/', 'found-proxy')
    expect(refusals.claims(7, 'http://abc.tunnelled/'), 'the newest address replaced the two loads of the first').toBeUndefined()
    expect(refusals.claims(7, 'http://other.tunnelled/')).toBe('found-proxy')
    expect(refusals.claims(7, 'http://other.tunnelled/')).toBeUndefined()
  })

  it('does not carry a refusal to a load that fails long after it, nor count the loads of an old one', () => {
    let at = 1_000
    const refusals = createLoadRefusals(64, () => at)
    refusals.note(7, 'http://abc.tunnelled/', 'found-proxy')
    refusals.note(7, 'http://abc.tunnelled/', 'found-proxy')
    expect(refusals.claims(7, 'http://abc.tunnelled/')).toBe('found-proxy')
    at += LOAD_REFUSAL_MEMORY_MS - 1
    expect(refusals.claims(7, 'http://abc.tunnelled/'), 'the second load, still within the memory').toBe('found-proxy')
    refusals.note(7, 'http://abc.tunnelled/', 'found-proxy')
    at += LOAD_REFUSAL_MEMORY_MS
    expect(refusals.claims(7, 'http://abc.tunnelled/'), 'a refusal nobody claimed is not a later load\'s').toBeUndefined()
    refusals.note(7, 'http://abc.tunnelled/', 'found-proxy')
    at += LOAD_REFUSAL_MEMORY_MS
    refusals.note(7, 'http://abc.tunnelled/', 'found-proxy')
    expect(refusals.claims(7, 'http://abc.tunnelled/')).toBe('found-proxy')
    expect(refusals.claims(7, 'http://abc.tunnelled/'), 'the note that expired was not counted').toBeUndefined()
  })

  it('notes nothing for a request that belongs to no tab', () => {
    const refusals = createLoadRefusals()
    refusals.note(undefined, 'http://abc.tunnelled/', 'found-proxy')
    expect(refusals.claims(0, 'http://abc.tunnelled/')).toBeUndefined()
  })
})
