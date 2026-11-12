// pressConfirm against a fake sheet and the real guard clock: no Electron is launched.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'

vi.mock('../../src/main/overlays/tab-slots.js', () => ({ slotClosed: vi.fn() }))
vi.mock('../../src/main/shell/confirm-sheet/confirm-cover-overlay.js', () => ({ coverIsUp: () => true, CONFIRM_COVER_OVERLAY: 'confirm-cover' }))
vi.mock('./smoke-helpers.mjs', async (original) => ({ ...await original<object>(), delay: async () => {}, popoverShown: async () => true }))

const { holdGuardClock, advanceGuardClock } = await import('../../src/main/shell/confirm-sheet/confirm-sheet-overlay.js')
const { pressConfirm, waitConfirm } = await import('./confirm-support.js')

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
