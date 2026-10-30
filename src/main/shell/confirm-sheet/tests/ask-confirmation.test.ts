import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SlotAsk } from '../../../overlays/tab-slots.js'
import { FakeContents, SPEC, fakeSlots, fakeWindow } from './confirm-support.js'

const slots = fakeSlots()
vi.mock('../../../overlays/tab-slots.js', () => ({ requestSlot: (ask: SlotAsk) => slots.request(ask), slotClosed: vi.fn() }))

const { askConfirmation, openConfirmation } = await import('../ask-confirmation.js')
const { heldConfirmation } = await import('../confirm-sheet-overlay.js')

const covers = (): typeof slots.asks => slots.asks.filter((recorded) => recorded.ask.slot === 'cover')
const sheets = (): typeof slots.asks => slots.asks.filter((recorded) => recorded.ask.slot === 'center')
const idOf = (recorded: (typeof slots.asks)[number] | undefined): string => (recorded?.ask.payload as { id: string }).id
const navigate = (contents: FakeContents, details = { isMainFrame: true, isSameDocument: false }): void => { contents.emit('did-start-navigation', details) }

beforeEach(() => { slots.asks.length = 0 })
afterEach(() => { vi.useRealTimers() })

describe('openConfirmation: one wash behind all of a tab\'s sheets', () => {
  it('asks the wash that holds the tab\'s cover once, with the first sheet, and the sheet in the centre slot', () => {
    const fake = fakeWindow()
    void openConfirmation(fake.window, 'a', SPEC).answer
    expect(covers()).toHaveLength(1)
    expect(covers()[0]?.ask).toMatchObject({ overlay: 'confirm-cover', holdsCover: true, tabId: 'a' })
    expect(sheets()).toHaveLength(1)
    expect(sheets()[0]?.ask).toMatchObject({ overlay: 'confirm-sheet', tabId: 'a' })
    expect(fake.prewarmed.sort()).toEqual(['confirm-cover', 'confirm-sheet'])
  })

  it('keeps the same wash for a second sheet, and withdraws it only after the last one has ended', async () => {
    const fake = fakeWindow()
    const first = openConfirmation(fake.window, 'a', SPEC)
    const second = openConfirmation(fake.window, 'a', SPEC)
    expect(covers()).toHaveLength(1)
    heldConfirmation(idOf(sheets()[0]))?.settle('reject')
    slots.end(sheets()[0] as never, 'request')
    await expect(first.answer).resolves.toBe('reject')
    expect(covers()[0]?.cancelled).toBe(0)
    expect(covers()[0]?.done).toBe(false)
    heldConfirmation(idOf(sheets()[1]))?.settle('confirm')
    second.finish()
    await expect(second.answer).resolves.toBe('confirm')
    expect(covers()[0]?.cancelled).toBe(1)
  })

  it('asks a new wash for a later sheet of the tab once the earlier ones have all ended', () => {
    const fake = fakeWindow()
    openConfirmation(fake.window, 'a', SPEC).finish()
    expect(covers()).toHaveLength(1)
    void openConfirmation(fake.window, 'a', SPEC)
    expect(covers()).toHaveLength(2)
  })

  it('keeps a wash for each tab', () => {
    const fake = fakeWindow(['a', 'b'])
    void openConfirmation(fake.window, 'a', SPEC)
    void openConfirmation(fake.window, 'b', SPEC)
    expect(covers().map((recorded) => recorded.ask.tabId)).toEqual(['a', 'b'])
  })

  it('cancels every sheet of the tab when the wash ends under them, and not when it is withdrawn by the last sheet', async () => {
    const fake = fakeWindow()
    const first = openConfirmation(fake.window, 'a', SPEC)
    const second = openConfirmation(fake.window, 'a', SPEC)
    slots.end(covers()[0] as never, 'tab-closed')
    await expect(first.answer).resolves.toBe('cancelled')
    await expect(second.answer).resolves.toBe('cancelled')
    expect(sheets().every((recorded) => recorded.done)).toBe(true)
  })
})

