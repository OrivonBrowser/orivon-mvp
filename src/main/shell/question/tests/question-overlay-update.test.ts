// A question the asker changes while it is open: the words and the list that follow a fact still arriving. The panel is told to draw it
// again, the person's own moves stay, and the guard starts over so that no press lands on a row that has just moved.
import { describe, expect, it, vi } from 'vitest'
import type { OverlayWindow } from '../../../overlays/overlay-types.js'
import type { ShellWindow } from '../../window-registry.js'
import { createQuestionPanel, heldQuestion, holdQuestion, QUESTION_OVERLAY, updateQuestion } from '../question-overlay.js'
import { changedSpec, GUARD_MS, normaliseSpec, type QuestionChange, type QuestionResult, type QuestionSpec } from '../question-spec.js'

const MAIN = { id: 'main', message: 'Main account (default)', detail: 'this computer', selected: true }
const LATE = { id: 'late', message: 'Savings', detail: 'acct.example' }
const SPEC: QuestionSpec = normaliseSpec({
  kind: 'consent',
  message: 'Allow?',
  detail: 'The address comes from the account picked above.',
  facts: ['Address: 0x9858…aEda94 (Main account)'],
  buttons: ['Not now', 'Allow'],
  cancelId: 0,
  guarded: [1],
  choices: [{ id: 'r0', icon: 'code-network', message: 'Read addresses', on: true }],
  checkboxLabel: 'Use a separate address for this site',
  optionsLabel: 'Answered by',
  options: [MAIN]
})
const WITH_LATE: QuestionChange = { detail: 'The address comes from the account picked above.', facts: undefined, optionsLabel: 'Answered by', options: [MAIN, LATE], checkboxLabel: undefined }

interface Redrawn { readonly type: 'redraw', readonly view: { readonly checkboxLabel?: string, readonly choices: ReadonlyArray<{ readonly on?: boolean }>, readonly options: ReadonlyArray<{ readonly id: string, readonly selected?: boolean }> } }
const redrawsOf = (send: ReturnType<typeof vi.fn>): Redrawn[] => send.mock.calls.map(([event]) => event as { readonly type: string }).filter((event): event is Redrawn => event.type === 'redraw')

function rig (asked: QuestionSpec = SPEC) {
  const clock = { now: 1000 }
  const window = {} as unknown as ShellWindow
  const close = vi.fn()
  const send = vi.fn()
  const handler = createQuestionPanel(QUESTION_OVERLAY, () => clock.now)({ window, close, send } as unknown as OverlayWindow)
  const results: QuestionResult[] = []
  const id = holdQuestion(window, asked, (result) => { results.push(result) })
  const draw = (): unknown => handler.request({ type: 'drawn', id })
  return { clock, handler, send, results, id, draw }
}

