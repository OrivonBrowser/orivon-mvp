// pressConfirm against a fake sheet and the real guard clock: no Electron is launched.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'

vi.mock('../../src/main/overlays/tab-slots.js', () => ({ slotClosed: vi.fn() }))
vi.mock('../../src/main/shell/confirm-sheet/confirm-cover-overlay.js', () => ({ coverIsUp: () => true, CONFIRM_COVER_OVERLAY: 'confirm-cover' }))
/** What a `delay` of the harness does: nothing, unless a test gives time a meaning. */
const pause = vi.hoisted(() => ({ run: async (_ms: number): Promise<void> => {} }))
vi.mock('./smoke-helpers.mjs', async (original) => ({ ...await original<object>(), delay: async (ms: number) => { await pause.run(ms) }, popoverShown: async () => true }))

const { holdGuardClock, advanceGuardClock } = await import('../../src/main/shell/confirm-sheet/confirm-sheet-overlay.js')
const { createConfirmGate } = await import('../../src/main/shell/confirm-sheet/confirm-gate.js')
const { pressConfirm, pressReject, waitConfirm } = await import('./confirm-support.js')

interface Hook { holdGuard: (held: boolean) => boolean, advanceGuard: (ms: number) => void }
const slot = globalThis as unknown as { __orivonDevAskConfirmation?: Hook }

/** A sheet that wants two presses; `clicks` counts the presses it was given. */
function sheet (): { page: Page, clicks: { n: number } } {
  const clicks = { n: 0 }
  const page = {
    url: () => 'overlay=confirm-sheet',
    isClosed: () => false,
    waitForSelector: async () => {},
    evaluate: async () => {},
    locator: () => ({ evaluate: async () => true, click: async () => { clicks.n++ } })
  } as unknown as Page
  return { page, clicks }
}

/** An app whose main process is this one, with the real guard clock behind the test hook. */
const app = (page: Page): ElectronApplication => ({
  windows: () => [page],
  evaluate: async (body: (electron: unknown, arg: unknown) => unknown, arg: unknown) => await body({}, arg)
}) as unknown as ElectronApplication

afterEach(() => {
  pause.run = async () => {}
  holdGuardClock(false)
  delete slot.__orivonDevAskConfirmation
  vi.useRealTimers()
})

async function pressOn (held: boolean): Promise<{ clicks: number, advances: number, clockHeldAfter: boolean }> {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(100_000)
  let advances = 0
  slot.__orivonDevAskConfirmation = { holdGuard: holdGuardClock, advanceGuard: (ms) => { advances++; advanceGuardClock(ms) } }
  if (held) holdGuardClock(true)
  const { page, clicks } = sheet()
  await waitConfirm(app(page))
  await pressConfirm(page)
  const clockHeldAfter = holdGuardClock(true)
  return { clicks: clicks.n, advances, clockHeldAfter }
}

describe('pressConfirm on a sheet that wants two presses', () => {
  it('holds the guard clock for the pair and lets it go after, when it was running', async () => {
    expect(await pressOn(false)).toEqual({ clicks: 2, advances: 1, clockHeldAfter: false })
  })

  it('leaves the hold of a spec that holds the clock itself as it found it, and still sets the gap between the presses on that clock', async () => {
    expect(await pressOn(true)).toEqual({ clicks: 2, advances: 1, clockHeldAfter: true })
  })
})

/**
 * A sheet of one press whose page says, for each press made, what it came to: `taken`, or `dropped` by its guard. `drawnOver` is whether another sheet
 * is drawn in its place by the time a press would be made again. Returns what the spec saw of it.
 */
function guardingSheet (results: string[], drawnOver = false): { page: Page, clicks: { n: number }, ready: string[] } {
  const clicks = { n: 0 }
  const ready: string[] = []
  const page = {
    url: () => 'overlay=confirm-sheet',
    isClosed: () => false,
    waitForSelector: async (selector: string) => { ready.push(selector) },
    // The read of what a press came to is the one that is given the limit of its wait; the watch of a press made again is given true.
    evaluate: async (_body: unknown, arg?: unknown) => typeof arg === 'number' ? results.shift() ?? 'taken' : arg === true && drawnOver ? false : undefined,
    locator: () => ({ evaluate: async () => false, click: async () => { clicks.n++ } })
  } as unknown as Page
  return { page, clicks, ready }
}

