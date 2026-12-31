import { describe, expect, it } from 'vitest'
import { asRequest } from '../panel-requests.js'

describe('asRequest', () => {
  it('accepts each listed request', () => {
    expect(asRequest({ type: 'rows', view: 'bookmarks', query: 'a', open: ['bar'] })).toEqual({ type: 'rows', view: 'bookmarks', query: 'a', open: ['bar'] })
    expect(asRequest({ type: 'open', view: 'history', id: '4', how: 'window' })).toEqual({ type: 'open', view: 'history', id: '4', how: 'window' })
    expect(asRequest({ type: 'remove', view: 'history', id: '4' })).toEqual({ type: 'remove', view: 'history', id: '4' })
    expect(asRequest({ type: 'menu', view: 'history', id: '4' })).toEqual({ type: 'menu', view: 'history', id: '4' })
    expect(asRequest({ type: 'drag', view: 'downloads', id: '4' })).toEqual({ type: 'drag', view: 'downloads', id: '4' })
    expect(asRequest({ type: 'view', view: 'ext:abc' })).toEqual({ type: 'view', view: 'ext:abc' })
    expect(asRequest({ type: 'page', view: 'history' })).toEqual({ type: 'page', view: 'history' })
    expect(asRequest({ type: 'picker', open: true })).toEqual({ type: 'picker', open: true })
    expect(asRequest({ type: 'resize', width: 400 })).toEqual({ type: 'resize', width: 400 })
    expect(asRequest({ type: 'guest', action: 'stop' })).toEqual({ type: 'guest', action: 'stop' })
    expect(asRequest({ type: 'guest', action: 'link' })).toEqual({ type: 'guest', action: 'link' })
    expect(asRequest({ type: 'guest', action: 'full' })).toEqual({ type: 'guest', action: 'full' })
    expect(asRequest({ type: 'focus-page' })).toEqual({ type: 'focus-page' })
    expect(asRequest({ type: 'close' })).toEqual({ type: 'close' })
  })

  it('refuses anything that is not an object, or names no known type', () => {
    for (const bad of [undefined, null, 'close', 5, [], {}, { type: 'navigate', url: 'https://x.example/' }, { type: 'setGuest', view: 'a' }]) expect(asRequest(bad)).toBeUndefined()
  })

  describe('a mode picked in a guest\'s frame', () => {
    const FOUR = ['manual', 'edits', 'plan', 'auto']

    it('is a request only for a mode the guest now shown offers', () => {
      for (const mode of FOUR) expect(asRequest({ type: 'guest', action: 'mode', mode }, FOUR)).toEqual({ type: 'guest', action: 'mode', mode })
      expect(asRequest({ type: 'guest', action: 'mode', mode: 'auto' }, ['manual'])).toBeUndefined()
    })

    it('is none when no guest offers modes, whatever the page writes', () => {
      expect(asRequest({ type: 'guest', action: 'mode', mode: 'auto' })).toBeUndefined()
      expect(asRequest({ type: 'guest', action: 'mode', mode: 'manual' }, [])).toBeUndefined()
    })

    it('refuses anything that is not exactly one of the offered names', () => {
      for (const mode of ['bypass', 'Auto', ' auto', 'auto ', 'auto\n', '', 'manual,auto', '__proto__', 'constructor', 4, null, undefined, ['auto'], { toString: () => 'auto' }]) {
        expect(asRequest({ type: 'guest', action: 'mode', mode }, FOUR)).toBeUndefined()
      }
      expect(asRequest({ type: 'guest', action: 'mode' }, FOUR)).toBeUndefined()
    })

    it('keeps no other field of what the page sent', () => {
      expect(asRequest({ type: 'guest', action: 'mode', mode: 'plan', principal: 'x', confirmed: true }, FOUR)).toEqual({ type: 'guest', action: 'mode', mode: 'plan' })
    })

    it('leaves the three other guest actions as they were, and gives them no mode', () => {
      expect(asRequest({ type: 'guest', action: 'stop', mode: 'auto' }, FOUR)).toEqual({ type: 'guest', action: 'stop' })
    })
  })

  it('refuses a field of the wrong type, and drops fields it does not list', () => {
    expect(asRequest({ type: 'rows', view: 'bookmarks', query: 1, open: [] })).toBeUndefined()
    expect(asRequest({ type: 'rows', view: 'bookmarks', query: '', open: 'bar' })).toBeUndefined()
    expect(asRequest({ type: 'rows', view: 'bookmarks', query: '', open: [4] })).toBeUndefined()
    expect(asRequest({ type: 'open', view: 'history', id: '4', how: 'tab' })).toBeUndefined()
    expect(asRequest({ type: 'open', view: 'history', id: 4, how: 'current' })).toBeUndefined()
    expect(asRequest({ type: 'picker', open: 'yes' })).toBeUndefined()
    expect(asRequest({ type: 'picker' })).toBeUndefined()
    expect(asRequest({ type: 'guest', action: 'delete' })).toBeUndefined()
    expect(asRequest({ type: 'guest' })).toBeUndefined()
    expect(asRequest({ type: 'resize', width: Number.NaN })).toBeUndefined()
    expect(asRequest({ type: 'resize', width: '400' })).toBeUndefined()
    expect(asRequest({ type: 'close', url: 'https://x.example/' })).toEqual({ type: 'close' })
  })

  it('refuses an oversized field', () => {
    expect(asRequest({ type: 'rows', view: 'bookmarks', query: 'q'.repeat(201), open: [] })).toBeUndefined()
    expect(asRequest({ type: 'rows', view: 'bookmarks', query: '', open: Array.from({ length: 501 }, () => 'a') })).toBeUndefined()
    expect(asRequest({ type: 'open', view: 'history', id: 'i'.repeat(201), how: 'current' })).toBeUndefined()
    expect(asRequest({ type: 'view', view: 'v'.repeat(41) })).toBeUndefined()
  })
})
