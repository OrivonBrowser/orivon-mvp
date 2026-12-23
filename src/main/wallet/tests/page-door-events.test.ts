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

  it('ends when the page stops waiting, and at its own clock when nothing happens', async () => {
    const w = world()
    const abandoned = new AbortController()
    const waiting = w.poll({ abandoned: abandoned.signal })
    await sleep(5)
    abandoned.abort()
    expect(await waiting).toBeNull()
    const from = Date.now()
    expect(await w.poll()).toBeNull()
    expect(Date.now() - from).toBeGreaterThanOrEqual(50)
  })

  it('drops the page when the tab is destroyed', async () => {
    const w = world()
    const waiting = w.poll()
    await sleep(5)
    w.tab.emit('destroyed')
    expect(await waiting).toBeNull()
    expect(w.tab.listenerCount('did-start-navigation')).toBe(0)
  })

  it('wakes a touched origin\'s pages alone, in every tab that waits, each with its own state', async () => {
    const w = world()
    w.tick.mockResolvedValue(undefined)
    const other = Object.assign(new EventEmitter(), { mainFrame: {} })
    const changed = { connected: false }
    const watch = vi.fn(async (told: unknown) => ({ events: (told !== null && changed.connected ? [{ name: 'accountsChanged', value: [] }] : []) as never[], told: { at: 1 } }))
    const first = w.poll({ watch })
    const second = w.poll({ watch, tab: other, frame: other.mainFrame })
    await sleep(5)
    changed.connected = true
    w.events.touched('https://elsewhere.example')
    await sleep(5)
    expect(watch).toHaveBeenCalledTimes(2)
    w.events.touched('https://a.example')
    expect(await first).toEqual([{ name: 'accountsChanged', value: [] }])
    expect(await second).toEqual([{ name: 'accountsChanged', value: [] }])
  })

  it('never hands a tab\'s next document what was told to the one before', async () => {
    const w = world()
    const seen: unknown[] = []
    const watch = async (told: unknown) => { seen.push(told); return { events: [] as never[], told: { at: 1 } } }
    w.events.told(w.tab, 'https://a.example', 'fixture', { accounts: ['one'] })
    await w.poll({ watch, origin: 'https://b.example' })
    expect(seen[0]).toBeNull()
  })

  it('does not believe a look made before an answer told the page more, and measures the next change against that answer', async () => {
    const w = world()
    w.tick.mockResolvedValue(undefined)
    const seen: unknown[] = []
    w.events.told(w.tab, 'https://a.example', 'fixture', { accounts: [] })
    w.events.touched('https://a.example')
    const watch = async (told: unknown) => {
      seen.push(told)
      if (seen.length === 1) w.events.told(w.tab, 'https://a.example', 'fixture', { accounts: ['one'] })
      return { events: (seen.length === 1 ? [{ name: 'accountsChanged', value: ['stale'] }] : []) as never[], told: {} }
    }
    expect(await w.poll({ watch })).toBeNull()
    expect(seen).toEqual([{ accounts: [] }, { accounts: ['one'] }])
  })

  it('answers none when it could not look, and looks again at the next wait', async () => {
    const w = world()
    const watch = vi.fn(async () => undefined)
    w.events.told(w.tab, 'https://a.example', 'fixture', { accounts: [] })
    w.events.touched('https://a.example')
    expect(await w.poll({ watch })).toBeNull()
    expect(await w.poll({ watch })).toBeNull()
    expect(watch).toHaveBeenCalledTimes(2)
  })
})
