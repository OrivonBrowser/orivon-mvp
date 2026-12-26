import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SlotAsk } from '../../../overlays/tab-slots.js'
import { FakeContents, SPEC, fakeSlots, fakeWindow } from './confirm-support.js'

const slots = fakeSlots()
vi.mock('../../../overlays/tab-slots.js', () => ({ requestSlot: (ask: SlotAsk) => slots.request(ask), slotClosed: vi.fn() }))

const { askConfirmation, holdTabForPayment, moveTabHold, openConfirmation } = await import('../ask-confirmation.js')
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

describe('openConfirmation: what interrupts the wait after Confirm', () => {
  const confirmed = (fake: ReturnType<typeof fakeWindow>, options: { cancellable?: true } = { cancellable: true }) => {
    const asked = openConfirmation(fake.window, 'a', SPEC, options)
    heldConfirmation(idOf(sheets().at(-1)))?.settle('confirm')
    return asked
  }
  const settled = async (promise: Promise<unknown> | undefined): Promise<unknown> => await Promise.race([promise, new Promise((resolve) => { setTimeout(() => { resolve('still waiting') }, 20) })])

  it('is the person\'s Cancel on the waiting sheet, which the sheet asked to offer it tells the caller', async () => {
    const fake = fakeWindow()
    const asked = confirmed(fake)
    await expect(asked.answer).resolves.toBe('confirm')
    expect(await settled(asked.interrupted)).toBe('still waiting')

    heldConfirmation(idOf(sheets()[0]))?.onCancel?.()
    slots.end(sheets()[0] as never, 'request')

    expect(await asked.interrupted).toBe('cancel')
  })

  it('is the sheet ending with nobody to read the answer: the tab closing, the page navigating away or the window going', async () => {
    for (const reason of ['tab-closed', 'window-closed'] as const) {
      const fake = fakeWindow()
      const asked = confirmed(fake)
      slots.end(sheets().at(-1) as never, reason)
      expect(await asked.interrupted).toBe('gone')
    }
    const fake = fakeWindow()
    const asked = confirmed(fake)
    navigate(fake.contents.get('a') as FakeContents)
    expect(await asked.interrupted).toBe('gone')
  })

  it('is no interruption when the caller finishes the sheet or tells a failure itself', async () => {
    const fake = fakeWindow()
    const finished = confirmed(fake)
    finished.finish()
    expect(await settled(finished.interrupted)).toBe('still waiting')

    const failing = confirmed(fake)
    const told = failing.failed('The account could not sign')
    slots.end(sheets().at(-1) as never, 'request')
    await told
    expect(await settled(failing.interrupted)).toBe('still waiting')
  })

  it('is left out of a sheet that was not asked to offer Cancel, which has no button for it', async () => {
    const fake = fakeWindow()
    const asked = confirmed(fake, {})
    expect(asked.interrupted).toBeUndefined()
    expect(heldConfirmation(idOf(sheets()[0]))?.onCancel).toBeUndefined()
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
    expect(fake.sent).toEqual([{ type: 'phase', id: expect.any(String), phase: 'failed', failure: 'No device is connected Low risk' }])
    await Promise.resolve()
    expect(closed).toBe(false)
    slots.end(sheets()[0] as never, 'request')
    await waiting
    expect(closed).toBe(true)
  })

  it('tells the sheet a failure is the browser\'s own refusal, as a fixed word, and an Account\'s failure with none', async () => {
    const fake = fakeWindow()
    const asked = openConfirmation(fake.window, 'a', SPEC)
    heldConfirmation(idOf(sheets()[0]))?.settle('confirm')
    await expect(asked.answer).resolves.toBe('confirm')
    void asked.failed('Nothing was sent.', 'browser')
    expect(fake.sent).toEqual([{ type: 'phase', id: expect.any(String), phase: 'failed', failure: 'Nothing was sent.', failureKind: 'browser' }])
    void asked.failed('No device')
    expect(fake.sent.at(-1)).toMatchObject({ phase: 'failed', failure: 'No device', failureKind: undefined })
    slots.end(sheets()[0] as never, 'request')
  })

  it('puts a line under the waiting sheet, cleaned as a failure is, and says nothing once the sheet has ended', async () => {
    const fake = fakeWindow()
    const asked = openConfirmation(fake.window, 'a', SPEC)
    heldConfirmation(idOf(sheets()[0]))?.settle('confirm')
    await expect(asked.answer).resolves.toBe('confirm')
    asked.note?.('Reading alice.eth\nagain...')
    expect(fake.sent).toEqual([{ type: 'phase', id: expect.any(String), phase: 'waiting', note: 'Reading alice.eth again...' }])
    asked.finish()
    asked.note?.('too late')
    expect(fake.sent).toHaveLength(1)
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

describe('holdTabForPayment: a tab kept for one payment', () => {
  const stepWords = (): string | undefined => 'Step 1 of 2: sign the swap'

  it('holds back a request queued mid-route until the route ends, and asks it then, in the order it came, under one wash', async () => {
    const fake = fakeWindow()
    const hold = holdTabForPayment(fake.window, 'a', { stepWords })
    const first = openConfirmation(fake.window, 'a', SPEC)
    const second = openConfirmation(fake.window, 'a', SPEC)
    expect(sheets()).toHaveLength(0)
    expect(covers()).toHaveLength(0)
    hold?.release()
    expect(sheets()).toHaveLength(2)
    expect(covers()).toHaveLength(1)
    heldConfirmation(idOf(sheets()[0]))?.settle('reject')
    heldConfirmation(idOf(sheets()[1]))?.settle('reject')
    await expect(first.answer).resolves.toBe('reject')
    await expect(second.answer).resolves.toBe('reject')
  })

  it('lets the payment\'s own sheets through while it holds, and says which step each is', () => {
    const fake = fakeWindow()
    holdTabForPayment(fake.window, 'a', { stepWords })
    void openConfirmation(fake.window, 'a', SPEC, { ofPayment: true })
    expect(sheets()).toHaveLength(1)
    const spec = heldConfirmation(idOf(sheets()[0]))?.spec
    expect(spec?.step).toBe('Step 1 of 2: sign the swap')
  })

  it('marks the payment\'s own sheets, and only those, to give focus to the chrome when they close, so the page sees no focus come back between its legs', async () => {
    const fake = fakeWindow()
    const hold = holdTabForPayment(fake.window, 'a', { stepWords })
    void openConfirmation(fake.window, 'a', SPEC, { ofPayment: true })
    void openConfirmation(fake.window, 'a', SPEC, { payment: { frame: () => ({}), select: () => false, waive: () => false, payable: () => false, pay: () => {} } as never })
    hold?.release()
    void openConfirmation(fake.window, 'a', SPEC)
    expect(sheets().map((recorded) => heldConfirmation(idOf(recorded))?.focusToChrome === true)).toEqual([true, true, false])
  })

  it('does not mark a payment\'s sheet when its tab is not held', () => {
    const fake = fakeWindow()
    void openConfirmation(fake.window, 'a', SPEC, { ofPayment: true })
    expect(heldConfirmation(idOf(sheets()[0]))?.focusToChrome).not.toBe(true)
  })

  it('puts no step on a request that is not the payment\'s, and none from a payment with one signature', async () => {
    const fake = fakeWindow()
    const hold = holdTabForPayment(fake.window, 'a', { stepWords: () => undefined })
    void openConfirmation(fake.window, 'a', SPEC, { ofPayment: true })
    expect(heldConfirmation(idOf(sheets()[0]))?.spec.step).toBeUndefined()
    hold?.release()
    const other = holdTabForPayment(fake.window, 'a', { stepWords })
    void openConfirmation(fake.window, 'a', SPEC)
    other?.release()
    expect(heldConfirmation(idOf(sheets().at(-1)))?.spec.step).toBeUndefined()
  })

  it('does not put a payment\'s step on a request a page made, however the page words it', () => {
    const fake = fakeWindow()
    const hold = holdTabForPayment(fake.window, 'a', { stepWords })
    void openConfirmation(fake.window, 'a', { ...SPEC, step: 'Step 1 of 2: sign the swap' })
    hold?.release()
    expect(heldConfirmation(idOf(sheets()[0]))?.spec.step).toBe('Step 1 of 2: sign the swap')
  })

  it('keeps the hold when the tab navigates to another document, and cancels the sheets held back, which the old page asked and the new one never is asked for', async () => {
    const fake = fakeWindow()
    const hold = holdTabForPayment(fake.window, 'a', { stepWords })
    const held = openConfirmation(fake.window, 'a', SPEC)
    expect(sheets()).toHaveLength(0)
    navigate(fake.contents.get('a') as FakeContents)
    await expect(held.answer).resolves.toBe('cancelled')
    expect(sheets()).toHaveLength(0)
    expect(hold?.navigated()).toBe(true)
  })

  it('holds back what the page asks after it navigated, until the payment lets the tab go, so a page cannot end the hold by starting a navigation', async () => {
    const fake = fakeWindow()
    const hold = holdTabForPayment(fake.window, 'a', { stepWords })
    navigate(fake.contents.get('a') as FakeContents)
    const later = openConfirmation(fake.window, 'a', SPEC)
    expect(sheets()).toHaveLength(0)
    expect(covers()).toHaveLength(0)
    void openConfirmation(fake.window, 'a', SPEC, { ofPayment: true })
    expect(sheets()).toHaveLength(1)
    expect(heldConfirmation(idOf(sheets()[0]))?.spec.step).toBe('Step 1 of 2: sign the swap')
    hold?.release()
    expect(sheets()).toHaveLength(2)
    heldConfirmation(idOf(sheets()[1]))?.settle('reject')
    await expect(later.answer).resolves.toBe('reject')
    expect(holdTabForPayment(fake.window, 'a', { stepWords })).toBeDefined()
  })

  it('follows the tab when its view is replaced, as a move to another session does: the page\'s next request is held back and the payment\'s own is let through', async () => {
    const fake = fakeWindow()
    const hold = holdTabForPayment(fake.window, 'a', { stepWords })
    const before = openConfirmation(fake.window, 'a', SPEC)
    const old = fake.contents.get('a') as FakeContents
    const next = new FakeContents()
    fake.contents.set('a', next)
    moveTabHold(old as never, next as never)
    old.emit('destroyed')
    await expect(before.answer).resolves.toBe('cancelled')
    expect(hold?.navigated()).toBe(true)
    void openConfirmation(fake.window, 'a', SPEC)
    expect(sheets()).toHaveLength(0)
    void openConfirmation(fake.window, 'a', SPEC, { ofPayment: true })
    expect(heldConfirmation(idOf(sheets()[0]))?.spec.step).toBe('Step 1 of 2: sign the swap')
    hold?.release()
    expect(sheets()).toHaveLength(2)
  })

  it('is the tab\'s contents that are held, so a tab moved to another window stays held', () => {
    const first = fakeWindow()
    const second = fakeWindow()
    second.contents.set('a', first.contents.get('a') as FakeContents)
    holdTabForPayment(first.window, 'a', { stepWords })
    void openConfirmation(second.window, 'a', SPEC)
    expect(sheets()).toHaveLength(0)
    expect(holdTabForPayment(second.window, 'a', { stepWords })).toBeUndefined()
  })

  it('says it was navigated only for a main-frame navigation to another document', () => {
    const fake = fakeWindow()
    const hold = holdTabForPayment(fake.window, 'a', { stepWords })
    expect(hold?.navigated()).toBe(false)
    navigate(fake.contents.get('a') as FakeContents, { isMainFrame: true, isSameDocument: true })
    navigate(fake.contents.get('a') as FakeContents, { isMainFrame: false, isSameDocument: false })
    expect(hold?.navigated()).toBe(false)
    navigate(fake.contents.get('a') as FakeContents)
    expect(hold?.navigated()).toBe(true)
  })

  it('cancels the sheets held back when the tab\'s contents are destroyed', async () => {
    const fake = fakeWindow()
    holdTabForPayment(fake.window, 'a', { stepWords })
    const held = openConfirmation(fake.window, 'a', SPEC)
    ;(fake.contents.get('a') as FakeContents).emit('destroyed')
    await expect(held.answer).resolves.toBe('cancelled')
    expect(sheets()).toHaveLength(0)
  })

  it('keeps a hold through a navigation inside the document', () => {
    const fake = fakeWindow()
    holdTabForPayment(fake.window, 'a', { stepWords })
    void openConfirmation(fake.window, 'a', SPEC)
    navigate(fake.contents.get('a') as FakeContents, { isMainFrame: true, isSameDocument: true })
    expect(sheets()).toHaveLength(0)
  })

  it('is taken once for a tab, and not for a tab that is gone', () => {
    const fake = fakeWindow()
    const first = holdTabForPayment(fake.window, 'a', { stepWords })
    expect(first).toBeDefined()
    expect(holdTabForPayment(fake.window, 'a', { stepWords })).toBeUndefined()
    expect(holdTabForPayment(fake.window, 'missing', { stepWords })).toBeUndefined()
    first?.release()
    expect(holdTabForPayment(fake.window, 'a', { stepWords })).toBeDefined()
  })

  it('holds a tab and not the other tabs of the window', () => {
    const fake = fakeWindow(['a', 'b'])
    holdTabForPayment(fake.window, 'a', { stepWords })
    void openConfirmation(fake.window, 'b', SPEC)
    expect(sheets().map((recorded) => recorded.ask.tabId)).toEqual(['b'])
  })

  it('drops a request the hold had kept when its caller gives up first, and asks nothing for it', async () => {
    const fake = fakeWindow()
    const hold = holdTabForPayment(fake.window, 'a', { stepWords })
    const controller = new AbortController()
    const waiting = openConfirmation(fake.window, 'a', SPEC, { signal: controller.signal })
    controller.abort()
    await expect(waiting.answer).resolves.toBe('cancelled')
    hold?.release()
    expect(sheets()).toHaveLength(0)
  })

  it('keeps no more requests back than the tab\'s queue holds, and cancels the rest', async () => {
    const fake = fakeWindow()
    holdTabForPayment(fake.window, 'a', { stepWords })
    const kept = [0, 1, 2].map(() => openConfirmation(fake.window, 'a', SPEC))
    const over = openConfirmation(fake.window, 'a', SPEC)
    await expect(over.answer).resolves.toBe('cancelled')
    expect(kept).toHaveLength(3)
    expect(sheets()).toHaveLength(0)
  })
})
