import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { createDoorEvents } from '../page-door-events.js'
import type { DoorPoll } from '../page-door-events.js'

const sleep = async (ms: number): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)) }

function world () {
  const tick = vi.fn(async () => 'same' as string | undefined)
  const events = createDoorEvents({ tick, waitMs: 60, tickMs: 10 })
  const tab = Object.assign(new EventEmitter(), { mainFrame: {} })
  const watch = vi.fn(async () => ({ events: [] as never[], told: { at: 1 } }))
  const poll = (more: Partial<DoorPoll> = {}) => events.poll({ tab, frame: tab.mainFrame, origin: 'https://a.example', door: 'fixture', abandoned: new AbortController().signal, watch, ...more })
  return { tick, events, tab, watch, poll }
}

describe('the events of a door', () => {
  it('asks what changed by itself only while a page waits', async () => {
    const w = world()
    await sleep(30)
    expect(w.tick).not.toHaveBeenCalled()
    await w.poll()
    expect(w.tick.mock.calls.length).toBeGreaterThan(0)
    const after = w.tick.mock.calls.length
    await sleep(40)
    expect(w.tick.mock.calls.length).toBe(after)
  })

  it('has no door for a frame that is not the tab\'s top frame', async () => {
    const w = world()
    await expect(w.poll({ frame: {} })).rejects.toMatchObject({ code: 'denied' })
    expect(w.watch).not.toHaveBeenCalled()
  })

  it('ends the wait when the tab navigates to another document, and not for a move within one', async () => {
    const w = world()
    let settled = false
    const waiting = w.poll().then((value) => { settled = true; return value })
    await sleep(5)
    w.tab.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    w.tab.emit('did-start-navigation', { isMainFrame: false })
    await sleep(5)
    expect(settled).toBe(false)
    w.tab.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    expect(await waiting).toBeNull()
  })

  it('ends the older wait of a tab when it waits again', async () => {
    const w = world()
    const first = w.poll()
    await sleep(5)
    const second = w.poll()
    expect(await first).toBeNull()
    expect(await second).toBeNull()
  })
})
