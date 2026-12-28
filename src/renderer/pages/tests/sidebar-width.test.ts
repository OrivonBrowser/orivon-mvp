import { describe, expect, it } from 'vitest'
import { clampWidth, DEFAULT_WIDTH, KEY_STEP, KEY_STEP_LARGE, MAX_WIDTH, maxWidthFor, MIN_CONTENT_WIDTH, MIN_WIDTH, readWidth, widthFromKey, writeWidth } from '../settings/sidebar-width.js'
import type { WidthStore } from '../settings/sidebar-width.js'

describe('the limits of the sidebar\'s width', () => {
  it('is 272 px by default, between 200 and 480', () => {
    expect([DEFAULT_WIDTH, MIN_WIDTH, MAX_WIDTH]).toEqual([272, 200, 480])
  })

  it('allows the widest in a wide window, and leaves the content column its room in a narrow one', () => {
    expect(maxWidthFor(1600)).toBe(MAX_WIDTH)
    expect(maxWidthFor(MAX_WIDTH + MIN_CONTENT_WIDTH)).toBe(MAX_WIDTH)
    expect(maxWidthFor(800)).toBe(800 - MIN_CONTENT_WIDTH)
    expect(maxWidthFor(300)).toBe(MIN_WIDTH)
  })

  it('holds a width between the minimum and what the window allows, and rounds it', () => {
    expect(clampWidth(100, 1600)).toBe(MIN_WIDTH)
    expect(clampWidth(900, 1600)).toBe(MAX_WIDTH)
    expect(clampWidth(333.6, 1600)).toBe(334)
    expect(clampWidth(480, 800)).toBe(380)
  })

  it('takes the default for what is not a number, and never a width the window cannot hold', () => {
    expect(clampWidth(Number.NaN, 1600)).toBe(DEFAULT_WIDTH)
    expect(clampWidth(Number.POSITIVE_INFINITY, 1600)).toBe(DEFAULT_WIDTH)
    expect(clampWidth(Number.NaN, 640)).toBe(maxWidthFor(640))
  })
})

describe('what a key asks for', () => {
  it('moves the edge right by a step, further with Shift, left the other way, and stops at the limits', () => {
    expect(widthFromKey('ArrowRight', 272, 1600, false)).toBe(272 + KEY_STEP)
    expect(widthFromKey('ArrowLeft', 272, 1600, false)).toBe(272 - KEY_STEP)
    expect(widthFromKey('ArrowRight', 272, 1600, true)).toBe(272 + KEY_STEP_LARGE)
    expect(widthFromKey('ArrowLeft', MIN_WIDTH, 1600, false)).toBe(MIN_WIDTH)
    expect(widthFromKey('ArrowRight', MAX_WIDTH, 1600, false)).toBe(MAX_WIDTH)
  })

  it('goes to the minimum on Home and to what the window allows on End, and ignores every other key', () => {
    expect(widthFromKey('Home', 300, 1600, false)).toBe(MIN_WIDTH)
    expect(widthFromKey('End', 300, 1600, false)).toBe(MAX_WIDTH)
    expect(widthFromKey('End', 300, 800, false)).toBe(380)
    for (const key of ['Enter', 'ArrowUp', 'a', 'Tab']) expect(widthFromKey(key, 300, 1600, false)).toBeNull()
  })
})

function memory (): WidthStore & { kept: Map<string, string> } {
  const kept = new Map<string, string>()
  return { kept, getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value) }, removeItem: (key) => { kept.delete(key) } }
}

describe('the width kept between visits', () => {
  it('reads back what was written, and nothing when nothing was', () => {
    const store = memory()
    expect(readWidth(() => store)).toBeNull()
    writeWidth(() => store, 344)
    expect(readWidth(() => store)).toBe(344)
  })

  it('forgets it when the default is put back', () => {
    const store = memory()
    writeWidth(() => store, 344)
    writeWidth(() => store, null)
    expect(store.kept.size).toBe(0)
    expect(readWidth(() => store)).toBeNull()
  })

  it.each(['', 'wide', '-5', '3.5', '12345', '300px', 'NaN', '0x20'])('reads nothing from %j', (text) => {
    const store = memory()
    store.kept.set('orivon.settings.sidebarWidth', text)
    expect(readWidth(() => store)).toBeNull()
  })

  it('works the same with no storage, or one that throws', () => {
    const refusing: WidthStore = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') }, removeItem: () => { throw new Error('denied') } }
    const denied = (): WidthStore | null => { throw new Error('no storage') }
    for (const store of [() => null, () => refusing, denied]) {
      expect(readWidth(store)).toBeNull()
      expect(() => { writeWidth(store, 300); writeWidth(store, null) }).not.toThrow()
    }
  })
})
