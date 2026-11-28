// The route applies nothing the name router decides until the router has its first table: a session's first setting, the requests made with
// no session and the composed script are all composed from it, and a table that was empty at that moment would send a name the person gave to
// an integration to the computer's DNS or proxy.

import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NameRouter } from '../../../protocols/name-router.js'
import { FIRST_TABLE_MS, untilFirstNameTable } from '../first-name-table.js'

afterEach(() => { vi.useRealTimers() })

/** Whether `waiting` has settled, read after the microtasks that could settle it ran. */
async function settledWith (waiting: Promise<unknown>): Promise<boolean> {
  let settled = false
  waiting.then(() => { settled = true }, () => { settled = true })
  await Promise.resolve()
  await Promise.resolve()
  return settled
}

describe('the wait for the first table', () => {
  it('lets the route go on at once when the router has its table, and closes nothing', async () => {
    const router = new NameRouter()
    router.setGroups([])
    const log = vi.fn()
    expect(await untilFirstNameTable(router, { log })).toBe('table')
    expect(router.snapshot().table).toBe('fed')
    expect(log).not.toHaveBeenCalled()
  })

  it('holds the route while the router has none, and lets it go once one is fed', async () => {
    vi.useFakeTimers()
    const router = new NameRouter()
    const waiting = untilFirstNameTable(router)
    await vi.advanceTimersByTimeAsync(FIRST_TABLE_MS - 1)
    expect(await settledWith(waiting), 'still waiting just before the bound').toBe(false)
    expect(router.hasTable()).toBe(false)
    router.setGroups([{ key: '*', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }, { kind: 'engine', id: 'engine', state: 'on' }] }])
    expect(await waiting).toBe('table')
    expect(router.pathOf('example.com')).toBe('integration')
    expect(router.snapshot().table).toBe('fed')
  })

  it('closes the router when no table came within the bound, so that a name the person gave to an integration still never reaches the engine, and says so', async () => {
    vi.useFakeTimers()
    const router = new NameRouter()
    const log = vi.fn()
    const closed = vi.fn()
    const waiting = untilFirstNameTable(router, { log, onClosed: closed })
    await vi.advanceTimersByTimeAsync(FIRST_TABLE_MS)
    expect(await waiting).toBe('closed')
    expect(router.snapshot().table).toBe('closed')
    expect(router.pathOf('example.com')).toBe('integration')
    expect(log).toHaveBeenCalledTimes(1)
    expect(closed).toHaveBeenCalledTimes(1)
  })

  it('leaves no timer behind once the table came', async () => {
    vi.useFakeTimers()
    const router = new NameRouter()
    const waiting = untilFirstNameTable(router)
    router.setGroups([])
    await waiting
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('where the route waits', () => {
  const text = readFileSync(new URL('../route-subsystem.ts', import.meta.url), 'utf8')
  const afterReady = text.slice(text.indexOf('afterReady: async'))
  const at = (needle: string): number => afterReady.indexOf(needle)

  it('is the first thing its start does, before the launch\'s dead end is let go, a session is adopted or the requests made with no session are pointed', () => {
    expect(at('holdForFirstNameTable()')).toBeGreaterThan(-1)
    for (const later of ['launchedDeadEnd()', 'releaseAppRequests(', 'adopt(session.defaultSession)', 'routes.controller.startShared()', 'await mirror.start()']) {
      expect(at('holdForFirstNameTable()'), later).toBeLessThan(at(later))
    }
  })
})
