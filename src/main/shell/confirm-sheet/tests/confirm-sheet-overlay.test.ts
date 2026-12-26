import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOUBLE_PRESS_MS, GUARD_MS } from '../../question/question-spec.js'
import { MIN_SECOND_PRESS_MS } from '../confirm-gate.js'
import { cleanConfirmSpec } from '../confirm-spec.js'
import type { ConfirmSpec } from '../confirm-spec.js'
import { SPEC } from './confirm-support.js'

vi.mock('../../../overlays/tab-slots.js', () => ({ slotClosed: vi.fn() }))
const cover = { up: true }
vi.mock('../confirm-cover-overlay.js', () => ({ coverIsUp: () => cover.up, CONFIRM_COVER_OVERLAY: 'confirm-cover' }))

const { confirmSheetOverlay, createConfirmSheet, holdConfirmation, heldConfirmation, bodyKeyPressed, setConfirmationPhase, holdGuardClock, advanceGuardClock } = await import('../confirm-sheet-overlay.js')
const { slotClosed } = await import('../../../overlays/tab-slots.js')

const clock = { at: 100_000 }
const advance = (ms: number): void => { clock.at += ms }

function setup (spec = SPEC, held: { control?: undefined, toChrome?: boolean, onCancel?: () => void } = {}) {
  const base = new EventEmitter()
  const sent: unknown[] = []
  const overlaySent: unknown[] = []
  const closes: number[] = []
  const window = { window: base, overlays: { send: (_name: string, event: unknown) => { overlaySent.push(event) } } }
  const answers: string[] = []
  const toChrome: number[] = []
  const handler = createConfirmSheet(() => clock.at)({ window, services: {}, send: (event: unknown) => { sent.push(event) }, close: () => { closes.push(clock.at) }, returnFocusToChrome: () => { toChrome.push(clock.at) } } as never)
  const id = holdConfirmation(window as never, spec, (answer) => { answers.push(answer) }, held.control, { ...(held.toChrome === true ? { focusToChrome: true } : {}), ...(held.onCancel === undefined ? {} : { onCancel: held.onCancel }) })
  const view = handler.show?.({ id }) as { id: string, phase: string, doublePress: boolean } | undefined
  return { handler, id, view, sent, overlaySent, closes, answers, base, window, toChrome }
}

/** The sheet shown, drawn, and past its guard. */
function ready (spec = SPEC) {
  const made = setup(spec)
  made.handler.request({ type: 'drawn', id: made.id })
  advance(GUARD_MS)
  return made
}

beforeEach(() => { clock.at = 100_000; cover.up = true; vi.mocked(slotClosed).mockClear() })

describe('the sheet\'s overlay', () => {
  it('is a centred sheet that takes focus, hides on a tab switch, and may be 800 wide inside a margin and as tall as the sheet that carries a panel grows', () => {
    expect(confirmSheetOverlay).toMatchObject({ name: 'confirm-sheet', focus: 'take', question: true, placement: { kind: 'area', at: 'center', width: 800, margin: 24 }, height: { max: 820 } })
    expect(confirmSheetOverlay.closeOn).toEqual({ blur: false, tabSwitch: true, navigation: false, layout: false })
  })

  it('shows the view of the spec it holds under the id, and nothing for an id it does not hold or another window\'s', () => {
    const { view } = setup()
    expect(view).toMatchObject({ phase: 'ask', doublePress: true, riskWord: 'High risk' })
    const other = createConfirmSheet(() => clock.at)({ window: { window: new EventEmitter() }, services: {}, send: () => {}, close: () => {} } as never)
    expect(other.show?.({ id: setup().id })).toBeUndefined()
    expect(other.show?.({ id: 'nope' })).toBeUndefined()
    expect(other.show?.(null)).toBeUndefined()
  })
})