describe('openConfirmation: how a sheet ends', () => {
  it('answers reject on Escape and cancelled on every other end', async () => {
    const fake = fakeWindow()
    const escaped = openConfirmation(fake.window, 'a', SPEC)
    slots.end(sheets()[0] as never, 'escape')
    await expect(escaped.answer).resolves.toBe('reject')
    for (const reason of ['tab-closed', 'window-closed', 'queue-full', 'blur', 'layout'] as const) {
      const other = openConfirmation(fake.window, 'a', SPEC)
      slots.end(sheets().at(-1) as never, reason)
      await expect(other.answer).resolves.toBe('cancelled')
    }
  })

  it('keeps an answer the person gave when the sheet ends afterwards', async () => {
    const fake = fakeWindow()
    const asked = openConfirmation(fake.window, 'a', SPEC)
    heldConfirmation(idOf(sheets()[0]))?.settle('confirm')
    slots.end(sheets()[0] as never, 'tab-closed')
    await expect(asked.answer).resolves.toBe('confirm')
  })

  it('releases what it held when it ends', () => {
    const fake = fakeWindow()
    void openConfirmation(fake.window, 'a', SPEC)
    const id = idOf(sheets()[0])
    expect(heldConfirmation(id)).toBeDefined()
    slots.end(sheets()[0] as never, 'request')
    expect(heldConfirmation(id)).toBeUndefined()
  })

  it('is cancelled at once, with nothing asked, for a tab that is gone, a closed window or an abort that has fired', async () => {
    const fake = fakeWindow()
    await expect(openConfirmation(fake.window, 'missing', SPEC).answer).resolves.toBe('cancelled')
    fake.state.destroyed = true
    await expect(openConfirmation(fake.window, 'a', SPEC).answer).resolves.toBe('cancelled')
    fake.state.destroyed = false
    const controller = new AbortController()
    controller.abort()
    await expect(openConfirmation(fake.window, 'a', SPEC, { signal: controller.signal }).answer).resolves.toBe('cancelled')
    expect(slots.asks).toHaveLength(0)
  })

  it('ends as cancelled, and withdraws the wash, when the abort signal fires while it waits', async () => {
    const fake = fakeWindow()
    const controller = new AbortController()
    const asked = openConfirmation(fake.window, 'a', SPEC, { signal: controller.signal })
    controller.abort()
    await expect(asked.answer).resolves.toBe('cancelled')
    expect(sheets()[0]?.cancelled).toBe(1)
    expect(covers()[0]?.cancelled).toBe(1)
  })

  it('ends as cancelled when the queue is full, without leaving a wash behind', async () => {
    const fake = fakeWindow()
    const original = slots.request
    slots.request = (ask) => {
      const handle = original(ask)
      if (ask.slot === 'center') slots.end(slots.asks.at(-1) as never, 'queue-full')
      return handle
    }
    const asked = openConfirmation(fake.window, 'a', SPEC)
    await expect(asked.answer).resolves.toBe('cancelled')
    expect(covers()[0]?.cancelled).toBe(1)
    slots.request = original
  })
})

describe('openConfirmation: a navigation of the tab', () => {
  it('cancels every sheet at the first main-frame cross-document navigation start, whoever started it', async () => {
    const fake = fakeWindow()
    const first = openConfirmation(fake.window, 'a', SPEC)
    const second = openConfirmation(fake.window, 'a', SPEC)
    navigate(fake.contents.get('a') as FakeContents)
    await expect(first.answer).resolves.toBe('cancelled')
    await expect(second.answer).resolves.toBe('cancelled')
    expect(covers()[0]?.cancelled).toBe(1)
  })

  it('withdraws the wash with the sheets, so a cover asked after the navigation is never refused by it', async () => {
    const fake = fakeWindow()
    const asked = openConfirmation(fake.window, 'a', SPEC)
    navigate(fake.contents.get('a') as FakeContents)
    await expect(asked.answer).resolves.toBe('cancelled')
    expect(covers()[0]?.cancelled).toBe(1)
    expect(covers()[0]?.done).toBe(true)
  })

  it('does not end for a subframe\'s navigation or one inside the same document', async () => {
    const fake = fakeWindow()
    const asked = openConfirmation(fake.window, 'a', SPEC)
    navigate(fake.contents.get('a') as FakeContents, { isMainFrame: false, isSameDocument: false })
    navigate(fake.contents.get('a') as FakeContents, { isMainFrame: true, isSameDocument: true })
    heldConfirmation(idOf(sheets()[0]))?.settle('reject')
    slots.end(sheets()[0] as never, 'request')
    await expect(asked.answer).resolves.toBe('reject')
  })

  it('ends when the tab\'s contents are destroyed, and stops watching once it is over', async () => {
    const fake = fakeWindow()
    const contents = fake.contents.get('a') as FakeContents
    const asked = openConfirmation(fake.window, 'a', SPEC)
    expect(contents.listenerCount('did-start-navigation')).toBe(1)
    contents.emit('destroyed')
    await expect(asked.answer).resolves.toBe('cancelled')
    expect(contents.listenerCount('did-start-navigation')).toBe(0)
  })
})

