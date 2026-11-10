// The number a row of a question lets the person change (a daily budget): how the spec cleans it, and what the panel's handler takes
// from the page it draws it in. The panel reports a number and main checks it against the bounds it holds itself.
import { describe, expect, it, vi } from 'vitest'
import type { OverlayWindow } from '../../../overlays/overlay-types.js'
import type { ShellWindow } from '../../window-registry.js'
import { createQuestionPanel, holdQuestion, QUESTION_OVERLAY } from '../question-overlay.js'
import { GUARD_MS, normaliseSpec, viewOf } from '../question-spec.js'
import type { QuestionChoice, QuestionResult, QuestionSpec } from '../question-spec.js'

const AMOUNT = { value: 200_000, min: 1, max: 1_000_000_000, before: 'Up to', after: 'tokens a day' }
const rows: readonly QuestionChoice[] = [
  { id: 'r0', icon: 'code-network', message: 'Use a model', on: true, amount: AMOUNT },
  { id: 'r1', icon: 'code-network', message: 'Read a chain', on: true }
]
const spec = (choices: readonly QuestionChoice[] = rows): QuestionSpec => normaliseSpec({ kind: 'consent', message: 'Allow?', buttons: ['Allow', 'Cancel'], cancelId: 1, guarded: [0], choices })

function rig (question: QuestionSpec = spec()) {
  const clock = { now: 1000 }
  const window = {} as unknown as ShellWindow
  const handler = createQuestionPanel(QUESTION_OVERLAY, () => clock.now)({ window, close: vi.fn(), send: vi.fn() } as unknown as OverlayWindow)
  const results: QuestionResult[] = []
  const id = holdQuestion(window, question, (result) => { results.push(result) })
  handler.show?.({ id })
  handler.request({ type: 'drawn', id })
  clock.now += GUARD_MS
  return { handler, results, id, clock }
}

describe('the number of a row, in a spec', () => {
  it('is kept with its bounds and its words spelled where they hold a character that draws as blank', () => {
    const [first] = spec([{ ...rows[0] as QuestionChoice, amount: { ...AMOUNT, before: '  Up to‮ ', after: 'tokens a day\u0007' } }]).choices ?? []
    expect(first?.amount).toEqual({ ...AMOUNT, before: 'Up to\\u{202e}', after: 'tokens a day\\u{7}' })
  })

  it.each([
    ['a value under the floor', { ...AMOUNT, value: 0 }],
    ['a value over the ceiling', { ...AMOUNT, value: AMOUNT.max + 1 }],
    ['a fraction', { ...AMOUNT, value: 1.5 }],
    ['bounds the wrong way round', { ...AMOUNT, min: 10, max: 5, value: 7 }],
    ['a number that is not safe', { ...AMOUNT, max: Number.MAX_SAFE_INTEGER + 2 }],
    ['not a number', { ...AMOUNT, value: Number.NaN }]
  ])('is left off the row for %s', (_name, amount) => {
    const [first] = spec([{ ...rows[0] as QuestionChoice, amount }]).choices ?? []
    expect(first).not.toHaveProperty('amount')
  })

  it('reaches the panel as the view, row by row', () => {
    const view = viewOf('q', spec())
    expect(view.choices?.map((choice) => choice.amount)).toEqual([AMOUNT, undefined])
  })
})

