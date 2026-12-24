import { describe, expect, it } from 'vitest'
import { OTHER_LANE_WINDOW, PAGE_LANE_ROOM, createPostingWindow, placesFor } from '../channel-lane.js'
import type { Turn } from '../channel-lane.js'

/** A window of `size` places, and a way to start a turn whose post records its name and whose drop records the error and ends the turn, as the channel's does. */
function rigWindow (size: number): { readonly window: ReturnType<typeof createPostingWindow>, readonly posted: string[], readonly dropped: Array<[string, unknown]>, readonly start: (name: string, lane?: 'page') => Turn } {
  const window = createPostingWindow(size)
  const posted: string[] = []
  const dropped: Array<[string, unknown]> = []
  const start = (name: string, lane?: 'page'): Turn => {
    const turn = window.turn(lane)
    turn.start(() => { posted.push(name) }, (error) => { dropped.push([name, error]); turn.end() })
    return turn
  }
  return { window, posted, dropped, start }
}

describe('the window of calls an integration is handed at once', () => {
  it('is eight calls, with the places of the page the person opens left as they are', () => {
    expect(OTHER_LANE_WINDOW).toBe(48)
    expect(placesFor(undefined, 32)).toBe(32 - PAGE_LANE_ROOM)
    expect(placesFor('page', 32)).toBe(32)
  })

  it('posts a call at once while it has room and holds the rest, oldest first', () => {
    const { window, posted, start } = rigWindow(2)
    const first = start('a')
    start('b')
    start('c')
    start('d')
    expect(posted).toEqual(['a', 'b'])
    expect(window.waiting()).toBe(2)
    expect(first.end()).toBe(true)
    expect(posted).toEqual(['a', 'b', 'c'])
    expect(window.waiting()).toBe(1)
  })

  it('never holds a call that serves a page the person opened, and does not count it in the window', () => {
    const { window, posted, start } = rigWindow(1)
    start('a')
    const page = start('page', 'page')
    start('b')
    expect(posted).toEqual(['a', 'page'])
    expect(window.waiting()).toBe(1)
    page.end()
    expect(posted).toEqual(['a', 'page'])
  })

  it('ends a turn once: a second end gives no place back and posts nothing', () => {
    const { posted, start } = rigWindow(1)
    const first = start('a')
    start('b')
    start('c')
    expect(first.end()).toBe(true)
    expect(first.end()).toBe(false)
    expect(posted).toEqual(['a', 'b'])
  })

  it('drops a waiting turn when it ends, never posts it, and tells that it was not posted', () => {
    const { window, posted, start } = rigWindow(1)
    const first = start('a')
    const waiting = start('b')
    start('c')
    expect(waiting.posted()).toBe(false)
    expect(waiting.end()).toBe(true)
    expect(window.waiting()).toBe(1)
    first.end()
    expect(posted).toEqual(['a', 'c'])
    expect(waiting.posted()).toBe(false)
    expect(first.posted()).toBe(true)
  })

  it('ends a turn that never started without taking another waiting turn out of the queue', () => {
    const { window, posted, start } = rigWindow(1)
    const first = start('a')
    start('b')
    expect(window.turn(undefined).end()).toBe(true)
    expect(window.waiting()).toBe(1)
    first.end()
    expect(posted).toEqual(['a', 'b'])
  })

  it('posts the next waiting turn from inside the end of a turn whose post fails', () => {
    const window = createPostingWindow(1)
    const posted: string[] = []
    const failing = window.turn(undefined)
    failing.start(() => { failing.end() }, () => {})
    const next = window.turn(undefined)
    next.start(() => { posted.push('next') }, () => {})
    expect(posted).toEqual(['next'])
    expect(window.waiting()).toBe(0)
  })

  it('drops every waiting turn with the error when it closes, and posts none of them', () => {
    const { window, posted, dropped, start } = rigWindow(1)
    start('a')
    start('b')
    start('c')
    const error = new Error('gone')
    window.close(error)
    expect(dropped).toEqual([['b', error], ['c', error]])
    expect(window.waiting()).toBe(0)
    expect(posted).toEqual(['a'])
  })
})

it('hands an integration the 48 reads of the computer\'s sites at once, none held in main where its deadline would run unsent', () => {
  const window = createPostingWindow()
  let posted = 0
  for (let index = 0; index < 48; index++) window.turn(undefined).start(() => { posted += 1 }, () => {})
  expect(posted).toBe(48)
})