describe('openConfirmation: a page that holds the whole screen', () => {
  it('is asked to leave it first, and the sheet shows once the toolbar is back', () => {
    vi.useFakeTimers()
    const fake = fakeWindow()
    fake.state.chromeVisible = false
    void openConfirmation(fake.window, 'a', SPEC)
    expect(fake.state.fullscreenExits).toBe(1)
    expect(slots.asks).toHaveLength(0)
    vi.advanceTimersByTime(200)
    expect(slots.asks).toHaveLength(0)
    fake.state.chromeVisible = true
    vi.advanceTimersByTime(60)
    expect(sheets()).toHaveLength(1)
  })

  it('gives up as cancelled when the page will not leave', async () => {
    vi.useFakeTimers()
    const fake = fakeWindow()
    fake.state.chromeVisible = false
    const asked = openConfirmation(fake.window, 'a', SPEC)
    vi.advanceTimersByTime(6_000)
    await expect(asked.answer).resolves.toBe('cancelled')
    expect(slots.asks).toHaveLength(0)
  })

  it('is cancelled by a navigation of the tab while it waits for the page to leave fullscreen, and shows nothing after', async () => {
    vi.useFakeTimers()
    const fake = fakeWindow()
    fake.state.chromeVisible = false
    const contents = fake.contents.get('a') as FakeContents
    const asked = openConfirmation(fake.window, 'a', SPEC)
    expect(contents.listenerCount('did-start-navigation')).toBe(1)
    navigate(contents)
    fake.state.chromeVisible = true
    vi.advanceTimersByTime(200)
    await expect(asked.answer).resolves.toBe('cancelled')
    expect(slots.asks).toHaveLength(0)
    expect(contents.listenerCount('did-start-navigation')).toBe(0)
  })

  it('is cancelled when the tab\'s contents are destroyed during the wait, and hands the watch to the tab once it shows', async () => {
    vi.useFakeTimers()
    const fake = fakeWindow()
    fake.state.chromeVisible = false
    const contents = fake.contents.get('a') as FakeContents
    const gone = openConfirmation(fake.window, 'a', SPEC)
    contents.emit('destroyed')
    await expect(gone.answer).resolves.toBe('cancelled')
    expect(slots.asks).toHaveLength(0)
    const shown = openConfirmation(fake.window, 'a', SPEC)
    fake.state.chromeVisible = true
    vi.advanceTimersByTime(60)
    expect(sheets()).toHaveLength(1)
    expect(contents.listenerCount('did-start-navigation')).toBe(1)
    navigate(contents)
    await expect(shown.answer).resolves.toBe('cancelled')
  })

  it('does not wait for a tab that is behind: its sheet waits in the slot', () => {
    const fake = fakeWindow(['a', 'b'], 'a')
    fake.state.chromeVisible = false
    void openConfirmation(fake.window, 'b', SPEC)
    expect(fake.state.fullscreenExits).toBe(0)
    expect(sheets()).toHaveLength(1)
  })
})

describe('openConfirmation: after Confirm', () => {
  it('tells the sheet the Account could not sign and resolves when the sheet closes, however it does', async () => {
    const fake = fakeWindow()
    const asked = openConfirmation(fake.window, 'a', SPEC)
    heldConfirmation(idOf(sheets()[0]))?.settle('confirm')
    await expect(asked.answer).resolves.toBe('confirm')
    let closed = false
    const waiting = asked.failed('No device is connected\nLow risk').then(() => { closed = true })
    expect(fake.sent).toEqual([{ type: 'phase', phase: 'failed', failure: 'No device is connected Low risk' }])
    await Promise.resolve()
    expect(closed).toBe(false)
    slots.end(sheets()[0] as never, 'request')
    await waiting
    expect(closed).toBe(true)
  })

  it('closes the sheet on finish, once, and does nothing after it', () => {
    const fake = fakeWindow()
    const asked = openConfirmation(fake.window, 'a', SPEC)
    asked.finish()
    asked.finish()
    expect(sheets()[0]?.cancelled).toBe(1)
    expect(covers()[0]?.cancelled).toBe(1)
  })

  it('askConfirmation closes the sheet as soon as it has the answer', async () => {
    const fake = fakeWindow()
    const result = askConfirmation(fake.window, 'a', SPEC)
    heldConfirmation(idOf(sheets()[0]))?.settle('confirm')
    await expect(result).resolves.toBe('confirm')
    expect(sheets()[0]?.done).toBe(true)
  })
})