describe('the room the window leaves the sheet', () => {
  /** A sheet shown in a window `height` tall, 104 of it chrome. */
  function inWindow (height: number | undefined) {
    const base = Object.assign(new EventEmitter(), height === undefined ? {} : { getContentSize: () => [1200, height] })
    const sent: unknown[] = []
    const window = { window: base, chromeHeight: () => 104, overlays: { send: () => {} } }
    const handler = createConfirmSheet(() => clock.at)({ window, services: {}, send: (event: unknown) => { sent.push(event) }, close: () => {} } as never)
    const id = holdConfirmation(window as never, SPEC, () => {})
    const view = handler.show?.({ id }) as { room?: number } | undefined
    return { handler, id, view, sent, base }
  }

  it('is sent with the view: the area less the host\'s margin, at most 600', () => {
    expect(inWindow(900).view?.room).toBe(600)
    expect(inWindow(560).view?.room).toBe(440)
    expect(inWindow(400).view?.room).toBe(280)
  })

  it('is left out, and nothing throws, when the window has no size to read', () => {
    expect(inWindow(undefined).view).not.toHaveProperty('room')
    expect(inWindow(0).view).not.toHaveProperty('room')
  })

  it('is sent again when the window moves, so a window made shorter or taller bounds the sheet it shows', () => {
    const made = inWindow(900)
    let height = 560
    ;(made.base as unknown as { getContentSize: () => number[] }).getContentSize = () => [1200, height]
    made.handler.moved?.()
    height = 420
    made.handler.moved?.()
    expect(made.sent.filter((event) => (event as { type?: string }).type === 'room')).toEqual([{ type: 'room', id: made.id, room: 440 }, { type: 'room', id: made.id, room: 300 }])
  })
})

describe('where focus goes when the sheet closes', () => {
  it('goes to the window\'s chrome for the sheet of a tab held for a payment, so the page sees no focus come back after a route or a leg', () => {
    expect(setup(SPEC, { toChrome: true }).toChrome).toHaveLength(1)
  })

  it('goes back to the page for any other sheet', () => {
    expect(setup().toChrome).toEqual([])
  })
})

describe('Reject', () => {
  it('rejects after the guard and closes the sheet, once', () => {
    const { handler, id, answers, closes } = ready()
    handler.request({ type: 'press', id, button: 'reject' })
    expect(answers).toEqual(['reject'])
    expect(closes).toHaveLength(1)
  })

  it('tells the page its buttons are asleep again when a press inside the guard starts it over', () => {
    const { handler, id, sent, answers } = setup()
    handler.request({ type: 'drawn', id })
    handler.request({ type: 'press', id, button: 'confirm' })
    expect(sent).toContainEqual({ type: 'arm' })
    expect(answers).toEqual([])
  })

  it('ignores a press inside the guard', () => {
    const { handler, id, answers } = setup()
    handler.request({ type: 'drawn', id })
    handler.request({ type: 'press', id, button: 'reject' })
    expect(answers).toEqual([])
  })

  it('answers nothing before the wash behind the sheet is up', () => {
    const { handler, id, answers } = ready()
    cover.up = false
    handler.request({ type: 'press', id, button: 'reject' })
    handler.request({ type: 'press', id, button: 'confirm' })
    expect(answers).toEqual([])
  })
})