describe('the number of a row, in the panel handler', () => {
  const answer = (r: ReturnType<typeof rig>, amounts?: unknown): unknown => r.handler.request({ id: r.id, button: 0, chosen: ['r0', 'r1'], ...(amounts === undefined ? {} : { amounts }) })

  it('settles every row that has one, at the number offered when the page names none', () => {
    const r = rig()
    answer(r)
    expect(r.results).toEqual([{ clicked: true, response: 0, checkboxChecked: false, chosen: ['r0', 'r1'], amounts: { r0: 200_000 } }])
  })

  it('settles the number the answer names', () => {
    const r = rig()
    answer(r, { r0: 50_000 })
    expect(r.results[0]?.amounts).toEqual({ r0: 50_000 })
  })

  it('settles a number whose row is switched off all the same, and leaves it off the answer of a question with no number', () => {
    const r = rig()
    r.handler.request({ id: r.id, button: 0, chosen: ['r1'], amounts: { r0: 7 } })
    expect(r.results[0]).toMatchObject({ chosen: ['r1'], amounts: { r0: 7 } })
    const plain = rig(spec([{ id: 'r1', icon: 'code-network', message: 'Read a chain' }]))
    plain.handler.request({ id: plain.id, button: 0, chosen: ['r1'] })
    expect(plain.results[0]).not.toHaveProperty('amounts')
  })

  it.each([
    ['under the floor', { r0: 0 }],
    ['over the ceiling', { r0: 1_000_000_001 }],
    ['a fraction', { r0: 100.5 }],
    ['text', { r0: '100' }],
    ['not a number', { r0: Number.NaN }],
    ['a negative number', { r0: -5 }],
    ['for a row that has no number', { r1: 5 }],
    ['for a row main never offered', { secrets: 5 }],
    ['for the prototype', JSON.parse('{"__proto__": 5}')],
    ['a list', [5]],
    ['too many rows', Object.fromEntries(Array.from({ length: 200 }, (_, at) => [`r${String(at)}`, 5]))]
  ])('refuses an answer carrying %s, so nothing is answered', (_name, amounts) => {
    const r = rig()
    answer(r, amounts)
    expect(r.results).toEqual([])
  })

  it('refuses numbers for a question that has none to give', () => {
    const plain = rig(spec([{ id: 'r1', icon: 'code-network', message: 'Read a chain' }]))
    plain.handler.request({ id: plain.id, button: 0, chosen: ['r1'], amounts: { r1: 5 } })
    expect(plain.results).toEqual([])
  })

  it('hands back the number the page reported when the same question is shown again', () => {
    const r = rig()
    expect(r.handler.request({ type: 'amount', id: r.id, choice: 'r0', value: 12_345 })).toBe(true)
    const again = r.handler.show?.({ id: r.id }) as { choices: Array<{ amount?: { value: number } }> }
    expect(again.choices.map((choice) => choice.amount?.value)).toEqual([12_345, undefined])
    r.handler.request({ type: 'drawn', id: r.id })
    r.clock.now += GUARD_MS
    answer(r)
    expect(r.results[0]?.amounts).toEqual({ r0: 12_345 })
  })

  it('refuses a report outside the row\'s bounds, for another question, for a row with no number or with another key', () => {
    const r = rig()
    expect(r.handler.request({ type: 'amount', id: r.id, choice: 'r0', value: 0 })).toBeUndefined()
    expect(r.handler.request({ type: 'amount', id: r.id, choice: 'r0', value: 2.5 })).toBeUndefined()
    expect(r.handler.request({ type: 'amount', id: r.id, choice: 'r1', value: 5 })).toBeUndefined()
    expect(r.handler.request({ type: 'amount', id: r.id, choice: 'nobody', value: 5 })).toBeUndefined()
    expect(r.handler.request({ type: 'amount', id: 'made-up', choice: 'r0', value: 5 })).toBeUndefined()
    expect(r.handler.request({ type: 'amount', id: r.id, choice: 'r0', value: 5, extra: 1 })).toBeUndefined()
    answer(r)
    expect(r.results[0]?.amounts, 'none of them moved the number').toEqual({ r0: 200_000 })
  })
})

