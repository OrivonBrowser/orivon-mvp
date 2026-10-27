import { describe, expect, it, vi } from 'vitest'
import type { OverlayWindow } from '../../../overlays/overlay-types.js'
import type { ShellWindow } from '../../window-registry.js'
import { createQuestionPanel, holdQuestion, QUESTION_OVERLAY } from '../question-overlay.js'
import { DOUBLE_PRESS_MS, GUARD_MS, normaliseSpec, type QuestionResult, type QuestionSpec } from '../question-spec.js'

function rig (spec: QuestionSpec) {
  const clock = { now: 1000 }
  const window = {} as unknown as ShellWindow
  const close = vi.fn()
  const send = vi.fn()
  const handler = createQuestionPanel(QUESTION_OVERLAY, () => clock.now)({ window, close, send } as unknown as OverlayWindow)
  const results: QuestionResult[] = []
  const id = holdQuestion(window, spec, (result) => { results.push(result) })
  return { clock, send, handler, results, id }
}
type Rig = ReturnType<typeof rig>

/** Shown, drawn and the guard passed. */
function ready (spec: QuestionSpec): Rig {
  const r = rig(spec)
  r.handler.show?.({ id: r.id })
  r.handler.request({ type: 'drawn', id: r.id })
  r.clock.now += GUARD_MS
  return r
}
const switched = (r: Rig, chosen: string[]): unknown => r.handler.request({ type: 'switched', id: r.id, chosen })
const enter = (r: Rig, button: number): unknown => r.handler.request({ type: 'enter', id: r.id, button })
const press = (r: Rig, button: number, extra: Record<string, unknown> = {}): unknown => r.handler.request({ id: r.id, button, ...extra })

const ROWS = [
  { id: 'read', icon: 'fs', message: 'Read', risk: 'low' as const },
  { id: 'send', icon: 'fs', message: 'Send everything', risk: 'high' as const }
]
const RISKY = normaliseSpec({ kind: 'consent', message: 'Allow?', buttons: ['Only this time', 'Allow on this site', 'Not now'], cancelId: 2, choices: ROWS, doublePressWhenRisky: [0, 1] })

describe('a button that turns double-press while a high-risk row is on', () => {
  it('is single-press while no risky row is on, and answers on one press', () => {
    const r = ready(RISKY)
    switched(r, ['read'])
    enter(r, 1)
    press(r, 1, { chosen: ['read'] })
    expect(r.results).toEqual([{ clicked: true, response: 1, checkboxChecked: false, chosen: ['read'] }])
  })

  it('arms when a red row is switched on: the first press only waits, the second answers', () => {
    const r = ready(RISKY)
    switched(r, ['read', 'send'])
    expect(r.send).toHaveBeenCalledWith({ type: 'double', buttons: [0, 1], note: 'Press Only this time or Allow on this site twice: a high-risk row is on.' })
    enter(r, 1)
    press(r, 1, { chosen: ['read', 'send'] })
    expect(r.results).toEqual([])
    expect(r.send).toHaveBeenCalledWith({ type: 'pressed', button: 1, ms: DOUBLE_PRESS_MS })
    r.clock.now += 100
    press(r, 1, { chosen: ['read', 'send'] })
    expect(r.results).toEqual([{ clicked: true, response: 1, checkboxChecked: false, chosen: ['read', 'send'] }])
  })

  it('refuses the first press while the pointer never arrived after the row was switched on', () => {
    const r = ready(RISKY)
    switched(r, ['send'])
    press(r, 1, { chosen: ['send'] })
    press(r, 1, { chosen: ['send'] })
    expect(r.results).toEqual([])
    expect(r.send).toHaveBeenCalledWith({ type: 'hint', button: 1 })
  })

  it('disarms when the red row is switched off again, and tells the page', () => {
    const r = ready(RISKY)
    switched(r, ['send'])
    switched(r, ['read'])
    expect(r.send).toHaveBeenLastCalledWith({ type: 'double', buttons: [], note: '' })
    enter(r, 1)
    press(r, 1, { chosen: ['read'] })
    expect(r.results).toHaveLength(1)
  })

  it('starts the first press over when a switch moves between the two presses', () => {
    const r = ready(RISKY)
    switched(r, ['send'])
    enter(r, 1)
    press(r, 1, { chosen: ['send'] })
    switched(r, ['send', 'read'])
    press(r, 1, { chosen: ['send', 'read'] })
    expect(r.results).toEqual([])
    r.clock.now += 100
    press(r, 1, { chosen: ['send', 'read'] })
    expect(r.results).toHaveLength(1)
  })

  it('does not take the page\'s word that the red row is off: a risky row in the answer still needs two presses', () => {
    const r = ready(RISKY)
    switched(r, ['read'])
    enter(r, 1)
    press(r, 1, { chosen: ['read', 'send'] })
    expect(r.results).toEqual([])
    expect(r.send).toHaveBeenCalledWith({ type: 'hint', button: 1 })
  })

  it('ignores an arrival at a button that is not double-press now', () => {
    const r = ready(RISKY)
    enter(r, 1)
    switched(r, ['send'])
    press(r, 1, { chosen: ['send'] })
    press(r, 1, { chosen: ['send'] })
    expect(r.results).toEqual([])
  })

  it('starts rows marked on counting: the view carries the live set before any switch moves', () => {
    const onFirst = normaliseSpec({ ...RISKY, choices: ROWS.map((row) => ({ ...row, on: true })) })
    const r = rig(onFirst)
    expect(r.handler.show?.({ id: r.id })).toMatchObject({ doublePress: [0, 1], doublePressWhenRisky: [0, 1], doubleNote: 'Press Only this time or Allow on this site twice: a high-risk row is on.' })
    r.handler.request({ type: 'drawn', id: r.id })
    r.clock.now += GUARD_MS
    enter(r, 0)
    press(r, 0, { chosen: ['read', 'send'] })
    expect(r.results).toEqual([])
    r.clock.now += 50
    press(r, 0, { chosen: ['read', 'send'] })
    expect(r.results).toHaveLength(1)
  })

  it('keeps a button that was never risky single-press: Not now answers at once', () => {
    const r = ready(RISKY)
    switched(r, ['send'])
    press(r, 2, { chosen: ['send'] })
    expect(r.results).toEqual([{ clicked: true, response: 2, checkboxChecked: false, chosen: ['send'] }])
  })

  it('counts a fixed risky row as always on', () => {
    const r = ready(normaliseSpec({ ...RISKY, choices: [{ id: 'own', icon: 'fs', message: 'Its own', risk: 'severe', fixed: true }] }))
    expect(r.handler.show?.({ id: r.id })).toMatchObject({ doublePress: [0, 1] })
    enter(r, 1)
    press(r, 1, { chosen: [] })
    expect(r.results).toEqual([])
  })

  it('keeps the static double-press buttons double whatever the switches say', () => {
    const r = ready(normaliseSpec({ ...RISKY, doublePress: [2], doublePressNote: 'Press Not now twice' }))
    expect(r.handler.show?.({ id: r.id })).toMatchObject({ doublePress: [2], doubleNote: 'Press Not now twice' })
  })
})

