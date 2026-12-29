import { describe, expect, it, vi } from 'vitest'
import type { OverlayWindow } from '../../../overlays/overlay-types.js'
import type { ShellWindow } from '../../window-registry.js'
import { createQuestionPanel, heldQuestion, holdQuestion, questionOverlay, questionSheetOverlay, QUESTION_OVERLAY, QUESTION_SHEET_OVERLAY, releaseQuestion } from '../question-overlay.js'
import { DOUBLE_PRESS_MS, GUARD_MS, normaliseSpec, type QuestionResult, type QuestionSpec } from '../question-spec.js'

const SPEC: QuestionSpec = normaliseSpec({ kind: 'consent', message: 'Allow?', buttons: ['Allow', 'Cancel'], cancelId: 1, guarded: [0] })

function rig (spec: QuestionSpec = SPEC, shown?: () => void) {
  const clock = { now: 1000 }
  const window = {} as unknown as ShellWindow
  const close = vi.fn()
  const send = vi.fn()
  const handler = createQuestionPanel(QUESTION_OVERLAY, () => clock.now)({ window, close, send } as unknown as OverlayWindow)
  const results: QuestionResult[] = []
  const id = holdQuestion(window, spec, (result) => { results.push(result) }, shown)
  return { clock, window, close, send, handler, results, id }
}

/** The page reports that it has drawn what it was shown. */
const draw = (r: ReturnType<typeof rig>, id: string = r.id): unknown => r.handler.request({ type: 'drawn', id })

describe('the question overlays', () => {
  it('are bar panels that take focus, hide on a tab switch and never close on blur', () => {
    for (const def of [questionOverlay, questionSheetOverlay]) {
      expect(def).toMatchObject({ surface: 'panel', focus: 'take', layer: 'bar', keep: 'fresh' })
      expect(def.closeOn).toEqual({ blur: false, tabSwitch: true, navigation: false, layout: false })
    }
    expect(questionOverlay.name).toBe(QUESTION_OVERLAY)
    expect(questionSheetOverlay.name).toBe(QUESTION_SHEET_OVERLAY)
    expect(questionSheetOverlay.placement).toMatchObject({ kind: 'area', at: 'center' })
  })
})