describe('pressConfirm on a sheet whose guard may drop a press', () => {
  it('presses again, once the sheet is ready, when the guard dropped the press, as a person does', async () => {
    const { page, clicks, ready } = guardingSheet(['dropped', 'dropped', 'taken'])
    await pressConfirm(page)
    expect(clicks.n).toBe(3)
    expect(ready).toEqual(['.cs[data-phase="ask"]:not(.arming)', '.cs[data-phase="ask"]:not(.arming)'])
  })

  it('presses once when the sheet took the press', async () => {
    const { page, clicks, ready } = guardingSheet(['taken'])
    await pressConfirm(page)
    expect(clicks.n).toBe(1)
    expect(ready).toEqual([])
  })

  it('gives up after a few presses a sheet that always drops them, and leaves the spec to say what it expected', async () => {
    const { page, clicks } = guardingSheet(Array.from({ length: 20 }, () => 'dropped'))
    await pressConfirm(page)
    expect(clicks.n).toBe(6)
  })

  it('never presses again once another sheet is drawn in place of the one it pressed: the next sheet of a chain is the spec\'s to see', async () => {
    const { page, clicks } = guardingSheet(['dropped', 'taken'], true)
    await pressConfirm(page)
    expect(clicks.n).toBe(1)
  })
})

/**
 * A sheet that closes when Reject is taken: its page says, for each click made, whether it landed in the guard (`drops`), and is gone once the sheet
 * closed. `drawnOver` is whether another sheet is drawn in its place by the time a click would be made again.
 */
function rejectingSheet (drops: boolean[], closed = false, drawnOver = false): { page: Page, clicks: { n: number }, ready: string[], read: { n: number } } {
  const clicks = { n: 0 }
  const read = { n: 0 }
  const ready: string[] = []
  const page = {
    url: () => 'overlay=confirm-sheet',
    isClosed: () => false,
    waitForSelector: async (selector: string) => { ready.push(selector) },
    // The click's watch is set by a body that listens, and is given true for a click made again; the read of what the click came to is the other one.
    evaluate: async (body: unknown, again?: unknown) => {
      if (String(body).includes('addEventListener')) return again === true && drawnOver ? false : undefined
      read.n++
      if (closed) throw new Error('page.evaluate: Target page, context or browser has been closed')
      return drops.shift() === true
    },
    locator: () => ({ evaluate: async () => false, click: async () => { clicks.n++ } })
  } as unknown as Page
  return { page, clicks, ready, read }
}

describe('pressReject on a sheet whose guard may drop a click', () => {
  it('presses again, once the sheet is ready, when the click landed in the guard', async () => {
    const { page, clicks, ready } = rejectingSheet([true, true, false])
    await pressReject(page)
    expect(clicks.n).toBe(3)
    expect(ready).toEqual(['.cs[data-phase="ask"]:not(.arming)', '.cs[data-phase="ask"]:not(.arming)'])
  })

  it('presses once, and reads the page once, when the click landed after the guard: a press that is taken leaves nothing on the page to wait for', async () => {
    const { page, clicks, ready, read } = rejectingSheet([false])
    await pressReject(page)
    expect(clicks.n).toBe(1)
    expect(read.n).toBe(1)
    expect(ready).toEqual([])
  })

  it('leaves a sheet that closed under the press alone', async () => {
    const { page, clicks } = rejectingSheet([], true)
    await pressReject(page)
    expect(clicks.n).toBe(1)
  })

  it('gives up after a few presses a sheet that always drops them, and leaves the spec to say what it expected', async () => {
    const { page, clicks } = rejectingSheet(Array.from({ length: 20 }, () => true))
    await pressReject(page)
    expect(clicks.n).toBe(6)
  })

  it('never clicks again once another sheet is drawn in place of the one it clicked', async () => {
    const { page, clicks } = rejectingSheet([true, false], false, true)
    await pressReject(page)
    expect(clicks.n).toBe(1)
  })
})

/** How long a click of the harness takes on a loaded machine. */
const CLICK_MS = 330

/**
 * A sheet of two presses on one fake clock: main's real gate on the guard clock a test holds, and a page that dims for a guard's length
 * whenever main re-arms (`lag` after it, the time the report takes) and drops a click made while it dims. Every call of the harness takes
 * a few ms of the clock, and a `delay` takes its time. `rearms` are the times main restarts the guard, from the start of the run.
 */