describe('the guard clock a test holds', () => {
  afterEach(() => { holdGuardClock(false); vi.useRealTimers() })

  /** A sheet on the default clock, shown at the system time `at` and drawn at once. */
  function drawnAt (at: number) {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at)
    const answers: string[] = []
    const sent: unknown[] = []
    const window = { window: new EventEmitter(), overlays: { send: () => {} } }
    const handler = createConfirmSheet()({ window, services: {}, send: (event: unknown) => { sent.push(event) }, close: () => {} } as never)
    const id = holdConfirmation(window as never, SPEC, (answer) => { answers.push(answer) })
    handler.show?.({ id })
    handler.request({ type: 'drawn', id })
    return { handler, id, answers, sent }
  }

  it('runs on the real clock: a press inside the guard answers nothing and one after it rejects', () => {
    const early = drawnAt(100_000)
    vi.setSystemTime(100_000 + GUARD_MS - 1)
    early.handler.request({ type: 'press', id: early.id, button: 'reject' })
    expect(early.answers).toEqual([])
    vi.setSystemTime(100_000 + GUARD_MS)
    early.handler.request({ type: 'press', id: early.id, button: 'reject' })
    expect(early.answers).toEqual(['reject'])
  })

  it('keeps a press inside the guard however late it comes, and the guard runs out only when the clock is moved on by it', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(100_000)
    holdGuardClock(true)
    const { handler, id, answers } = drawnAt(100_000)
    vi.setSystemTime(100_000 + 40 * GUARD_MS)
    handler.request({ type: 'press', id, button: 'reject' })
    expect(answers).toEqual([])
    advanceGuardClock(GUARD_MS - 1)
    handler.request({ type: 'press', id, button: 'reject' })
    expect(answers).toEqual([])
    advanceGuardClock(1)
    handler.request({ type: 'press', id, button: 'reject' })
    expect(answers).toEqual(['reject'])
  })

  it('puts the gap between two presses where it is moved to, and leaves a clock that runs alone', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(100_000)
    holdGuardClock(true)
    const held = drawnAt(100_000)
    advanceGuardClock(GUARD_MS)
    held.handler.request({ type: 'press', id: held.id, button: 'confirm' })
    expect(held.sent).toEqual([{ type: 'again', ms: DOUBLE_PRESS_MS }])
    vi.setSystemTime(100_000 + 40 * DOUBLE_PRESS_MS)
    advanceGuardClock(MIN_SECOND_PRESS_MS)
    held.handler.request({ type: 'press', id: held.id, button: 'confirm' })
    expect(held.answers).toEqual(['confirm'])

    holdGuardClock(false)
    advanceGuardClock(10 * GUARD_MS)
    const running = drawnAt(200_000)
    running.handler.request({ type: 'press', id: running.id, button: 'reject' })
    expect(running.answers).toEqual([])
  })

  it('says whether the clock was held before the call, and leaves a clock that is held where it stands when asked to hold it again', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(100_000)
    expect(holdGuardClock(true)).toBe(false)
    const { handler, id, answers } = drawnAt(100_000)
    advanceGuardClock(GUARD_MS - 1)
    vi.setSystemTime(100_000 + 40 * GUARD_MS)
    expect(holdGuardClock(true), 'a hold asked of a clock already held').toBe(true)
    handler.request({ type: 'press', id, button: 'reject' })
    expect(answers, 'the second hold did not start the clock again, so the guard has not run out').toEqual([])
    expect(holdGuardClock(false), 'a release says the clock was held').toBe(true)
    expect(holdGuardClock(false), 'a release of a clock that runs').toBe(false)
  })
})