describe('the number of a row that may be left empty', () => {
  const EMPTY = { value: null, min: 1, max: 1_000_000_000, before: 'Up to', after: 'tokens a day (empty means no limit)', emptyWords: 'No limit' }
  const empty = (): QuestionSpec => spec([{ ...rows[0] as QuestionChoice, amount: EMPTY }, rows[1] as QuestionChoice])
  const answer = (r: ReturnType<typeof rig>, amounts?: unknown): unknown => r.handler.request({ id: r.id, button: 0, chosen: ['r0', 'r1'], ...(amounts === undefined ? {} : { amounts }) })

  it('is kept in the spec with its words, and reaches the panel empty', () => {
    expect(spec([{ ...rows[0] as QuestionChoice, amount: { ...EMPTY, emptyWords: '  No limit\u0007 ' } }]).choices?.[0]?.amount).toEqual({ ...EMPTY, emptyWords: 'No limit\\u{7}' })
    expect(viewOf('q', empty()).choices?.map((choice) => choice.amount)).toEqual([EMPTY, undefined])
  })

  it('is left off the row when it starts empty and says what empty means in no words, or in the wrong kind of value', () => {
    for (const amount of [{ ...EMPTY, emptyWords: undefined }, { ...EMPTY, emptyWords: '' }, { ...EMPTY, emptyWords: 5 }]) {
      expect(spec([{ ...rows[0] as QuestionChoice, amount: amount as never }]).choices?.[0], JSON.stringify(amount)).not.toHaveProperty('amount')
    }
  })

  it('settles empty when the page names nothing, and what the page names otherwise, a number or empty', () => {
    const unnamed = rig(empty())
    answer(unnamed)
    expect(unnamed.results[0]?.amounts).toEqual({ r0: null })
    const named = rig(empty())
    answer(named, { r0: 50_000 })
    expect(named.results[0]?.amounts).toEqual({ r0: 50_000 })
    const cleared = rig(empty())
    answer(cleared, { r0: null })
    expect(cleared.results[0]?.amounts).toEqual({ r0: null })
  })

  it('keeps a box the person typed in and then emptied empty when the question is shown again, not at the number it was typed to', () => {
    const r = rig(spec([{ ...rows[0] as QuestionChoice, amount: { ...EMPTY, value: 40_000 } }]))
    expect(r.handler.request({ type: 'amount', id: r.id, choice: 'r0', value: null })).toBe(true)
    const again = r.handler.show?.({ id: r.id }) as { choices: Array<{ amount?: { value: number | null } }> }
    expect(again.choices.map((choice) => choice.amount?.value)).toEqual([null])
    r.handler.request({ type: 'drawn', id: r.id })
    r.clock.now += GUARD_MS
    r.handler.request({ id: r.id, button: 0, chosen: ['r0'] })
    expect(r.results[0]?.amounts).toEqual({ r0: null })
  })

  it('still refuses a number outside its bounds, and a report of one', () => {
    const r = rig(empty())
    answer(r, { r0: 0 })
    expect(r.results).toEqual([])
    expect(r.handler.request({ type: 'amount', id: r.id, choice: 'r0', value: 1_000_000_001 })).toBeUndefined()
    expect(r.handler.request({ type: 'amount', id: r.id, choice: 'r0', value: '' })).toBeUndefined()
    expect(r.handler.request({ type: 'amount', id: r.id, choice: 'r0', value: undefined })).toBeUndefined()
  })
})

describe('a row whose number may not be left empty', () => {
  const answer = (r: ReturnType<typeof rig>, amounts?: unknown): unknown => r.handler.request({ id: r.id, button: 0, chosen: ['r0', 'r1'], ...(amounts === undefined ? {} : { amounts }) })

  it('refuses an empty answer, so a holder that starts from a number is never given no limit by a page that sends none', () => {
    const r = rig()
    answer(r, { r0: null })
    expect(r.results).toEqual([])
  })

  it('refuses a report of an empty box', () => {
    const r = rig()
    expect(r.handler.request({ type: 'amount', id: r.id, choice: 'r0', value: null })).toBeUndefined()
    answer(r)
    expect(r.results[0]?.amounts).toEqual({ r0: 200_000 })
  })

  it('leaves a value of null off a row that says nothing of what empty means', () => {
    const [first] = spec([{ ...rows[0] as QuestionChoice, amount: { ...AMOUNT, value: null as never } }]).choices ?? []
    expect(first).not.toHaveProperty('amount')
  })
})
