// What a channel remembers of the spaces the browser retired, and how it fails when it can remember no more: closed, so that a call whose stamp can no longer be told is refused.
import { describe, expect, it } from 'vitest'
import { MAX_RETIRED_KEPT, createRetiredSpaces } from '../channel-retired.js'

describe('the spaces a channel was told are retired', () => {
  it('refuses a call that carries a retired stamp, whenever it was routed, and never one that carries none', () => {
    const spaces = createRetiredSpaces()
    const before = spaces.mark()
    spaces.retire(['a'], false)
    expect(spaces.refuses('a', before)).toBe(true)
    expect(spaces.refuses('a', spaces.mark())).toBe(true)
    expect(spaces.refuses('b', before)).toBe(false)
    expect(spaces.refuses(undefined, before)).toBe(false)
  })

  it('refuses every stamp a call carries when a clear came after it was routed, and none routed after the clear', () => {
    const spaces = createRetiredSpaces()
    const before = spaces.mark()
    spaces.retire([], true)
    expect(spaces.refuses('anything', before)).toBe(true)
    expect(spaces.refuses(undefined, before)).toBe(false)
    expect(spaces.refuses('anything', spaces.mark())).toBe(false)
  })

  it('fails closed past its bound: a call routed before a dropped retirement is refused whatever its stamp, and a call routed after is told apart again', () => {
    const spaces = createRetiredSpaces(3)
    const early = spaces.mark()
    for (const stamp of ['a', 'b', 'c']) spaces.retire([stamp], false)
    expect(spaces.refuses('d', early)).toBe(false)
    spaces.retire(['d'], false)
    // 'a' was dropped to keep three: a call routed before it was retired cannot be told from a call of 'a', so it is refused, and the dropped stamp is not posted by a call routed before.
    expect(spaces.refuses('a', early)).toBe(true)
    expect(spaces.refuses('never retired', early)).toBe(true)
    const late = spaces.mark()
    expect(spaces.refuses('never retired', late)).toBe(false)
    expect(spaces.refuses('d', late)).toBe(true)
  })

  it('keeps a bound of thousands, so that one clear of a profile of sites is held whole', () => {
    expect(MAX_RETIRED_KEPT).toBeGreaterThanOrEqual(4096)
    const spaces = createRetiredSpaces()
    const before = spaces.mark()
    for (let at = 0; at < MAX_RETIRED_KEPT; at++) spaces.retire([`s${String(at)}`], false)
    expect(spaces.refuses('s0', spaces.mark())).toBe(true)
    expect(spaces.refuses('fresh', before)).toBe(false)
  })
})

describe('the site ids a Delete ended', () => {
  it('refuses a call that carries an ended id, whenever it was routed, and never one that carries none or another', () => {
    const spaces = createRetiredSpaces()
    const before = spaces.mark()
    spaces.retire(['stamp', 'id-a'], false)
    expect(spaces.refusesId('id-a', before)).toBe(true)
    expect(spaces.refusesId('id-a', spaces.mark())).toBe(true)
    expect(spaces.refusesId('id-b', before)).toBe(false)
    expect(spaces.refusesId(undefined, before)).toBe(false)
  })

  it('does not refuse a call that carries an id for a clear, which no id outlasts and every id survives', () => {
    const spaces = createRetiredSpaces()
    const before = spaces.mark()
    spaces.retire([], true)
    expect(spaces.refusesId('id-a', before)).toBe(false)
    expect(spaces.refuses('id-a', before)).toBe(true)
  })

  it('fails closed past its bound: a call routed before a dropped retirement is refused whatever its id', () => {
    const spaces = createRetiredSpaces(2)
    const early = spaces.mark()
    for (const id of ['a', 'b']) spaces.retire([id], false)
    expect(spaces.refusesId('c', early)).toBe(false)
    spaces.retire(['c'], false)
    expect(spaces.refusesId('never ended', early)).toBe(true)
    expect(spaces.refusesId('never ended', spaces.mark())).toBe(false)
  })
})