describe('changing an open question', () => {
  it('tells the panel to draw it again with the new words and list, and names the change in the view it sends', () => {
    const r = rig()
    r.handler.show?.({ id: r.id })
    r.draw()
    expect(updateQuestion(r.id, normaliseSpec(changedSpec(SPEC, WITH_LATE)))).toBe(true)
    expect(r.send).toHaveBeenCalledTimes(1)
    const [event] = r.send.mock.calls[0] as [{ type: string, view: { id: string, options: Array<{ id: string }>, facts: string[], buttons: string[], guarded: number[] } }]
    expect(event.type).toBe('redraw')
    expect(event.view).toMatchObject({ id: r.id, buttons: ['Not now', 'Allow'], guarded: [1], facts: [] })
    expect(event.view.options.map((option) => option.id)).toEqual(['main', 'late'])
    expect(heldQuestion(r.id)?.spec.options?.map((option) => option.id)).toEqual(['main', 'late'])
  })

  it('keeps what the person moved: the rows left on, and the pick when its entry is still there, and drops a pick whose entry went', () => {
    const r = rig()
    r.handler.show?.({ id: r.id })
    r.draw()
    r.handler.request({ type: 'switched', id: r.id, chosen: [] })
    r.handler.request({ type: 'picked', id: r.id, option: 'main' })
    updateQuestion(r.id, normaliseSpec(changedSpec(SPEC, WITH_LATE)))
    const [kept] = redrawsOf(r.send)
    if (kept === undefined) throw new Error('the panel was not told to draw the question again')
    expect(kept.view.choices.map((choice) => choice.on)).toEqual([false])
    expect(kept.view.options.find((option) => option.selected === true)?.id).toBe('main')

    r.handler.request({ type: 'picked', id: r.id, option: 'late' })
    updateQuestion(r.id, normaliseSpec(changedSpec(SPEC, { ...WITH_LATE, options: [MAIN] })))
    const after = redrawsOf(r.send)[1]
    expect(after?.view.options).toEqual([{ ...MAIN, selected: true }])
    expect(heldQuestion(r.id)?.picked).toBeUndefined()
  })

  it('starts the guard over: a press made after the change and before the page has drawn it again is ignored, and one made a guard later is answered', () => {
    const r = rig()
    r.handler.show?.({ id: r.id })
    r.draw()
    r.clock.now += GUARD_MS * 4
    updateQuestion(r.id, normaliseSpec(changedSpec(SPEC, WITH_LATE)))
    r.clock.now += GUARD_MS * 4
    r.handler.request({ id: r.id, button: 1 })
    expect(r.results).toEqual([])
    r.draw()
    r.clock.now += GUARD_MS - 1
    r.handler.request({ id: r.id, button: 1 })
    expect(r.results).toEqual([])
    r.clock.now += GUARD_MS
    r.handler.request({ id: r.id, button: 1, chosen: ['r0'], option: 'late' })
    expect(r.results).toEqual([{ clicked: true, response: 1, checkboxChecked: false, chosen: ['r0'], option: 'late' }])
  })

  it('refuses an entry the question no longer holds, whichever panel sends it, so a press that raced the change answers nothing', () => {
    const r = rig()
    r.handler.show?.({ id: r.id })
    r.draw()
    updateQuestion(r.id, normaliseSpec(changedSpec(SPEC, WITH_LATE)))
    r.draw()
    r.clock.now += GUARD_MS
    r.handler.request({ id: r.id, button: 1, option: 'gone' })
    expect(r.results).toEqual([])
    r.handler.request({ type: 'picked', id: r.id, option: 'gone' })
    expect(heldQuestion(r.id)?.picked).toBeUndefined()
  })

  it('shows the changed question when the panel is shown again, and draws nothing while no panel shows it', () => {
    const r = rig()
    expect(updateQuestion(r.id, normaliseSpec(changedSpec(SPEC, WITH_LATE)))).toBe(true)
    expect(r.send).not.toHaveBeenCalled()
    const view = r.handler.show?.({ id: r.id }) as { options: Array<{ id: string }> }
    expect(view.options.map((option) => option.id)).toEqual(['main', 'late'])
    r.handler.closed?.('request')
    updateQuestion(r.id, normaliseSpec(changedSpec(SPEC, { ...WITH_LATE, options: [MAIN] })))
    expect(r.send).not.toHaveBeenCalled()
  })

  it('draws the switch a change adds, and takes the person\'s tick on it as the answer, which it refused before the switch was there', () => {
    const { checkboxLabel: _switch, ...plain } = SPEC
    const r = rig(plain)
    r.handler.show?.({ id: r.id })
    r.draw()
    r.clock.now += GUARD_MS * 4
    r.handler.request({ id: r.id, button: 1, checkbox: true })
    expect(r.results, 'a tick on a switch the question does not have is no answer').toEqual([])
    expect(updateQuestion(r.id, normaliseSpec(changedSpec(plain, { ...WITH_LATE, checkboxLabel: 'Use a separate address for this site' })))).toBe(true)
    const [redrawn] = redrawsOf(r.send)
    expect(redrawn?.view.checkboxLabel).toBe('Use a separate address for this site')
    r.draw()
    r.clock.now += GUARD_MS
    r.handler.request({ id: r.id, button: 1, checkbox: true, chosen: ['r0'], option: 'late' })
    expect(r.results).toEqual([{ clicked: true, response: 1, checkboxChecked: true, chosen: ['r0'], option: 'late' }])
  })

  it('is false for a question that is not held', () => {
    expect(updateQuestion('made-up', SPEC)).toBe(false)
  })
})

describe('a change as the asker states it', () => {
  it('replaces the words and the list and nothing else, and leaves a field it states as nothing out of the question', () => {
    const changed = changedSpec(SPEC, WITH_LATE)
    expect(changed).toMatchObject({ kind: 'consent', buttons: ['Not now', 'Allow'], guarded: [1], checkboxLabel: 'Use a separate address for this site' })
    expect(changed.options).toEqual([MAIN, LATE])
    expect(changed).not.toHaveProperty('facts')
    const bare = changedSpec(SPEC, { detail: undefined, facts: undefined, optionsLabel: undefined, options: undefined, checkboxLabel: undefined })
    expect(bare).not.toHaveProperty('options')
    expect(bare).not.toHaveProperty('optionsLabel')
    expect(bare).not.toHaveProperty('detail')
  })
})
