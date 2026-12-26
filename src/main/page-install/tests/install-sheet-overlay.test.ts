import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OverlayWindow } from '../../overlays/overlay-types.js'
import type { ShellWindow } from '../../shell/window-registry.js'
import { askInstallSheet, createInstallSheet, installSheetOverlay } from '../install-sheet-overlay.js'
import type { SheetAnswer } from '../install-sheet-overlay.js'
import { DOUBLE_PRESS_MS } from '../../shell/question/question-spec.js'
import { ADD_GUARD_MS } from '../sheet-view.js'
import type { SheetView } from '../sheet-view.js'

const slot = vi.hoisted(() => ({ requestSlot: vi.fn(), slotClosed: vi.fn() }))
vi.mock('../../overlays/tab-slots.js', () => slot)
vi.mock('../../shell/actions/prompt-anchor.js', () => ({ crossingAnchor: vi.fn() }))

const VIEW: SheetView = {
  mode: 'add', title: 'Add "X" to Orivon?', name: 'X', picture: undefined, byline: 'store.example', verified: false, badge: undefined, packageLine: 'Package a.b.c · version 1 · 1 integration', change: undefined,
  heading: 'It can:', rows: [], nothingNew: false, note: undefined, losses: [], facts: [], askedBy: 'Asked by store.example', hashLine: 'The package matches the hash the page gave: sha256:aaaa', button: 'Add', risky: false, twice: undefined, guardMs: ADD_GUARD_MS
}
const RISKY: SheetView = { ...VIEW, risky: true, twice: 'Press Add twice: a high-risk row is on.' }

interface Rig {
  readonly handler: ReturnType<typeof createInstallSheet>
  readonly window: ShellWindow
  readonly close: ReturnType<typeof vi.fn>
  readonly send: ReturnType<typeof vi.fn>
  readonly clock: { now: number }
  readonly answers: SheetAnswer[]
  readonly slotClosed: (reason: string) => void
  readonly signal: AbortController
  readonly cancelled: ReturnType<typeof vi.fn>
}

/** The sheet as the shell holds it: asked for, queued in the slot, then shown by the overlay host with the payload the ask made. */
async function shown (view: SheetView = VIEW): Promise<Rig> {
  const window = {} as ShellWindow
  const close = vi.fn()
  const send = vi.fn()
  const clock = { now: 1000 }
  const answers: SheetAnswer[] = []
  const cancelled = vi.fn()
  const signal = new AbortController()
  let queued: { payload: unknown, closed: (reason: string) => void } | undefined
  slot.requestSlot.mockImplementationOnce((request: { payload: unknown, closed: (reason: string) => void }) => { queued = request; return { cancel: cancelled } })
  const asked = askInstallSheet(window, 'tab-1', view, signal.signal).then((answer) => { answers.push(answer) })
  void asked
  const handler = createInstallSheet({ window, close, send } as unknown as OverlayWindow, () => clock.now)
  if (queued === undefined) throw new Error('the sheet was not queued')
  expect(handler.show?.(queued.payload)).toEqual(view)
  return { handler, window, close, send, clock, answers, slotClosed: (reason) => { queued?.closed(reason) }, signal, cancelled }
}

const settled = async (): Promise<void> => { await Promise.resolve(); await Promise.resolve() }

const add = (handler: Rig['handler'], detail = 1): unknown => handler.request({ type: 'answer', answer: 'add', detail })

/** The pointer arrives on Add once the guard has run: the arrival that arms it. */
function arrived (handler: Rig['handler'], clock: Rig['clock']): void {
  clock.now += ADD_GUARD_MS
  handler.request({ type: 'enter' })
}

afterEach(() => { slot.requestSlot.mockReset(); slot.slotClosed.mockReset() })