describe('Confirm on a high-risk sheet', () => {
  it('needs two presses a gap apart, says so after the first, and keeps the sheet up with the Account\'s wait after the second', () => {
    const { handler, id, answers, sent, closes } = ready()
    handler.request({ type: 'press', id, button: 'confirm' })
    expect(answers).toEqual([])
    expect(sent).toContainEqual({ type: 'again', ms: DOUBLE_PRESS_MS })
    advance(MIN_SECOND_PRESS_MS)
    handler.request({ type: 'press', id, button: 'confirm' })
    expect(answers).toEqual(['confirm'])
    expect(closes).toEqual([])
    expect(heldConfirmation(id)?.phase).toBe('waiting')
  })

  it('is not signed by two clicks 60 ms apart, by a held Enter, or by a click followed by Enter inside the guard', () => {
    const { handler, id, answers } = ready()
    handler.request({ type: 'press', id, button: 'confirm' })
    advance(60)
    handler.request({ type: 'press', id, button: 'confirm' })
    advance(200)
    expect(handler.key?.({ key: 'Enter', isAutoRepeat: false })).toBe(false)
    handler.request({ type: 'press', id, button: 'confirm' })
    expect(handler.key?.({ key: 'Enter', isAutoRepeat: true })).toBe(true)
    advance(MIN_SECOND_PRESS_MS)
    handler.request({ type: 'press', id, button: 'confirm' })
    expect(answers).toEqual([])
  })

  it('takes no press once it has been answered', () => {
    const { handler, id, answers } = ready()
    handler.request({ type: 'press', id, button: 'confirm' })
    advance(MIN_SECOND_PRESS_MS)
    handler.request({ type: 'press', id, button: 'confirm' })
    advance(MIN_SECOND_PRESS_MS)
    handler.request({ type: 'press', id, button: 'reject' })
    handler.request({ type: 'press', id, button: 'confirm' })
    expect(answers).toEqual(['confirm'])
  })
})

describe('Confirm on a low-risk sheet', () => {
  const low = { ...SPEC, risk: 'low' as const }

  it('answers on one press after the guard, and not before', () => {
    const { handler, id, answers } = setup(low)
    handler.request({ type: 'drawn', id })
    handler.request({ type: 'press', id, button: 'confirm' })
    expect(answers).toEqual([])
    advance(GUARD_MS)
    handler.request({ type: 'press', id, button: 'confirm' })
    expect(answers).toEqual(['confirm'])
  })

  it('waits for a quiet keyboard after a key other than Enter or Space', () => {
    const { handler, id, answers } = ready(low)
    handler.key?.({ key: 'Tab', isAutoRepeat: false })
    handler.request({ type: 'press', id, button: 'confirm' })
    expect(answers).toEqual([])
    advance(GUARD_MS)
    handler.request({ type: 'press', id, button: 'confirm' })
    expect(answers).toEqual(['confirm'])
  })

  it('starts the guard over when the sheet moves, when the window gets focus or is restored, and when the body takes a key', () => {
    for (const rearm of [
      (made: ReturnType<typeof ready>) => { made.handler.moved?.() },
      (made: ReturnType<typeof ready>) => { made.base.emit('focus') },
      (made: ReturnType<typeof ready>) => { made.base.emit('restore') },
      (made: ReturnType<typeof ready>) => { bodyKeyPressed(made.window as never) }
    ]) {
      const made = ready(low)
      rearm(made)
      made.handler.request({ type: 'press', id: made.id, button: 'confirm' })
      expect(made.answers).toEqual([])
      expect(made.sent).toContainEqual({ type: 'arm' })
      advance(GUARD_MS)
      made.handler.request({ type: 'press', id: made.id, button: 'confirm' })
      expect(made.answers).toEqual(['confirm'])
    }
  })

  it('starts the guard over at every show, counting from the next drawing', () => {
    const made = ready(low)
    made.handler.closed?.('tab-switch')
    made.handler.show?.({ id: made.id })
    made.handler.request({ type: 'press', id: made.id, button: 'confirm' })
    expect(made.answers).toEqual([])
    made.handler.request({ type: 'drawn', id: made.id })
    advance(GUARD_MS)
    made.handler.request({ type: 'press', id: made.id, button: 'confirm' })
    expect(made.answers).toEqual(['confirm'])
  })
})

describe('what the page may send', () => {
  it('is refused when it names another id, an unknown button, or carries more than it should', () => {
    const { handler, id, answers } = ready()
    for (const command of [
      { type: 'press', id: 'other', button: 'reject' },
      { type: 'press', id, button: 'sign' },
      { type: 'press', id, button: 'reject', extra: 1 },
      { type: 'press', id },
      { type: 'close', id },
      { id, button: 'reject' },
      null,
      'reject'
    ]) handler.request(command)
    expect(answers).toEqual([])
  })
})

