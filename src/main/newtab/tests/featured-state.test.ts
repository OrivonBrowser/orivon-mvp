import { describe, expect, it } from 'vitest'
import { appKey, arrange, EMPTY_STATE, giveNewcomerPin, parseState, readArrangement, serializeState } from '../featured-state.js'

describe('appKey', () => {
  it('takes an id as it is and the label of an Orivon address as its id', () => {
    expect(appKey('Explore')).toBe('explore')
    expect(appKey('ipfs://webtorrent.orivonstack.eth')).toBe('webtorrent')
    expect(appKey('ipfs://webtorrent.orivonstack.eth/')).toBe('webtorrent')
  })

  it('keeps another ipfs or https address whole and refuses everything else', () => {
    expect(appKey('https://app.example')).toBe('https://app.example/')
    expect(appKey('ipfs://foo.example')).toBe('ipfs://foo.example')
    expect(appKey('javascript:alert(1)')).toBeNull()
    expect(appKey('file:///etc/passwd')).toBeNull()
    expect(appKey('not an app')).toBeNull()
    expect(appKey(`https://a.example/${'x'.repeat(3000)}`)).toBeNull()
  })
})

describe('the app a new profile is given', () => {
  it('is given once, and leaves the dock to the page while the person never changed theirs', () => {
    const state = giveNewcomerPin(EMPTY_STATE, 'ipfs://asgardex.orivonstack.eth')
    expect(state).toMatchObject({ newcomerPin: 'asgardex', given: true, dock: null })
    expect(giveNewcomerPin(state, 'webtorrent')).toBe(state)
  })

  it('goes first in a dock the person already has, once', () => {
    const arranged = arrange(EMPTY_STATE, { dock: [{ app: 'explore' }, { app: 'asgardex' }, { name: 'F', apps: ['a', 'b'] }] })
    expect(giveNewcomerPin(arranged, 'asgardex').dock).toEqual([{ app: 'asgardex' }, { app: 'explore' }, { name: 'F', apps: ['a', 'b'] }])
  })

  it('keeps the name it was given for a tile outside the shipped set', () => {
    expect(giveNewcomerPin(EMPTY_STATE, 'freetube', 'FreeTube')).toMatchObject({ newcomerPin: 'freetube', newcomerName: 'FreeTube' })
    expect(giveNewcomerPin(EMPTY_STATE, 'freetube', 'x'.repeat(41)).newcomerName).toBeNull()
    expect(giveNewcomerPin(EMPTY_STATE, 'freetube', '\u0007  ').newcomerName).toBeNull()
  })

  it('is never given again after the person took it out of the dock', () => {
    const removed = arrange(giveNewcomerPin(EMPTY_STATE, 'asgardex'), { dock: [], home: [], hidden: [] })
    expect(removed.dock).toEqual([])
    expect(giveNewcomerPin(removed, 'asgardex')).toBe(removed)
  })

  it('ignores text that is no app', () => {
    expect(giveNewcomerPin(EMPTY_STATE, 'javascript:1')).toBe(EMPTY_STATE)
  })
})

describe('the arrangement a page sends', () => {
  it('is kept as it is when it is one', () => {
    const sent = { dock: [{ app: 'a' }, { name: 'Two', apps: ['b', 'https://c.example/'] }], home: [{ app: 'd', x: -9, y: 0 }, { name: 'More', apps: ['e', 'f'], x: 3, y: 7 }], hidden: ['g'] }
    expect(readArrangement(sent)).toEqual(sent)
  })

  it('loses each piece that is not one, and nothing else', () => {
    expect(readArrangement({
      dock: [{ app: 'javascript:alert(1)' }, { app: 'ok' }, 7, null, { name: 'Empty', apps: [] }, { name: '\u0000', apps: ['a', 'a', 'file:///etc/passwd'] }],
      home: [{ app: 'a', x: 0.5, y: 0 }, { app: 'b', x: 0, y: -1 }, { app: 'c', x: 900, y: 0 }, { app: 'd', x: 1, y: 2, extra: 'x' }, { app: 'e' }],
      hidden: ['a', 'a', 4, 'A B']
    })).toEqual({ dock: [{ app: 'ok' }, { name: 'Folder', apps: ['a'] }], home: [{ app: 'd', x: 1, y: 2 }], hidden: ['a'] })
  })

  it('is none for anything else, and no larger than a window could show', () => {
    for (const value of [null, 4, 'x', [], { dock: 'x', home: {}, hidden: 1 }]) expect(readArrangement(value)).toEqual({ dock: null, home: [], hidden: [] })
    const many = Array.from({ length: 1000 }, (_, index) => `a${String(index)}`)
    const read = readArrangement({ dock: many.map((app) => ({ app })), home: many.map((app) => ({ app, x: 0, y: 0 })), hidden: many })
    expect([read.dock?.length, read.home.length, read.hidden.length]).toEqual([40, 300, 500])
  })
})

describe('the file', () => {
  const state = arrange(giveNewcomerPin(EMPTY_STATE, 'asgardex'), { dock: [{ app: 'asgardex' }], home: [{ app: 'a', x: -1, y: 2 }], hidden: ['thelounge'] })

  it('round-trips', () => {
    expect(parseState(JSON.parse(serializeState(state)))).toEqual(state)
    expect(parseState(JSON.parse(serializeState(EMPTY_STATE)))).toEqual(EMPTY_STATE)
  })

  it('reads one written before there was a dock: what was hidden stays hidden, and a removed first app is not given again', () => {
    expect(parseState({ version: 1, newcomerPin: null, newcomerName: null, given: true, unpinned: ['asgardex'], hidden: ['explore'] })).toEqual({ ...EMPTY_STATE, given: true, hidden: ['explore'] })
    expect(parseState({ version: 1, newcomerPin: 'freetube', newcomerName: 'FreeTube', unpinned: [], hidden: [] })).toMatchObject({ newcomerPin: 'freetube', newcomerName: 'FreeTube', given: true, dock: null })
  })

  it('falls back to none for anything it did not write', () => {
    expect(parseState(null)).toEqual(EMPTY_STATE)
    expect(parseState({ version: 2, hidden: ['explore'] })).toEqual(EMPTY_STATE)
    expect(parseState({ version: 1, newcomerPin: 'javascript:1' })).toEqual(EMPTY_STATE)
  })
})
