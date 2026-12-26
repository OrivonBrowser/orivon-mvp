import { describe, expect, it } from 'vitest'
import { AGENT_PLAN_LIMITS } from '../../../contracts/index.js'
import { normaliseSpec } from '../../shell/question/question-spec.js'
import { CHANGED_TITLE_END, GO_AHEAD, GO_AHEAD_EDITS, NOT_NOW, PLAN_TITLE_END, planCardSpec, type CardStep, type PlanCard } from '../plan-card.js'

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
    expect(spec.facts).toEqual(['Agent: Helper', 'Steps: 2, and 1 of them asks you each time'])
    expect(spec.message).toContain('its own words, not the browser\'s')
  })

  it.each(['Helper', 'Orivon AI agent'])('names the agent "%s" in the title and the Agent fact, and nowhere in the message', (agent) => {
    const plan = planCardSpec(card({ agent }))
    expect(plan.title).toBe(`${agent} plans these steps`)
    expect(plan.facts?.[0]).toBe(`Agent: ${agent}`)
    expect(plan.message).toBe('These are the steps it plans. You are asked again before each step that changes something. The agent\'s reasons below are its own words, not the browser\'s.')
    expect(plan.message).not.toContain(agent)
    const changed = planCardSpec(card({ agent, changed: true }))
    expect(changed.title).toBe(`${agent} wants to do something outside its plan`)
    expect(changed.message).toBe('This call is not in the plan you accepted. Go ahead adds it, and you are asked again before it happens. The agent\'s reasons below are its own words, not the browser\'s.')
    expect(changed.message).not.toContain(agent)
  })

  it('says in the Agent fact the site the agent came from, whole, beside a name cut to its room', () => {
    expect(planCardSpec(card({ site: 'agent.example' })).facts?.[0]).toBe('Agent: Helper from agent.example')
    const long = planCardSpec(card({ agent: 'N'.repeat(200), site: 'agent.example', changed: true }))
    expect(long.facts?.[0]).toMatch(/^Agent: N+\.\.\. from agent\.example$/)
  })

  describe('the count of steps, read as words', () => {
    const asking = (askers: number, others: number): string => {
      const steps = [...Array.from({ length: askers }, () => step({ asks: true })), ...Array.from({ length: others }, () => step({ asks: false }))]
      return planCardSpec(card({ steps })).facts?.[1] ?? ''
    }

    it('says nothing about asking for a card with no step', () => {
      expect(asking(0, 0)).toBe('Steps: 0')
    })

    it('says "it" for one step', () => {
      expect(asking(1, 0)).toBe('Steps: 1, and it asks you each time')
      expect(asking(0, 1)).toBe('Steps: 1, and it does not ask you')
    })

    it('says none, one of them, some of them, both or all of them for several', () => {
      expect(asking(0, 3)).toBe('Steps: 3, and none asks you')
      expect(asking(1, 1)).toBe('Steps: 2, and 1 of them asks you each time')
      expect(asking(2, 1)).toBe('Steps: 3, and 2 of them ask you each time')
      expect(asking(2, 0)).toBe('Steps: 2, and both ask you each time')
      expect(asking(3, 0)).toBe('Steps: 3, and all of them ask you each time')
    })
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

describe('the card in each mode', () => {
  const MANUAL_MESSAGE = 'These are the steps it plans. You are asked again before each step that changes something. The agent\'s reasons below are its own words, not the browser\'s.'

  it('is the card as it always was in Manual, and with no mode given', () => {
    for (const given of [card(), card({ mode: 'manual' })]) {
      const spec = planCardSpec(given)
      expect(spec.message).toBe(MANUAL_MESSAGE)
      expect(spec.buttons).toEqual(['Not now', 'Go ahead'])
      expect(spec.guarded).toEqual([GO_AHEAD])
    }
  })

  it('words the asking for Edit automatically, which asks only the steps marked, and keeps its two buttons', () => {
    const spec = planCardSpec(card({ mode: 'edits', steps: [step({ asks: false }), step({ fn: 'pin' })] }))
    expect(spec.message).toBe('These are the steps it plans. You are asked again before each step marked as asking you each time. The others go ahead without asking, because you chose Edit automatically. The agent\'s reasons below are its own words, not the browser\'s.')
    expect(spec.detail).toContain('(add)\n')
    expect(spec.detail).toContain('(pin), asks you each time')
    expect(spec.buttons).toEqual(['Not now', 'Go ahead'])
  })

  it('ends Plan mode with three presses, the way out first and Escape answering it, and guards both that agree', () => {
    const spec = planCardSpec(card({ mode: 'plan' }))
    expect(spec.buttons).toEqual(['Keep planning', 'Go ahead, ask each change', 'Go ahead, edit automatically'])
    expect([NOT_NOW, GO_AHEAD, GO_AHEAD_EDITS]).toEqual([0, 1, 2])
    expect(spec.cancelId).toBe(NOT_NOW)
    expect(spec.focus).toBe(NOT_NOW)
    expect(spec.guarded).toEqual([GO_AHEAD, GO_AHEAD_EDITS])
    expect(spec.title).toBe(`Helper ${PLAN_TITLE_END}`)
  })

  it('says in the Plan card that nothing it changes has happened, what each Go ahead leaves, and that the reasons are the agent\'s words', () => {
    const spec = planCardSpec(card({ mode: 'plan' }))
    expect(spec.message).toMatch(/Until you answer, the browser refuses every call that would change something/)
    expect(spec.message).toMatch(/Go ahead, ask each change lets it start and asks you before each step that changes something/)
    expect(spec.message).toMatch(/Go ahead, edit automatically also lets the steps that stay on this computer go without asking/)
    expect(spec.message).toMatch(/its own words, not the browser's/)
  })

  it('marks a step that stays on this computer, and the steps that ask still say so', () => {
    const spec = planCardSpec(card({ mode: 'plan', steps: [step({ stays: true }), step({ fn: 'pin' }), step({ words: 'Read files', fn: 'get', why: '', asks: false })] }))
    expect(spec.detail).toContain('(add), asks you each time, stays on this computer')
    expect(spec.detail).toContain('(pin), asks you each time\n')
    expect(spec.facts?.[1]).toBe('Steps: 3, and 2 of them ask you each time')
  })

  it('keeps the card of a call outside the plan the same, two buttons, whatever the mode', () => {
    for (const mode of ['manual', 'edits', 'auto'] as const) {
      const spec = planCardSpec(card({ changed: true, mode, steps: [step({ fn: 'pin', added: true, why: '' })] }))
      expect(spec.buttons).toEqual(['Not now', 'Go ahead'])
      expect(spec.message).toMatch(/^This call is not in the plan you accepted/)
    }
  })

  it('survives the cleaning every question passes through, three buttons whole', () => {
    const spec = planCardSpec(card({ mode: 'plan' }))
    expect(normaliseSpec(spec)).toMatchObject({ buttons: spec.buttons, cancelId: NOT_NOW, guarded: [GO_AHEAD, GO_AHEAD_EDITS], message: spec.message })
  })
})

describe('a long plan with a step added to it', () => {
  it('always shows the added step, and counts the older ones it left out', () => {
    const older = Array.from({ length: 20 }, (_, at) => step({ fn: `old${String(at)}`, why: 'w'.repeat(160) }))
    const spec = planCardSpec(card({ changed: true, steps: [...older, step({ fn: 'theNewOne', added: true })] }))
    const detail = spec.detail ?? ''
    expect(detail).toContain('21. Keep files on this computer through IPFS (theNewOne)')
    expect(detail).toMatch(/\.\.\. and \d+ more\n21\. /)
    expect(detail.length).toBeLessThanOrEqual(3600)
  })
})