describe('the question handler', () => {
  it('shows what main holds for the id, with random ids no one can guess', () => {
    const r = rig()
    expect(r.id).toMatch(/^[0-9a-f]{24}$/)
    expect(r.handler.show?.({ id: r.id })).toMatchObject({ id: r.id, message: 'Allow?', buttons: ['Allow', 'Cancel'], guarded: [0], guardMs: GUARD_MS })
    expect(r.handler.show?.({ id: 'made-up' })).toBeUndefined()
    expect(r.handler.show?.({})).toBeUndefined()
    expect(r.handler.show?.(null)).toBeUndefined()
  })

  it('does not show a question held for another window', () => {
    const r = rig()
    const other = createQuestionPanel(QUESTION_OVERLAY)({ window: {} as ShellWindow, close: vi.fn(), send: vi.fn() } as unknown as OverlayWindow)
    expect(other.show?.({ id: r.id })).toBeUndefined()
  })

  it('ignores a guarded button until the guard has passed, counted from the page drawing', () => {
    const r = rig()
    r.handler.show?.({ id: r.id })
    draw(r)
    r.clock.now += GUARD_MS - 1
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([])
    expect(r.close).not.toHaveBeenCalled()
    r.clock.now += GUARD_MS
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([{ clicked: true, response: 0, checkboxChecked: false }])
    expect(r.close).toHaveBeenCalledTimes(1)
  })

  it('starts the guard over on a press inside it, so a run of clicks never answers', () => {
    const r = rig()
    r.handler.show?.({ id: r.id })
    draw(r)
    for (let i = 0; i < 6; i++) {
      r.clock.now += GUARD_MS - 100
      r.handler.request({ id: r.id, button: 0 })
    }
    expect(r.results).toEqual([])
    expect(r.send).toHaveBeenCalledWith({ type: 'arm' })
  })

  describe('telling the holder the panel is up', () => {
    it('waits for the page to report the question drawn: the show alone puts nothing on screen', () => {
      const shown = vi.fn()
      const r = rig(SPEC, shown)
      r.handler.show?.({ id: r.id })
      expect(shown).not.toHaveBeenCalled()
      draw(r)
      expect(shown).toHaveBeenCalledTimes(1)
    })

    it('tells once per show, however often the page reports, and again after the next show', () => {
      const shown = vi.fn()
      const r = rig(SPEC, shown)
      r.handler.show?.({ id: r.id })
      draw(r); draw(r)
      expect(shown).toHaveBeenCalledTimes(1)
      r.handler.show?.({ id: r.id })
      expect(shown).toHaveBeenCalledTimes(1)
      draw(r)
      expect(shown).toHaveBeenCalledTimes(2)
    })

    it('never tells when the panel closes before the page reported, nor for a report that names another question', () => {
      const shown = vi.fn()
      const r = rig(SPEC, shown)
      r.handler.show?.({ id: r.id })
      draw(r, 'made-up')
      r.handler.closed?.('request')
      draw(r)
      expect(shown).not.toHaveBeenCalled()
    })

    it('tells for a question with nothing guarded as well, since the page reports every drawing', () => {
      const shown = vi.fn()
      const r = rig(normaliseSpec({ kind: 'notice', message: 'Done', buttons: ['OK'], cancelId: 0 }), shown)
      r.handler.show?.({ id: r.id })
      draw(r)
      expect(shown).toHaveBeenCalledTimes(1)
    })
  })

  describe('a question with a link', () => {
    const LINKED = normaliseSpec({ kind: 'consent', message: 'Allow?', buttons: ['Allow', 'Cancel'], cancelId: 1, guarded: [0], link: 'Open a preview' })
    const linkRig = () => {
      const linked = vi.fn()
      const clock = { now: 1000 }
      const window = {} as unknown as ShellWindow
      const close = vi.fn()
      const handler = createQuestionPanel(QUESTION_OVERLAY, () => clock.now)({ window, close, send: vi.fn() } as unknown as OverlayWindow)
      const results: QuestionResult[] = []
      const id = holdQuestion(window, LINKED, (result) => { results.push(result) }, undefined, linked)
      return { clock, handler, results, id, linked, close }
    }

    it('does what the asker said when the link is pressed, and leaves the question open', () => {
      const r = linkRig()
      r.handler.show?.({ id: r.id })
      r.handler.request({ type: 'drawn', id: r.id })
      r.clock.now += GUARD_MS
      expect(r.handler.request({ type: 'link', id: r.id })).toBe(true)
      expect(r.linked).toHaveBeenCalledTimes(1)
      expect(r.results).toEqual([])
      expect(r.close).not.toHaveBeenCalled()
    })

    it('ignores a press inside the guard, before the page drew, within the guard of a key, for another question, or with anything else in the report', () => {
      const r = linkRig()
      r.handler.show?.({ id: r.id })
      r.clock.now += GUARD_MS * 10
      expect(r.handler.request({ type: 'link', id: r.id })).toBeUndefined()
      r.handler.request({ type: 'drawn', id: r.id })
      r.clock.now += GUARD_MS - 1
      expect(r.handler.request({ type: 'link', id: r.id })).toBeUndefined()
      r.clock.now += 1
      r.handler.key?.({ key: 'Tab', isAutoRepeat: false })
      r.handler.key?.({ key: 'Tab', isAutoRepeat: false })
      expect(r.handler.request({ type: 'link', id: r.id })).toBeUndefined()
      r.clock.now += GUARD_MS
      expect(r.handler.request({ type: 'link', id: 'another' })).toBeUndefined()
      expect(r.handler.request({ type: 'link', id: r.id, extra: true })).toBeUndefined()
      expect(r.linked).not.toHaveBeenCalled()
    })

    it('starts the guard over on a press inside it, so a run of clicks never presses the link', () => {
      const r = linkRig()
      r.handler.show?.({ id: r.id })
      r.handler.request({ type: 'drawn', id: r.id })
      for (let i = 0; i < 6; i++) {
        r.clock.now += GUARD_MS - 100
        r.handler.request({ type: 'link', id: r.id })
      }
      expect(r.linked).not.toHaveBeenCalled()
      r.clock.now += GUARD_MS
      expect(r.handler.request({ type: 'link', id: r.id })).toBe(true)
    })

    it('has no link to press on a question that carries none', () => {
      const r = rig()
      r.handler.show?.({ id: r.id })
      draw(r)
      r.clock.now += GUARD_MS
      expect(r.handler.request({ type: 'link', id: r.id })).toBeUndefined()
      expect(r.results).toEqual([])
    })
  })

  it('ignores a guarded button until the page has drawn, however long since the show', () => {
    const r = rig()
    r.handler.show?.({ id: r.id })
    r.clock.now += GUARD_MS * 10
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([])
    draw(r)
    r.clock.now += GUARD_MS - 1
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([])
    r.clock.now += GUARD_MS
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([{ clicked: true, response: 0, checkboxChecked: false }])
  })

  it('refuses a guarded button within the guard of the last key, however long since the page drew', () => {
    const r = rig()
    r.handler.show?.({ id: r.id })
    draw(r)
    r.clock.now += GUARD_MS * 10
    r.handler.key?.({ key: 'Tab', isAutoRepeat: false })
    r.clock.now += 100
    r.handler.key?.({ key: 'Tab', isAutoRepeat: false })
    r.clock.now += 100
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([])
    r.clock.now += GUARD_MS
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([{ clicked: true, response: 0, checkboxChecked: false }])
  })

  describe('a question with switches', () => {
    const CHOICES = normaliseSpec({ kind: 'consent', message: 'Allow?', buttons: ['Grant all', 'Close'], cancelId: 1, guarded: [0, 1], choices: [{ id: 'fs', icon: 'fs', message: 'Store files' }, { id: 'id', icon: 'id', message: 'Know who you are' }] })
    const answered = (chosen: unknown): ReturnType<typeof rig> => {
      const r = rig(CHOICES)
      r.handler.show?.({ id: r.id })
      draw(r)
      r.clock.now += GUARD_MS
      r.handler.request({ id: r.id, button: 1, chosen })
      return r
    }

    it('answers with the switched-on ids it offered, in the order it offered them', () => {
      expect(answered(['id', 'fs']).results).toEqual([{ clicked: true, response: 1, checkboxChecked: false, chosen: ['fs', 'id'] }])
    })

    it('drops an id it never offered, and a repeated one', () => {
      expect(answered(['fs', 'fs', 'secrets', '__proto__']).results[0]?.chosen).toEqual(['fs'])
    })

    it('answers with none when the page names none, or does not say', () => {
      expect(answered([]).results[0]?.chosen).toEqual([])
      expect(answered(undefined).results[0]?.chosen).toEqual([])
    })

    it('refuses an answer whose list is not text, or longer than any question can have', () => {
      expect(answered([1]).results).toEqual([])
      expect(answered('fs').results).toEqual([])
      expect(answered(Array.from({ length: 200 }, () => 'fs')).results).toEqual([])
    })

    it('hands the switches back as each row\'s `on` when the same question is shown again, and starts a question over with its own', () => {
      const r = rig(CHOICES)
      const first = r.handler.show?.({ id: r.id }) as { choices: Array<{ id: string, on?: boolean }> }
      expect(first.choices.map((choice) => choice.on)).toEqual([undefined, undefined])
      draw(r)
      expect(r.handler.request({ type: 'switched', id: r.id, chosen: ['id'] })).toBe(true)
      const again = r.handler.show?.({ id: r.id }) as { choices: Array<{ id: string, on?: boolean }> }
      expect(again.choices.map((choice) => [choice.id, choice.on])).toEqual([['fs', false], ['id', true]])
      const other = rig(CHOICES)
      expect((other.handler.show?.({ id: other.id }) as { choices: Array<{ on?: boolean }> }).choices.map((choice) => choice.on)).toEqual([undefined, undefined])
    })

    it('keeps only offered ids in what the page reports, and refuses a report for another question or one with no switches', () => {
      const r = rig(CHOICES)
      r.handler.show?.({ id: r.id })
      r.handler.request({ type: 'switched', id: r.id, chosen: ['id', 'secrets', '__proto__'] })
      const view = r.handler.show?.({ id: r.id }) as { choices: Array<{ id: string, on?: boolean }> }
      expect(view.choices.map((choice) => [choice.id, choice.on])).toEqual([['fs', false], ['id', true]])
      expect(r.handler.request({ type: 'switched', id: 'made-up', chosen: [] })).toBeUndefined()
      expect(r.handler.request({ type: 'switched', id: r.id, chosen: [1] })).toBeUndefined()
      expect(r.handler.request({ type: 'switched', id: r.id, chosen: [], extra: 1 })).toBeUndefined()
      const plain = rig()
      plain.handler.show?.({ id: plain.id })
      expect(plain.handler.request({ type: 'switched', id: plain.id, chosen: ['fs'] })).toBeUndefined()
    })

    it('refuses a list for a question that offers no switches, and answers a way out without one', () => {
      const r = rig()
      r.handler.show?.({ id: r.id })
      draw(r)
      r.clock.now += GUARD_MS
      r.handler.request({ id: r.id, button: 0, chosen: ['fs'] })
      expect(r.results).toEqual([])
      r.handler.disposed?.()
      expect(r.results).toEqual([{ response: 1, checkboxChecked: false }])
    })
  })

  it('takes the letters typed into a question\'s own text box as its answer, so Enter right after them answers', () => {
    const r = rig(normaliseSpec({ kind: 'confirm', message: 'Your name?', buttons: ['OK', 'Cancel'], cancelId: 1, guarded: [0], input: { initial: '' } }))
    r.handler.show?.({ id: r.id })
    draw(r)
    r.clock.now += GUARD_MS
    for (const key of ['A', 'd', 'a']) {
      r.handler.key?.({ key, isAutoRepeat: false })
      r.clock.now += 50
    }
    r.handler.key?.({ key: 'Enter', isAutoRepeat: false })
    r.handler.request({ id: r.id, button: 0, text: 'Ada' })
    expect(r.results).toEqual([{ clicked: true, response: 0, checkboxChecked: false, text: 'Ada' }])
  })

  it('still waits after a Tab in a question with a text box', () => {
    const r = rig(normaliseSpec({ kind: 'confirm', message: 'Your name?', buttons: ['OK', 'Cancel'], cancelId: 1, guarded: [0], input: { initial: '' } }))
    r.handler.show?.({ id: r.id })
    draw(r)
    r.clock.now += GUARD_MS
    r.handler.key?.({ key: 'Tab', isAutoRepeat: false })
    r.handler.request({ id: r.id, button: 0, text: 'x' })
    expect(r.results).toEqual([])
  })

  it('lets one Enter on the focused button answer, once the keys before it have been quiet', () => {
    const r = rig()
    r.handler.show?.({ id: r.id })
    draw(r)
    r.clock.now += GUARD_MS
    r.handler.key?.({ key: 'Tab', isAutoRepeat: false })
    r.clock.now += GUARD_MS
    expect(r.handler.key?.({ key: 'Enter', isAutoRepeat: false })).toBe(false)
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([{ clicked: true, response: 0, checkboxChecked: false }])
  })

  it('never answers from a held Enter or Space: its repeats are swallowed and restart the guard', () => {
    const r = rig()
    r.handler.show?.({ id: r.id })
    draw(r)
    r.clock.now += GUARD_MS * 10
    expect(r.handler.key?.({ key: 'Enter', isAutoRepeat: true })).toBe(true)
    expect(r.handler.key?.({ key: ' ', isAutoRepeat: true })).toBe(true)
    r.clock.now += 100
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([])
  })

  it('takes a report of drawing only for the question on screen, once', () => {
    const r = rig()
    draw(r)
    r.clock.now += GUARD_MS
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([])
    r.handler.show?.({ id: r.id })
    draw(r, 'someone-else')
    r.handler.request({ type: 'drawn', id: r.id, extra: 1 })
    r.clock.now += GUARD_MS
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([])
    draw(r)
    r.clock.now += GUARD_MS - 1
    draw(r)
    r.clock.now += 1
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([{ clicked: true, response: 0, checkboxChecked: false }])
  })

  it('takes an unguarded button at once', () => {
    const r = rig()
    r.handler.show?.({ id: r.id })
    r.handler.request({ id: r.id, button: 1 })
    expect(r.results).toEqual([{ clicked: true, response: 1, checkboxChecked: false }])
  })

  it('starts the guard over on every show, so a tab switch back does not leave a ready button', () => {
    const r = rig()
    r.handler.show?.({ id: r.id })
    draw(r)
    r.clock.now += GUARD_MS * 4
    r.handler.show?.({ id: r.id })
    draw(r)
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([])
  })

  describe('the room the window leaves the card', () => {
    /** A handler whose window says how tall its view can be now. */
    function roomRig (room: { height: number }): ReturnType<typeof rig> {
      const r = rig()
      const window = r.window
      const send = r.send
      const handler = createQuestionPanel(QUESTION_OVERLAY, () => r.clock.now)({ window, close: r.close, send, room: () => room.height } as unknown as OverlayWindow)
      return { ...r, handler }
    }

    it('is in what the page is shown, so the card is bounded from its first drawing', () => {
      const r = roomRig({ height: 665 })
      expect(r.handler.show?.({ id: r.id })).toMatchObject({ id: r.id, room: 665 })
    })

    it('is left out when the window cannot say, and the page keeps the panel\'s largest height', () => {
      const r = rig()
      expect(r.handler.show?.({ id: r.id })).not.toHaveProperty('room')
    })

    it('is sent again to the page when the window moves it, whether or not the question has been drawn yet', () => {
      const room = { height: 665 }
      const r = roomRig(room)
      r.handler.show?.({ id: r.id })
      room.height = 480
      r.handler.moved?.()
      expect(r.send).toHaveBeenCalledWith({ type: 'room', room: 480 })
    })

    it('is told to no page while nothing is shown', () => {
      const r = roomRig({ height: 665 })
      r.handler.moved?.()
      expect(r.send).not.toHaveBeenCalled()
    })
  })

  it('starts the guard over when moved, and tells the page', () => {
    const r = rig()
    r.handler.show?.({ id: r.id })
    draw(r)
    r.clock.now += GUARD_MS
    r.handler.moved?.()
    expect(r.send).toHaveBeenCalledWith({ type: 'arm' })
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([])
  })

  it.each([
    ['no command', undefined], ['a string', 'go'], ['an extra key', { button: 1, extra: 1 }], ['a text on a question without a box', { button: 1, text: 'x' }],
    ['a tick on a question without a checkbox', { button: 1, checkbox: true }], ['a non-number button', { button: '1' }],
    ['a fractional button', { button: 0.5 }], ['a button out of range', { button: 2 }], ['a negative button', { button: -1 }],
    ['the wrong id', { id: 'nope', button: 1 }], ['no button', {}]
  ])('ignores %s', (_name, command) => {
    const r = rig()
    r.handler.show?.({ id: r.id })
    draw(r)
    r.clock.now += GUARD_MS
    const bound = typeof command === 'object' && !('id' in command) ? { id: r.id, ...command } : command
    r.handler.request(bound)
    expect(r.results).toEqual([])
    expect(r.close).not.toHaveBeenCalled()
  })

  it('answers only the question on screen, not another one held for the window', () => {
    const r = rig()
    const second: QuestionResult[] = []
    const otherId = holdQuestion(r.window, SPEC, (result) => { second.push(result) })
    r.handler.show?.({ id: r.id })
    draw(r)
    r.clock.now += GUARD_MS
    r.handler.request({ id: otherId, button: 1 })
    expect(second).toEqual([])
    releaseQuestion(otherId)
  })

  it('returns the text and the tick only when the spec asked for them', () => {
    const spec = normaliseSpec({ kind: 'page-prompt', message: 'Name?', buttons: ['OK', 'Cancel'], cancelId: 1, input: { initial: 'x' }, checkboxLabel: 'Stop asking' })
    const r = rig(spec)
    r.handler.show?.({ id: r.id })
    r.handler.request({ id: r.id, button: 0, text: 'ada', checkbox: true })
    expect(r.results).toEqual([{ clicked: true, response: 0, checkboxChecked: true, text: 'ada' }])
  })

  it('refuses a text longer than a box can hold', () => {
    const spec = normaliseSpec({ kind: 'page-prompt', message: 'Name?', buttons: ['OK'], cancelId: 0, input: { initial: '' } })
    const r = rig(spec)
    r.handler.show?.({ id: r.id })
    r.handler.request({ id: r.id, button: 0, text: 'x'.repeat(100_001) })
    expect(r.results).toEqual([])
  })

  it('takes an answer of some thousands of characters, and keeps a long default whole', () => {
    const long = 'y'.repeat(5000)
    const spec = normaliseSpec({ kind: 'page-prompt', message: 'Paste it', buttons: ['OK'], cancelId: 0, input: { initial: long } })
    expect(spec.input?.initial).toBe(long)
    const r = rig(spec)
    r.handler.show?.({ id: r.id })
    draw(r)
    r.clock.now += GUARD_MS
    r.handler.request({ id: r.id, button: 0, text: 'x'.repeat(5000) })
    expect(r.results).toEqual([{ clicked: true, response: 0, checkboxChecked: false, text: 'x'.repeat(5000) }])
  })

  it('settles every question held for its window as a cancel when the window goes', () => {
    const r = rig()
    r.handler.disposed?.()
    expect(r.results).toEqual([{ response: 1, checkboxChecked: false }])
  })

  it('forgets a released question', () => {
    const r = rig()
    releaseQuestion(r.id)
    expect(heldQuestion(r.id)).toBeUndefined()
    expect(r.handler.show?.({ id: r.id })).toBeUndefined()
  })
})