describe('the install sheet', () => {
  it('is a sheet under the address bar that takes the keyboard and does not close on a click elsewhere', () => {
    expect(installSheetOverlay).toMatchObject({ name: 'install-sheet', placement: { kind: 'anchor' }, surface: 'panel', focus: 'take', question: true, layer: 'bar', keep: 'fresh', closeOn: { blur: false, tabSwitch: true, navigation: false, layout: false } })
  })

  it('is queued in the address slot of the tab that asked', async () => {
    await shown()
    expect(slot.requestSlot).toHaveBeenCalledWith(expect.objectContaining({ tabId: 'tab-1', slot: 'address', overlay: 'install-sheet' }))
  })

  it('shows nothing for a payload that is not a sheet main queued', async () => {
    const { handler } = await shown()
    for (const payload of [undefined, null, 'x', {}, { token: 'a' }, { token: 99999 }]) expect(handler.show?.(payload), JSON.stringify(payload)).toBeUndefined()
  })

  it('does not take Add before the page has drawn it, however long it waits', async () => {
    const { handler, clock, close, answers } = await shown()
    clock.now += 10_000
    handler.request({ type: 'enter' })
    expect(add(handler)).toBeUndefined()
    await settled()
    expect(answers).toEqual([])
    expect(close).not.toHaveBeenCalled()
  })

  it('takes Add only once it has been on screen for the guard and the pointer has arrived on it after that, and answers add', async () => {
    const { handler, clock, close, answers } = await shown()
    expect(handler.request({ type: 'drawn' })).toBe(true)
    clock.now += ADD_GUARD_MS - 1
    handler.request({ type: 'enter' })
    clock.now += 1
    add(handler)
    await settled()
    expect(answers).toEqual([])
    arrived(handler, clock)
    add(handler)
    await settled()
    expect(answers).toEqual(['add'])
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('counts the guard from the first draw: a second report of it does not move it', async () => {
    const { handler, clock, answers } = await shown()
    handler.request({ type: 'drawn' })
    clock.now += 400
    handler.request({ type: 'drawn' })
    clock.now += 100
    handler.request({ type: 'enter' })
    add(handler)
    await settled()
    expect(answers).toEqual(['add'])
  })

  it('waits for a quiet keyboard: a key typed in the sheet starts the wait over, and the arrival with it', async () => {
    const { handler, clock, answers } = await shown()
    handler.request({ type: 'drawn' })
    clock.now += 450
    expect(handler.key?.({ key: 'a', isAutoRepeat: false })).toBe(false)
    clock.now += 100
    handler.request({ type: 'enter' })
    add(handler)
    await settled()
    expect(answers).toEqual([])
    arrived(handler, clock)
    add(handler)
    await settled()
    expect(answers).toEqual(['add'])
  })

  it('does not take a held Enter as a press of Add', async () => {
    const { handler } = await shown()
    expect(handler.key?.({ key: 'Enter', isAutoRepeat: true })).toBe(true)
  })

  it('does not end the guard of a person who clicks as fast as they can: every press before Add is armed starts it over', async () => {
    const { handler, clock, answers, send } = await shown()
    // The pointer rests where Add will be drawn, and the clicks begin before the sheet is on screen.
    handler.request({ type: 'enter' })
    for (let i = 0; i < 40; i++) {
      clock.now += 100
      if (i === 5) handler.request({ type: 'drawn' })
      handler.request({ type: 'press', detail: 1 })
      add(handler)
    }
    clock.now += 100
    await settled()
    expect(answers).toEqual([])
    expect(send).toHaveBeenCalledWith({ type: 'arm' })
  })

  it('starts the guard over for a press during it, which the click that follows does not get past', async () => {
    const { handler, clock, answers, send } = await shown()
    handler.request({ type: 'drawn' })
    clock.now += 300
    handler.request({ type: 'press', detail: 1 })
    expect(send).toHaveBeenCalledWith({ type: 'arm' })
    clock.now += ADD_GUARD_MS - 1
    handler.request({ type: 'enter' })
    add(handler)
    await settled()
    expect(answers).toEqual([])
    arrived(handler, clock)
    add(handler)
    await settled()
    expect(answers).toEqual(['add'])
  })

  it('does not count the later presses of a double click as new ones, and answers none of them', async () => {
    const { handler, clock, answers, send } = await shown(RISKY)
    handler.request({ type: 'drawn' })
    arrived(handler, clock)
    send.mockClear()
    handler.request({ type: 'press', detail: 2 })
    add(handler, 2)
    add(handler, 3)
    await settled()
    expect(send).not.toHaveBeenCalled()
    expect(answers).toEqual([])
    // The first press of the pair is the one that counts, and the second must come later than the gap.
    add(handler, 1)
    expect(send).toHaveBeenCalledWith({ type: 'pressed', ms: DOUBLE_PRESS_MS })
  })

  it('does not take Add when the pointer rested on it through the guard, and says how to arm it', async () => {
    const { handler, clock, answers, send } = await shown()
    handler.request({ type: 'drawn' })
    clock.now += 100
    handler.request({ type: 'enter' })
    clock.now += ADD_GUARD_MS
    add(handler)
    await settled()
    expect(answers).toEqual([])
    expect(send).toHaveBeenCalledWith({ type: 'hint' })
    // Leaving and arriving again, once the guard has run, arms it.
    handler.request({ type: 'leave' })
    arrived(handler, clock)
    add(handler)
    await settled()
    expect(answers).toEqual(['add'])
  })

  it('takes the arrival back when the pointer leaves, and when a key is typed', async () => {
    const { handler, clock, answers } = await shown()
    handler.request({ type: 'drawn' })
    arrived(handler, clock)
    handler.request({ type: 'leave' })
    add(handler)
    await settled()
    expect(answers).toEqual([])
    clock.now += ADD_GUARD_MS
    handler.request({ type: 'enter' })
    handler.key?.({ key: 'Tab', isAutoRepeat: false })
    clock.now += ADD_GUARD_MS
    add(handler)
    await settled()
    expect(answers).toEqual([])
  })

  it('starts the guard over when the sheet moves under the pointer, and tells the page', async () => {
    const { handler, clock, answers, send } = await shown()
    handler.request({ type: 'drawn' })
    arrived(handler, clock)
    clock.now += 100
    handler.moved?.()
    expect(send).toHaveBeenCalledWith({ type: 'arm' })
    add(handler)
    await settled()
    expect(answers).toEqual([])
    arrived(handler, clock)
    add(handler)
    await settled()
    expect(answers).toEqual(['add'])
  })

  it('takes Cancel at once, and counts it as Cancel', async () => {
    const { handler, close, answers } = await shown()
    handler.request({ type: 'answer', answer: 'cancel' })
    await settled()
    expect(answers).toEqual(['cancel'])
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('wants a second press of Add when a row is High or Severe, and tells the page to say so', async () => {
    const { handler, clock, answers, close, send } = await shown(RISKY)
    handler.request({ type: 'drawn' })
    arrived(handler, clock)
    add(handler)
    expect(send).toHaveBeenCalledWith({ type: 'pressed', ms: DOUBLE_PRESS_MS })
    await settled()
    expect(answers).toEqual([])
    expect(close).not.toHaveBeenCalled()
    clock.now += ADD_GUARD_MS
    add(handler)
    await settled()
    expect(answers).toEqual(['add'])
  })

  it('takes a second press that comes too soon after the first, or too late, as another first press', async () => {
    const { handler, clock, answers } = await shown(RISKY)
    handler.request({ type: 'drawn' })
    arrived(handler, clock)
    add(handler)
    clock.now += ADD_GUARD_MS - 1
    add(handler)
    await settled()
    expect(answers).toEqual([])
    clock.now += DOUBLE_PRESS_MS + 1
    add(handler)
    await settled()
    expect(answers).toEqual([])
    clock.now += ADD_GUARD_MS
    add(handler)
    await settled()
    expect(answers).toEqual(['add'])
  })

  it('asks for the first of those presses again after the sheet moved', async () => {
    const { handler, clock, send } = await shown(RISKY)
    handler.request({ type: 'drawn' })
    arrived(handler, clock)
    add(handler)
    handler.moved?.()
    arrived(handler, clock)
    send.mockClear()
    add(handler)
    expect(send).toHaveBeenCalledWith({ type: 'pressed', ms: DOUBLE_PRESS_MS })
  })

  it('ignores anything the page sends that is not one of its commands, with nothing added', async () => {
    const { handler, clock, answers } = await shown()
    handler.request({ type: 'drawn' })
    arrived(handler, clock)
    clock.now += 5000
    for (const command of [undefined, null, 'add', 7, {}, { type: 'answer' }, { type: 'answer', answer: 'add' }, { type: 'answer', answer: 'dismiss' }, { type: 'answer', answer: 'add', detail: 1, extra: 1 }, { type: 'answer', answer: 'add', detail: -1 }, { type: 'answer', answer: 'add', detail: 1.5 }, { type: 'answer', answer: 'add', detail: '1' }, { type: 'answer', answer: 'add', detail: 101 }, { type: 'press' }, { type: 'press', detail: 1, extra: 1 }, { type: 'enter', extra: 1 }, { type: 'drawn', extra: 1 }, { type: 'open' }, { answer: 'add' }]) {
      expect(handler.request(command), JSON.stringify(command)).toBeUndefined()
    }
    await settled()
    expect(answers).toEqual([])
  })

  it('takes no command before it is shown', async () => {
    const { answers } = await shown()
    const idle = createInstallSheet({ window: {}, close: vi.fn(), send: vi.fn() } as unknown as OverlayWindow)
    expect(idle.request({ type: 'answer', answer: 'cancel' })).toBeUndefined()
    await settled()
    expect(answers).toEqual([])
  })
})

describe('how the sheet ends when the person did not press', () => {
  it('is a dismissal when the slot closes it for any reason of the person\'s, and the slot is told', async () => {
    const { handler, window, answers, slotClosed } = await shown()
    handler.closed?.('escape')
    expect(slot.slotClosed).toHaveBeenCalledWith(window, 'install-sheet', 'escape')
    slotClosed('escape')
    await settled()
    expect(answers).toEqual(['dismiss'])
  })

  it('is no answer of the person\'s when the tab, the window or a new document ended it', async () => {
    for (const reason of ['tab-closed', 'window-closed', 'queue-full', 'navigation']) {
      const { answers, slotClosed } = await shown()
      slotClosed(reason)
      await settled()
      expect(answers, reason).toEqual(['gone'])
    }
  })

  it('is taken out of the slot when the call that asked ends, and answers gone', async () => {
    const { answers, signal, cancelled } = await shown()
    signal.abort()
    await settled()
    expect(cancelled).toHaveBeenCalledTimes(1)
    expect(answers).toEqual(['gone'])
  })

  it('is answered gone, nothing queued, when the call had ended before the sheet was asked for', async () => {
    const stop = new AbortController()
    stop.abort()
    slot.requestSlot.mockImplementationOnce(() => ({ cancel: vi.fn() }))
    expect(await askInstallSheet({} as ShellWindow, 'tab-1', VIEW, stop.signal)).toBe('gone')
  })

  it('is answered gone when its window is disposed', async () => {
    const { handler, answers } = await shown()
    handler.disposed?.()
    await settled()
    expect(answers).toEqual(['gone'])
  })

  it('answers once: a press after the end changes nothing', async () => {
    const { handler, answers, slotClosed } = await shown()
    slotClosed('tab-closed')
    handler.request({ type: 'answer', answer: 'cancel' })
    await settled()
    expect(answers).toEqual(['gone'])
  })
})