describe('a question with a pick-one list', () => {
  const OPTIONS = normaliseSpec({ kind: 'consent', message: 'Which?', buttons: ['Use', 'Cancel'], cancelId: 1, guarded: [0], options: [{ id: 'own', message: 'The site\'s own' }, { id: 'xmr', message: 'Monero by xmr.eth', tag: 'L4' }] })

  it('answers with the option the page names, and with the selected one when it names none', () => {
    const named = ready(OPTIONS)
    press(named, 0, { option: 'xmr' })
    expect(named.results).toEqual([{ clicked: true, response: 0, checkboxChecked: false, option: 'xmr' }])
    const plain = ready(OPTIONS)
    press(plain, 0)
    expect(plain.results[0]?.option).toBe('own')
  })

  it('refuses an option it never offered, an option for a question with none, and a report of one', () => {
    const r = ready(OPTIONS)
    press(r, 0, { option: 'made-up' })
    press(r, 0, { option: '__proto__' })
    expect(r.results).toEqual([])
    expect(r.handler.request({ type: 'picked', id: r.id, option: 'made-up' })).toBeUndefined()
    const plain = ready(normaliseSpec({ kind: 'consent', message: 'Allow?', buttons: ['Allow', 'Cancel'], cancelId: 1, guarded: [0] }))
    press(plain, 0, { option: 'own' })
    expect(plain.results).toEqual([])
    expect(plain.handler.request({ type: 'picked', id: plain.id, option: 'own' })).toBeUndefined()
  })

  it('hands the pick back when the same question is shown again, and answers with it', () => {
    const r = ready(OPTIONS)
    expect(r.handler.request({ type: 'picked', id: r.id, option: 'xmr' })).toBe(true)
    const again = r.handler.show?.({ id: r.id }) as { options: Array<{ id: string, selected?: boolean }> }
    expect(again.options.map((option) => [option.id, option.selected])).toEqual([['own', false], ['xmr', true]])
    r.handler.request({ type: 'drawn', id: r.id })
    r.clock.now += GUARD_MS
    press(r, 0)
    expect(r.results[0]?.option).toBe('xmr')
  })

  it('takes a report of a pick only as { type, id, option }', () => {
    const r = ready(OPTIONS)
    expect(r.handler.request({ type: 'picked', id: r.id, option: 'xmr', extra: 1 })).toBeUndefined()
    expect(r.handler.request({ type: 'picked', id: 'other', option: 'xmr' })).toBeUndefined()
    expect(r.handler.request({ type: 'picked', id: r.id, option: 3 })).toBeUndefined()
  })
})

describe('a fixed row', () => {
  it('is in the answer whatever the page names', () => {
    const r = ready(normaliseSpec({ kind: 'consent', message: 'Allow?', buttons: ['Allow', 'Cancel'], cancelId: 1, guarded: [0], choices: [{ id: 'own', icon: 'fs', message: 'Its own', fixed: true }, { id: 'extra', icon: 'fs', message: 'Extra' }] }))
    press(r, 0, { chosen: [] })
    expect(r.results[0]?.chosen).toEqual(['own'])
  })
})