describe('a question whose button needs two presses', () => {
  const DOUBLE: QuestionSpec = normaliseSpec({ kind: 'consent', message: 'Allow?', buttons: ['Allow', 'Cancel'], cancelId: 1, doublePress: [0], warning: true })

  /** Drawn, the guard passed and the pointer arrived on the button. */
  function ready (button = 0) {
    const r = rig(DOUBLE)
    r.handler.show?.({ id: r.id })
    draw(r)
    r.clock.now += GUARD_MS
    r.handler.request({ type: 'enter', id: r.id, button })
    return r
  }

  it('takes a double-press button as a guarded one, so it waits for the guard too', () => {
    expect(DOUBLE.guarded).toEqual([0])
    expect(DOUBLE_PRESS_MS).toBe(1500)
  })

  it('answers on the second press within the window, and not on the first', () => {
    const r = ready()
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([])
    expect(r.send).toHaveBeenCalledWith({ type: 'pressed', button: 0, ms: DOUBLE_PRESS_MS })
    r.clock.now += 200
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([{ clicked: true, response: 0, checkboxChecked: false }])
    expect(r.close).toHaveBeenCalledOnce()
  })

  it('keeps the first press when the pointer reports arriving at the button again', () => {
    const r = ready()
    r.handler.request({ id: r.id, button: 0 })
    r.handler.request({ type: 'enter', id: r.id, button: 0 })
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([{ clicked: true, response: 0, checkboxChecked: false }])
  })

  it('takes a second press after the window as a first one again', () => {
    const r = ready()
    r.handler.request({ id: r.id, button: 0 })
    r.clock.now += DOUBLE_PRESS_MS + 1
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([])
    r.clock.now += 100
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toHaveLength(1)
  })

  it('ignores a press when the pointer never arrived on the button after the guard', () => {
    const r = rig(DOUBLE)
    r.handler.show?.({ id: r.id })
    draw(r)
    r.clock.now += GUARD_MS * 4
    r.handler.request({ id: r.id, button: 0 })
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([])
  })

  it('tells the page to move onto the button when it is pressed before it was armed', () => {
    const r = rig(DOUBLE)
    r.handler.show?.({ id: r.id })
    draw(r)
    r.clock.now += GUARD_MS * 4
    r.handler.request({ id: r.id, button: 0 })
    expect(r.send).toHaveBeenCalledWith({ type: 'hint', button: 0 })
    expect(r.send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'pressed' }))
  })

  it('ignores an arrival inside the guard, and an arrival at another button', () => {
    const early = rig(DOUBLE)
    early.handler.show?.({ id: early.id })
    draw(early)
    early.clock.now += GUARD_MS - 1
    early.handler.request({ type: 'enter', id: early.id, button: 0 })
    early.clock.now += GUARD_MS
    early.handler.request({ id: early.id, button: 0 })
    early.handler.request({ id: early.id, button: 0 })
    expect(early.results).toEqual([])

    const wrong = ready(1)
    wrong.handler.request({ id: wrong.id, button: 0 })
    wrong.handler.request({ id: wrong.id, button: 0 })
    expect(wrong.results).toEqual([])
  })

  it('disarms when the pointer leaves the button, and forgets the first press', () => {
    const r = ready()
    r.handler.request({ id: r.id, button: 0 })
    r.handler.request({ type: 'leave', id: r.id, button: 0 })
    r.handler.request({ id: r.id, button: 0 })
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([])
  })

  it('disarms on another key, but not on the Enter or Space that presses the button', () => {
    const r = ready()
    r.handler.request({ id: r.id, button: 0 })
    r.handler.key?.({ key: 'a', isAutoRepeat: false })
    r.clock.now += GUARD_MS
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([])

    const again = ready()
    again.handler.request({ id: again.id, button: 0 })
    again.handler.key?.({ key: 'Enter', isAutoRepeat: false })
    again.clock.now += 10
    again.handler.request({ id: again.id, button: 0 })
    expect(again.results).toHaveLength(1)
  })

  it('disarms when the panel moves under the pointer and starts the guard over', () => {
    const r = ready()
    r.handler.moved?.()
    r.clock.now += GUARD_MS
    r.handler.request({ id: r.id, button: 0 })
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([])
  })

  it('does not let a double press carry over to the next show', () => {
    const r = ready()
    r.handler.request({ id: r.id, button: 0 })
    r.handler.show?.({ id: r.id })
    draw(r)
    r.clock.now += GUARD_MS
    r.handler.request({ id: r.id, button: 0 })
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([])
  })

  it('answers a single press on a button that is not a double-press one', () => {
    const r = ready()
    r.handler.request({ id: r.id, button: 1 })
    expect(r.results).toEqual([{ clicked: true, response: 1, checkboxChecked: false }])
  })

  it('takes an arrival report only as { type, id, button } for the question on screen', () => {
    const r = ready()
    r.handler.request({ type: 'enter', id: r.id, button: 0, extra: 1 })
    r.handler.request({ type: 'leave', id: r.id, button: 0 })
    r.handler.request({ type: 'enter', id: 'other', button: 0 })
    r.handler.request({ id: r.id, button: 0 })
    r.handler.request({ id: r.id, button: 0 })
    expect(r.results).toEqual([])
  })
})
