import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DOUBLE_PRESS_MS, GUARD_MS } from '../../question/question-spec.js'
import { MIN_SECOND_PRESS_MS } from '../confirm-gate.js'
import { SPEC } from './confirm-support.js'

vi.mock('../../../overlays/tab-slots.js', () => ({ slotClosed: vi.fn() }))
const cover = { up: true }
vi.mock('../confirm-cover-overlay.js', () => ({ coverIsUp: () => cover.up, CONFIRM_COVER_OVERLAY: 'confirm-cover' }))

const { confirmSheetOverlay, createConfirmSheet, holdConfirmation, heldConfirmation, bodyKeyPressed, setConfirmationPhase } = await import('../confirm-sheet-overlay.js')
const { slotClosed } = await import('../../../overlays/tab-slots.js')

const clock = { at: 100_000 }
const advance = (ms: number): void => { clock.at += ms }

function setup (spec = SPEC) {
  const base = new EventEmitter()
  const sent: unknown[] = []
  const overlaySent: unknown[] = []
  const closes: number[] = []
  const window = { window: base, overlays: { send: (_name: string, event: unknown) => { overlaySent.push(event) } } }
  const answers: string[] = []
  const handler = createConfirmSheet(() => clock.at)({ window, services: {}, send: (event: unknown) => { sent.push(event) }, close: () => { closes.push(clock.at) } } as never)
  const id = holdConfirmation(window as never, spec, (answer) => { answers.push(answer) })
  const view = handler.show?.({ id }) as { id: string, phase: string, doublePress: boolean } | undefined
  return { handler, id, view, sent, overlaySent, closes, answers, base, window }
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
  it('is a centred sheet that takes focus, hides on a tab switch, and may be 600 high and 800 wide inside a margin', () => {
    expect(confirmSheetOverlay).toMatchObject({ name: 'confirm-sheet', focus: 'take', placement: { kind: 'area', at: 'center', width: 800, margin: 24 }, height: { max: 600 } })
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

describe('Reject', () => {
  it('rejects after the guard and closes the sheet, once', () => {
    const { handler, id, answers, closes } = ready()
    handler.request({ type: 'press', id, button: 'reject' })
    expect(answers).toEqual(['reject'])
    expect(closes).toHaveLength(1)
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
    expect(overlaySent.at(-1)).toEqual({ type: 'phase', phase: 'failed', failure: 'No device' })
    handler.request({ type: 'close', id })
    expect(closes).toHaveLength(1)
  })

  it('shows a sheet that was hidden and comes back in the phase it was left in', () => {
    const made = ready({ ...SPEC, risk: 'low' })
    made.handler.request({ type: 'press', id: made.id, button: 'confirm' })
    made.handler.closed?.('tab-switch')
    expect(made.handler.show?.({ id: made.id })).toMatchObject({ phase: 'waiting' })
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