describe('after Confirm', () => {
  it('shows the failure and closes only on the Close of a sheet that says the Account could not sign', () => {
    const { handler, id, closes, overlaySent } = ready({ ...SPEC, risk: 'low' })
    handler.request({ type: 'press', id, button: 'confirm' })
    handler.request({ type: 'close', id })
    expect(closes).toEqual([])
    setConfirmationPhase(id, 'failed', 'No device')
    expect(overlaySent.at(-1)).toEqual({ type: 'phase', id, phase: 'failed', failure: 'No device' })
    handler.request({ type: 'close', id })
    expect(closes).toHaveLength(1)
  })

  it('tells the page the kind of a failure as a fixed word, draws it again with that kind, and a later phase carries none', () => {
    const made = ready({ ...SPEC, risk: 'low' })
    made.handler.request({ type: 'press', id: made.id, button: 'confirm' })
    setConfirmationPhase(made.id, 'failed', 'Nothing was sent.', undefined, 'browser')
    expect(made.overlaySent.at(-1)).toEqual({ type: 'phase', id: made.id, phase: 'failed', failure: 'Nothing was sent.', failureKind: 'browser' })
    made.handler.closed?.('tab-switch')
    expect(made.handler.show?.({ id: made.id })).toMatchObject({ phase: 'failed', failure: 'Nothing was sent.', failureKind: 'browser' })
    setConfirmationPhase(made.id, 'failed', 'No device')
    expect(made.handler.show?.({ id: made.id })).not.toHaveProperty('failureKind')
  })

  it('shows a sheet that was hidden and comes back in the phase it was left in', () => {
    const made = ready({ ...SPEC, risk: 'low' })
    made.handler.request({ type: 'press', id: made.id, button: 'confirm' })
    made.handler.closed?.('tab-switch')
    expect(made.handler.show?.({ id: made.id })).toMatchObject({ phase: 'waiting' })
  })
})

