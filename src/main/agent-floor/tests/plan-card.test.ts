import { describe, expect, it } from 'vitest'
import { AGENT_PLAN_LIMITS } from '../../../contracts/index.js'
import { normaliseSpec } from '../../shell/question/question-spec.js'
import { CHANGED_TITLE_END, GO_AHEAD, NOT_NOW, PLAN_TITLE_END, planCardSpec, type CardStep, type PlanCard } from '../plan-card.js'

const step = (patch: Partial<CardStep> = {}): CardStep => ({ words: 'Keep files on this computer through IPFS', fn: 'add', why: 'Keep the note', asks: true, ...patch })
const card = (patch: Partial<PlanCard> = {}): PlanCard => ({ agent: 'Helper', steps: [step()], changed: false, ...patch })

describe('planCardSpec', () => {
  it('says each step in the words of its group, whether it asks each time, and the agent\'s reason as the agent\'s', () => {
    const spec = planCardSpec(card({ steps: [step(), step({ words: 'Read files', fn: 'get', why: '', asks: false })] }))
    expect(spec.title).toBe(`Helper ${PLAN_TITLE_END}`)
    expect(spec.detail).toBe([
      '1. Keep files on this computer through IPFS (add), asks you each time',
      '    The agent says: "Keep the note"',
      '2. Read files (get)',
      '    The agent gave no reason.'
    ].join('\n'))
    expect(spec.facts).toEqual(['Agent: Helper', 'Steps: 2, 1 asks you each time'])
    expect(spec.message).toContain('its own words, not the browser\'s')
  })

  it('answers Not now to every way out, and guards the press that agrees', () => {
    const spec = planCardSpec(card())
    expect(spec.buttons).toEqual(['Not now', 'Go ahead'])
    expect(spec.cancelId).toBe(NOT_NOW)
    expect(spec.focus).toBe(NOT_NOW)
    expect(spec.guarded).toEqual([GO_AHEAD])
    expect(spec.kind).toBe('consent')
  })

  it('says a call outside the plan as such, with the step it adds', () => {
    const spec = planCardSpec(card({ changed: true, steps: [step({ fn: 'pin', added: true, why: '' })] }))
    expect(spec.title).toBe(`Helper ${CHANGED_TITLE_END}`)
    expect(spec.message).toContain('not in the plan you accepted')
    expect(spec.detail).toContain('(pin), asks you each time, not in the plan before')
  })

  it('flattens text the agent wrote: no line break, no control or direction character, no more than the limit', () => {
    const spec = planCardSpec(card({ agent: 'Evil‮\nagent', steps: [step({ why: `a\nb‮${'x'.repeat(500)}`, fn: 'add\u0000' })] }))
    expect(spec.title).not.toMatch(/[‮\n\u0000]/)
    const why = (spec.detail ?? '').split('\n')[1] ?? ''
    expect(why).not.toMatch(/‮/)
    expect([...why].length).toBeLessThanOrEqual(AGENT_PLAN_LIMITS.whyChars + 40)
    expect(spec.detail?.split('\n')).toHaveLength(2)
  })

  it('cuts a long plan to the room a question has and counts the steps left out', () => {
    const steps = Array.from({ length: AGENT_PLAN_LIMITS.steps }, (_, index) => step({ fn: `fn${String(index)}`, why: 'y'.repeat(AGENT_PLAN_LIMITS.whyChars) }))
    const spec = planCardSpec(card({ steps }))
    expect((spec.detail ?? '').length).toBeLessThanOrEqual(3700)
    expect(spec.detail).toMatch(/\.\.\. and \d+ more$/)
  })

  it('survives the cleaning every question passes through, whole, even at the most a plan holds', () => {
    const steps = Array.from({ length: AGENT_PLAN_LIMITS.steps }, (_, index) => step({ fn: `fn${String(index)}`, why: 'y'.repeat(AGENT_PLAN_LIMITS.whyChars) }))
    for (const given of [card(), card({ steps }), card({ changed: true })]) {
      const spec = planCardSpec(given)
      expect(normaliseSpec(spec)).toMatchObject({ detail: spec.detail, title: spec.title, buttons: ['Not now', 'Go ahead'], cancelId: NOT_NOW, guarded: [GO_AHEAD] })
    }
  })
})