function twoPressSheet (rearms: number[], lag: number): { page: Page, app: ElectronApplication, started: number, runTo: (ms: number) => void, answered: () => boolean, clicks: () => number, advances: number[] } {
  const started = 100_000
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(started)
  let held: number | null = null
  const clock = (): number => held ?? Date.now()
  const gate = createConfirmGate({ now: clock, doublePress: true })
  gate.show()
  gate.drawn()
  const advances: number[] = []
  slot.__orivonDevAskConfirmation = {
    holdGuard: (on) => { const was = held !== null; held = on ? held ?? Date.now() : null; return was },
    advanceGuard: (ms) => { advances.push(ms); if (held !== null) held += ms }
  }
  const pending = rearms.map((at) => started + at).sort((a, b) => a - b)
  let armingUntil = started + 500
  let pressed = false
  let answered = false
  let clicks = 0
  let clickedArming = false
  const watchers: Array<() => void> = []
  /** Moves the fake clock on by `ms`, main re-arming at each of its times on the way. */
  const advance = (ms: number): void => {
    const end = Date.now() + ms
    while (pending.length > 0 && (pending[0] ?? Infinity) <= end) {
      const at = pending.shift() ?? end
      vi.setSystemTime(at)
      gate.rearm()
      armingUntil = at + lag + 500
      pressed = false
    }
    vi.setSystemTime(end)
  }
  pause.run = async (ms) => { advance(ms) }
  const page = {
    url: () => 'overlay=confirm-sheet',
    isClosed: () => false,
    waitForSelector: async (selector: string) => {
      advance(5)
      if (selector.includes(':not(.arming)')) while (Date.now() < armingUntil) advance(10)
    },
    evaluate: async (body: unknown, limit?: unknown) => {
      advance(5)
      const text = String(body)
      if (typeof limit === 'number') return clickedArming || Date.now() < armingUntil ? 'dropped' : 'taken'
      if (text.includes('.cs-confirm.pressed')) return await new Promise<void>((resolve) => { if (pressed) resolve(); else watchers.push(resolve) })
      return undefined
    },
    locator: () => ({
      evaluate: async () => true,
      // A click takes as long as the machine takes to deliver it, and the page judges the press as it ends.
      click: async () => {
        advance(CLICK_MS)
        clicks++
        clickedArming = Date.now() < armingUntil
        if (clickedArming) return
        const outcome = gate.confirm()
        if (outcome === 'first') { pressed = true; for (const resolve of watchers.splice(0)) resolve() }
        if (outcome === 'answer') answered = true
      }
    })
  } as unknown as Page
  const app = { windows: () => [page], evaluate: async (body: (electron: unknown, arg: unknown) => unknown, arg: unknown) => await body({}, arg) } as unknown as ElectronApplication
  return { page, app, started, runTo: (ms) => { advance(started + ms - Date.now()) }, answered: () => answered, clicks: () => clicks, advances }
}

describe('pressConfirm on a sheet whose guard restarts while the pair holds the guard clock', () => {
  it('answers a sheet that main re-armed after the clock was held: the guard has to run on the held clock too', async () => {
    const sheet = twoPressSheet([530], 0)
    await waitConfirm(sheet.app)
    sheet.runTo(510)
    await pressConfirm(sheet.page)
    expect(sheet.answered()).toBe(true)
  })

  it('answers a sheet that main re-armed less than a guard before the hold, which the page learned of after the spec saw it ready', async () => {
    const sheet = twoPressSheet([635], 40)
    await waitConfirm(sheet.app)
    sheet.runTo(960)
    await pressConfirm(sheet.page)
    expect(sheet.answered()).toBe(true)
  })

  it('moves the held clock by the time it waits for the guard and by the gap, and never ahead of the clock of the day', async () => {
    const sheet = twoPressSheet([635], 40)
    await waitConfirm(sheet.app)
    sheet.runTo(960)
    await pressConfirm(sheet.page)
    const total = sheet.advances.reduce((sum, ms) => sum + ms, 0)
    expect(total).toBeLessThanOrEqual(Date.now() - (sheet.started + 960))
    expect(sheet.advances.at(-1)).toBe(700)
  })
})