describe('Cancel while the Account works', () => {
  const low = { ...SPEC, risk: 'low' as const }
  /** A sheet that offers Cancel, confirmed, and past the guard of its waiting phase. */
  function waiting (onCancel: () => void) {
    const made = setup(low, { onCancel })
    made.handler.request({ type: 'drawn', id: made.id })
    advance(GUARD_MS)
    made.handler.request({ type: 'press', id: made.id, button: 'confirm' })
    return made
  }

  it('is offered to the page only while the sheet waits, and only for a sheet asked to offer it', () => {
    const asked = setup(low, { onCancel: () => {} })
    asked.handler.request({ type: 'drawn', id: asked.id })
    advance(GUARD_MS)
    expect(asked.view).not.toHaveProperty('cancellable')
    asked.handler.request({ type: 'press', id: asked.id, button: 'confirm' })
    expect(asked.overlaySent.at(-1)).toMatchObject({ type: 'phase', phase: 'waiting', cancellable: true })
    setConfirmationPhase(asked.id, 'failed', 'No device')
    expect(asked.overlaySent.at(-1)).not.toHaveProperty('cancellable')

    const plain = ready(low)
    plain.handler.request({ type: 'press', id: plain.id, button: 'confirm' })
    expect(plain.overlaySent.at(-1)).not.toHaveProperty('cancellable')
  })

  it('starts the guard over when the sheet begins to wait: a press that comes inside it cancels nothing', () => {
    const cancelled: number[] = []
    const made = waiting(() => { cancelled.push(clock.at) })
    expect(made.sent).toContainEqual({ type: 'arm' })
    made.handler.request({ type: 'cancel', id: made.id })
    expect(cancelled).toEqual([])
    expect(made.closes).toEqual([])
  })

  it('tells its caller and closes the sheet once the guard has run', () => {
    const cancelled: number[] = []
    const made = waiting(() => { cancelled.push(clock.at) })
    advance(GUARD_MS)
    made.handler.request({ type: 'cancel', id: made.id })
    expect(cancelled).toHaveLength(1)
    expect(made.closes).toHaveLength(1)
    expect(made.answers).toEqual(['confirm'])
  })

  it('is no button of the first phase, of a failed sheet, of another sheet or of a sheet whose caller was not asked to offer it', () => {
    const cancelled: string[] = []
    const asking = setup(low, { onCancel: () => { cancelled.push('asking') } })
    asking.handler.request({ type: 'drawn', id: asking.id })
    advance(GUARD_MS)
    asking.handler.request({ type: 'cancel', id: asking.id })

    const failed = waiting(() => { cancelled.push('failed') })
    advance(GUARD_MS)
    setConfirmationPhase(failed.id, 'failed', 'No device')
    failed.handler.request({ type: 'cancel', id: failed.id })

    const plain = ready(low)
    plain.handler.request({ type: 'press', id: plain.id, button: 'confirm' })
    advance(GUARD_MS)
    plain.handler.request({ type: 'cancel', id: plain.id })

    const named = waiting(() => { cancelled.push('named') })
    advance(GUARD_MS)
    named.handler.request({ type: 'cancel', id: 'another' })

    expect(cancelled).toEqual([])
    expect([asking, failed, plain, named].flatMap((each) => each.closes)).toEqual([])
  })

  it('reads only the command of the exact shape, and waits for the wash behind the sheet', () => {
    const cancelled: string[] = []
    const made = waiting(() => { cancelled.push('cancelled') })
    advance(GUARD_MS)
    made.handler.request({ type: 'cancel', id: made.id, extra: true })
    made.handler.request({ type: 'cancel' })
    made.handler.request({ type: 'cancel', id: 7 })
    cover.up = false
    made.handler.request({ type: 'cancel', id: made.id })
    expect(cancelled).toEqual([])
    cover.up = true
    made.handler.request({ type: 'cancel', id: made.id })
    expect(cancelled).toEqual(['cancelled'])
  })
})

describe('the line under a waiting sheet', () => {
  it('is drawn on a sheet that comes back, and is only sent while the sheet waits', () => {
    const made = ready({ ...SPEC, risk: 'low' })
    made.handler.request({ type: 'press', id: made.id, button: 'confirm' })
    expect(made.handler.show?.({ id: made.id })).not.toHaveProperty('note')
    setConfirmationPhase(made.id, 'waiting', undefined, 'Reading alice.eth again...')
    expect(made.overlaySent.at(-1)).toEqual({ type: 'phase', id: made.id, phase: 'waiting', failure: undefined, note: 'Reading alice.eth again...' })
    made.handler.closed?.('tab-switch')
    expect(made.handler.show?.({ id: made.id })).toMatchObject({ phase: 'waiting', note: 'Reading alice.eth again...' })
  })

  it('does not outlive the waiting: the failed phase of the same sheet carries none', () => {
    const made = ready({ ...SPEC, risk: 'low' })
    made.handler.request({ type: 'press', id: made.id, button: 'confirm' })
    setConfirmationPhase(made.id, 'waiting', undefined, 'Reading alice.eth again...')
    setConfirmationPhase(made.id, 'failed', 'No device')
    expect(made.handler.show?.({ id: made.id })).not.toHaveProperty('note')
  })
})

describe('closing and disposing', () => {
  it('tells the tab slots why it closed, and stops watching the window', () => {
    const { handler, window, base } = setup()
    handler.closed?.('escape')
    expect(slotClosed).toHaveBeenCalledWith(window, 'confirm-sheet', 'escape')
    expect(base.listenerCount('focus')).toBe(0)
  })

  it('cancels what it still holds for its window when the window goes', () => {
    const { handler, answers } = setup()
    handler.disposed?.()
    expect(answers).toEqual(['cancelled'])
  })
})

