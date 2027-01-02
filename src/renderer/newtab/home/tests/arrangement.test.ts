import { describe, expect, it } from 'vitest'
import { appItem, findItem, fromStored, hideApp, holds, joinItems, putInDock, putOnHome, removeItem, renameFolder, sameArrangement, shelfOf, takeFromFolder, toStored, type Arrangement, type StoredArrangement } from '../arrangement.js'

const stored: StoredArrangement = {
  dock: [{ app: 'a' }, { app: 'b' }, { name: 'Two', apps: ['c', 'd'] }],
  home: [{ app: 'e', x: -3, y: 0 }, { name: 'Three', apps: ['f', 'g', 'h'], x: 2, y: 1 }],
  hidden: ['z']
}
const start = fromStored(stored, [])
const keyOf = (arrangement: Arrangement, called: string): string => [...arrangement.dock, ...arrangement.home].find((item) => item.app === called || item.name === called)?.key ?? ''
const named = (): string => 'New'

describe('reading and writing what is kept', () => {
  it('comes back as it was, and gives each thing a key of its own', () => {
    expect(toStored(start)).toEqual(stored)
    expect(new Set([...start.dock, ...start.home].map((item) => item.key)).size).toBe(5)
  })

  it('shows the first dock to a person who never changed theirs, less what they hid', () => {
    expect(toStored(fromStored({ dock: null, home: [], hidden: ['b'] }, ['a', 'b', 'c'])).dock).toEqual([{ app: 'a' }, { app: 'c' }])
    expect(fromStored({ dock: [], home: [], hidden: [] }, ['a']).dock).toEqual([])
  })
})

describe('moving', () => {
  it('takes a thing from the dock to Home, and back in front of another', () => {
    const item = findItem(start, keyOf(start, 'b'))
    if (item === undefined) throw new Error('no b')
    const out = putOnHome(start, item, { x: 4, y: 3 })
    expect(toStored(out).home.at(-1)).toEqual({ app: 'b', x: 4, y: 3 })
    expect(out.dock.length).toBe(2)
    expect(shelfOf(out, item.key)).toBe('home')
    const back = putInDock(out, findItem(out, item.key) ?? item, 0)
    expect(toStored(back).dock?.[0]).toEqual({ app: 'b' })
    expect(back.home.length).toBe(2)
  })

  it('keeps an app once on each shelf: one taken from All apps replaces the one there', () => {
    const again = putOnHome(start, appItem('e'), { x: 0, y: 2 })
    expect(toStored(again).home.filter((item) => 'app' in item)).toEqual([{ app: 'e', x: 0, y: 2 }])
    expect(toStored(putInDock(start, appItem('a'), 1)).dock).toEqual([{ app: 'b' }, { app: 'a' }, { name: 'Two', apps: ['c', 'd'] }])
  })

  it('writes down where the others stepped aside to', () => {
    const key = keyOf(start, 'e')
    const next = putOnHome(start, appItem('q'), { x: -3, y: 0 }, new Map([[key, { x: -2, y: 0 }]]))
    expect(toStored(next).home[0]).toEqual({ app: 'e', x: -2, y: 0 })
  })

  it('orders the dock, counting places without the thing itself', () => {
    const item = start.dock[0]
    if (item === undefined) throw new Error('no dock')
    expect(toStored(putInDock(start, item, 2)).dock?.map((each) => 'app' in each ? each.app : each.name)).toEqual(['b', 'Two', 'a'])
  })
})

describe('folders', () => {
  it('makes one of two apps, where the second one was', () => {
    const next = joinItems(start, start.dock[0] ?? appItem('a'), keyOf(start, 'e'), named)
    expect(toStored(next).home[0]).toEqual({ name: 'New', apps: ['e', 'a'], x: -3, y: 0 })
    expect(holds(next.dock, 'a')).toBe(false)
  })

  it('takes one more app, and the same app once', () => {
    const into = joinItems(start, appItem('k'), keyOf(start, 'Two'), named)
    expect(toStored(into).dock?.[2]).toEqual({ name: 'Two', apps: ['c', 'd', 'k'] })
    expect(sameArrangement(joinItems(into, appItem('k'), keyOf(into, 'Two'), named), into)).toBe(true)
  })

  it('never puts a folder in a folder', () => {
    const two = start.dock[2]
    if (two === undefined) throw new Error('no folder')
    expect(joinItems(start, two, keyOf(start, 'Three'), named)).toBe(start)
  })

  it('is an app again with one left, in the same place, and can be renamed', () => {
    const one = takeFromFolder(start, keyOf(start, 'Two'), 'c')
    expect(toStored(one).dock?.[2]).toEqual({ app: 'd' })
    expect(toStored(renameFolder(start, keyOf(start, 'Three'), 'Mine')).home[1]).toMatchObject({ name: 'Mine', x: 2, y: 1 })
  })
})

describe('taking away', () => {
  it('removes one thing', () => {
    expect(removeItem(start, keyOf(start, 'Three')).home.length).toBe(1)
  })

  it('hides an app everywhere it is', () => {
    const next = hideApp(hideApp(start, 'c'), 'e')
    expect(toStored(next)).toEqual({ dock: [{ app: 'a' }, { app: 'b' }, { app: 'd' }], home: [{ name: 'Three', apps: ['f', 'g', 'h'], x: 2, y: 1 }], hidden: ['z', 'c', 'e'] })
  })

  it('changes nothing of the arrangement it was given', () => {
    expect(toStored(start)).toEqual(stored)
  })
})