describe('a payment sheet: the rows are main\'s and a press names one', () => {
  const row = (id: string, broken?: string) => ({ id, number: 1, account: undefined, path: 'ETH -> USDC', to: '0x22..22', toFull: '0x22', score: 'L4', fee: 'fee none', time: 'about 1 min', broken, legs: [] })

  /** A control with two rows: r1 payable and selected, r2 dimmed until the rule is set aside. */
  function paying (facts?: ConfirmSpec['facts']) {
    const state = { selected: 'r1', waived: false, pays: [] as string[], moves: [] as string[] }
    const control = {
      frame: () => ({
        body: { kind: 'payment' as const, amount: '25.00 USD', rule: undefined, routes: [row('r1'), row('r2', state.waived ? undefined : 'breaks your rule: never custodial')], selected: state.selected, notice: undefined, canWaive: !state.waived, waived: state.waived, earlier: [] },
        confirmLabel: state.selected === 'r1' ? 'Pay with 1' : 'Pay with 2',
        risk: state.waived ? 'high' as const : 'medium' as const,
        operationScore: 'not rated' as const
      }),
      select: (route: string) => { if (route === state.selected || !['r1', 'r2'].includes(route) || (route === 'r2' && !state.waived)) return false; state.selected = route; state.moves.push(route); return true },
      waive: () => { if (state.waived) return false; state.waived = true; return true },
      payable: (route: string) => route === state.selected,
      pay: (route: string) => { state.pays.push(route) }
    }
    const base = new EventEmitter()
    const sent: unknown[] = []
    const closes: number[] = []
    const window = { window: base, overlays: { send: () => {} } }
    const answers: string[] = []
    const handler = createConfirmSheet(() => clock.at)({ window, services: {}, send: (event: unknown) => { sent.push(event) }, close: () => { closes.push(clock.at) } } as never)
    const id = holdConfirmation(window as never, { ...SPEC, ...(facts === undefined ? {} : { facts }), risk: 'medium', body: control.frame().body }, (answer) => { answers.push(answer) }, control)
    const view = handler.show?.({ id }) as { body: { selected: string }, confirmLabel: string, doublePress: boolean, facts: ConfirmSpec['facts'] }
    handler.request({ type: 'drawn', id })
    advance(GUARD_MS)
    return { handler, id, view, sent, answers, state, closes }
  }

  it('draws the rows from main\'s frame: the selection, the label and the risk are the control\'s, not the spec the sheet was asked with', () => {
    const { view } = paying()
    expect(view.body.selected).toBe('r1')
    expect(view.confirmLabel).toBe('Pay with 1')
    expect(view.doublePress).toBe(false)
  })

  it('keeps a row the browser marked as its own a shell row under a label of its own, the facts having been cleaned when the sheet was asked', () => {
    const asked = cleanConfirmSpec({ ...SPEC, facts: { headline: 'Send 1 ETH', rows: [{ label: 'Amount', value: '1 ETH' }, { label: 'Account', value: '0x2222222222222222222222222222222222222222', shell: true }, { label: 'Order', value: 'asked by the page' }], chips: [] } })
    const { view } = paying(asked.facts)
    expect(view.facts.rows).toEqual(asked.facts.rows)
    expect(view.facts.rows.filter((row) => row.payload !== true).map((row) => row.label)).toEqual(['Amount', 'Account'])
  })

  it('pays the row it names, after the guard, with one press for a payment whose rules are all kept', () => {
    const { handler, id, answers, state, sent } = paying()
    handler.request({ type: 'press', id, button: 'confirm', route: 'r1' })
    expect(state.pays).toEqual(['r1'])
    expect(answers).toEqual(['confirm'])
    expect(sent).not.toContainEqual({ type: 'again', ms: DOUBLE_PRESS_MS })
  })

  it('ignores a press that names a row main did not select, a dimmed row, or an id it never sent', () => {
    const { handler, id, answers, state } = paying()
    for (const route of ['r2', 'r99', '', 'dex-a', '__proto__']) handler.request({ type: 'press', id, button: 'confirm', route })
    expect(state.pays).toEqual([])
    expect(answers).toEqual([])
  })

  it('ignores a plain press of the accepting button on a payment sheet, which pays no row', () => {
    const { handler, id, answers } = paying()
    handler.request({ type: 'press', id, button: 'confirm' })
    expect(answers).toEqual([])
  })

  it('ignores a press that names a row on a sheet that is not a payment\'s', () => {
    const { handler, id, answers } = ready({ ...SPEC, risk: 'medium' })
    handler.request({ type: 'press', id, button: 'confirm', route: 'r1' })
    expect(answers).toEqual([])
  })

  it('draws the sheet again when another row is selected, and the guard starts over', () => {
    const { handler, id, answers, state, sent } = paying()
    handler.request({ type: 'select', id, route: 'r2' })
    expect(state.moves).toEqual([])
    handler.request({ type: 'waive', id })
    handler.request({ type: 'select', id, route: 'r2' })
    expect(state.moves).toEqual(['r2'])
    const views = sent.filter((event) => (event as { type?: string }).type === 'view') as Array<{ view: { confirmLabel: string, body: { selected: string }, doublePress: boolean } }>
    expect(views.at(-1)?.view).toMatchObject({ confirmLabel: 'Pay with 2', body: { selected: 'r2' }, doublePress: true })
    // The person pressed Pay on the row now drawn: the guard has not yet run, so the press does nothing.
    handler.request({ type: 'press', id, button: 'confirm', route: 'r2' })
    expect(answers).toEqual([])
    handler.request({ type: 'drawn', id })
    advance(GUARD_MS)
    handler.request({ type: 'press', id, button: 'confirm', route: 'r2' })
    expect(answers).toEqual([])
    advance(MIN_SECOND_PRESS_MS)
    handler.request({ type: 'press', id, button: 'confirm', route: 'r2' })
    expect(answers).toEqual(['confirm'])
    expect(state.pays).toEqual(['r2'])
  })

  it('makes a press that was on its way to the row before the selection moved wait out the guard again', () => {
    const { handler, id, answers, state } = paying()
    handler.request({ type: 'waive', id })
    handler.request({ type: 'press', id, button: 'confirm', route: 'r1' })
    expect(answers).toEqual([])
    expect(state.pays).toEqual([])
  })

  it('takes a select or a waive only from the sheet on screen, in its first phase, from a payment sheet', () => {
    const { handler, id, state } = paying()
    handler.request({ type: 'select', id: 'someone-else', route: 'r2' })
    handler.request({ type: 'waive', id: 'someone-else' })
    expect(state.waived).toBe(false)
    const other = ready()
    other.handler.request({ type: 'waive', id: other.id })
    other.handler.request({ type: 'select', id: other.id, route: 'r2' })
    expect(other.sent).toEqual([])
    handler.request({ type: 'press', id, button: 'confirm', route: 'r1' })
    handler.request({ type: 'waive', id })
    expect(state.waived).toBe(false)
  })

  it('reads only the commands of the exact shape', () => {
    const { handler, id, state } = paying()
    handler.request({ type: 'select', id, route: 'r2', extra: 1 })
    handler.request({ type: 'select', id, route: 5 })
    handler.request({ type: 'waive', id, route: 'r2' })
    handler.request({ type: 'press', id, button: 'confirm', route: 'r1', more: true })
    handler.request({ type: 'waive', id: 7 })
    expect(state.waived).toBe(false)
    expect(state.moves).toEqual([])
    expect(state.pays).toEqual([])
  })

  it('does not pay before the wash behind the sheet is up', () => {
    const { handler, id, state } = paying()
    cover.up = false
    handler.request({ type: 'press', id, button: 'confirm', route: 'r1' })
    expect(state.pays).toEqual([])
  })
})
