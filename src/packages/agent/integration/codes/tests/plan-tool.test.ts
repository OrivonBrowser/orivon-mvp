import { runToolCall } from '@earendil-works/pi-agent-core'
import { describe, expect, it } from 'vitest'
import { AGENT_PLAN_LIMITS } from '../../../../../contracts/index.js'
import type { AgentMode, AgentPlanStep } from '../../../../../contracts/index.js'
import type { PlanOutcome } from '../counts.js'
import { cardOf, declinedOf, planOf } from '../results.js'
import { PLAN_TOOL, createPlanTool } from '../plan-tool.js'
import { refusedWith } from './fixture.js'

function begin (plan: (steps: readonly AgentPlanStep[]) => Promise<void>, mode?: () => Promise<AgentMode>) {
  const given: AgentPlanStep[][] = []
  const counted: PlanOutcome[] = []
  const tool = createPlanTool({ plan: async (steps) => { given.push([...steps]); await plan(steps) }, codes: ['IPFS_0_2', 'NAMES_0_2'], counted: (outcome) => { counted.push(outcome) }, ...(mode === undefined ? {} : { mode }) })
  const call = async (args: unknown) => {
    const outcome = await runToolCall({ type: 'toolCall', id: 'p1', name: PLAN_TOOL, arguments: args as never }, { assistantMessage: {} as never, context: { messages: [], tools: [tool] }, tools: [tool] } as never)
    return { text: outcome.result.content.map((part) => part.type === 'text' ? part.text : '').join(''), isError: outcome.isError, card: cardOf(outcome.result.details), declined: declinedOf(outcome.result.details), plan: planOf(outcome.result.details), details: JSON.stringify(outcome.result.details) }
  }
  return { tool, call, given, counted }
}

const STEPS = [{ code: 'IPFS_0_2', function: 'add', why: 'Keep the note.' }, { code: 'NAMES_0_2', function: 'setRecord', why: 'Point the name at it.' }]

describe('the plan tool', () => {
  it('hands the steps to the browser as the model wrote them, a code, a function and a reason each', async () => {
    const run = begin(async () => {})
    await run.call({ steps: STEPS })
    expect(run.given).toEqual([[{ code: 'IPFS_0_2', fn: 'add', why: 'Keep the note.' }, { code: 'NAMES_0_2', fn: 'setRecord', why: 'Point the name at it.' }]])
  })

  it('keeps the code and function of each step for the record, whatever the person answered, and not the reasons', async () => {
    for (const refuse of [false, true]) {
      const run = begin(async () => { if (refuse) throw refusedWith('denied') })
      const result = await run.call({ steps: STEPS })
      expect(result.plan).toEqual([{ code: 'IPFS_0_2', fn: 'add' }, { code: 'NAMES_0_2', fn: 'setRecord' }])
      expect(result.details).not.toContain('Keep the note')
    }
  })

  it('succeeds when the person pressed Go ahead, and says each call is still confirmed', async () => {
    const run = begin(async () => {})
    const result = await run.call({ steps: STEPS })
    expect(result.isError).toBe(false)
    expect(result.text).toContain('The person allowed the plan')
    expect(result.text).toContain('confirmed by the person one by one')
    expect(run.counted).toEqual(['allowed'])
  })

  it('says the person did not allow it when the browser rejects denied, and the task goes on', async () => {
    const run = begin(async () => { throw refusedWith('denied') })
    const result = await run.call({ steps: STEPS })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('The person did not allow this plan')
    expect(result.text).toContain('Do not make the calls it lists')
    expect(result.card).toBe('the person did not allow it')
    expect(result.declined).toBe(true)
    expect(run.counted).toEqual(['declined'])
  })

  it('marks no plan as the person\'s no but the one they did not allow', async () => {
    expect((await begin(async () => {}).call({ steps: STEPS })).declined).toBe(false)
    for (const code of ['invalid', 'limit', 'unavailable']) expect((await begin(async () => { throw refusedWith(code) }).call({ steps: STEPS })).declined, code).toBe(false)
  })

  it('says no more for a plan the browser called invalid, or one still waiting, than what to change', async () => {
    const invalid = await begin(async () => { throw refusedWith('invalid') }).call({ steps: STEPS })
    expect(invalid.text).toContain(`1 to ${String(AGENT_PLAN_LIMITS.steps)} steps`)
    const waiting = begin(async () => { throw refusedWith('limit') })
    expect((await waiting.call({ steps: STEPS })).text).toContain('still waiting')
    expect(waiting.counted).toEqual(['failed'])
  })

  it('does not declare a plan the schema refuses: none, too many, a reason too long, a code that is not offered, an extra field', async () => {
    const run = begin(async () => {})
    const long = 'x'.repeat(AGENT_PLAN_LIMITS.whyChars + 1)
    for (const args of [{ steps: [] }, { steps: Array.from({ length: AGENT_PLAN_LIMITS.steps + 1 }, () => STEPS[0]) }, { steps: [{ ...STEPS[0], why: long }] }, { steps: [{ ...STEPS[0], code: 'ETH_NET_0_1' }] }, { steps: [{ ...STEPS[0], extra: 1 }] }, {}]) {
      expect((await run.call(args)).isError, JSON.stringify(args).slice(0, 60)).toBe(true)
    }
    expect(run.given).toEqual([])
  })

  it('offers the codes the agent has tools for as the codes a step may name', () => {
    const { tool } = begin(async () => {})
    expect(JSON.stringify(tool.parameters)).toContain('"enum":["IPFS_0_2","NAMES_0_2"]')
  })
})

/** A plan declared while the agent is in `before`; the person's press leaves it in `after` (the press switches the mode, as the browser does), or refuses it. */
function pressed (before: AgentMode, after: AgentMode, answer: 'go' | 'no') {
  let now = before
  const reads: AgentMode[] = []
  const run = begin(async () => { if (answer === 'no') throw refusedWith('denied'); now = after }, async () => { reads.push(now); return now })
  return { ...run, reads }
}

describe('the plan tool, told the mode the agent is in', () => {
  it('reads the mode when the plan is declared and again after the person answered, never keeps it', async () => {
    const run = pressed('plan', 'edits', 'go')
    await run.call({ steps: STEPS })
    expect(run.reads).toEqual(['plan', 'edits'])
  })

  it.each([
    ['manual', 'Manual', 'confirmed by the person one by one'],
    ['edits', 'Edit automatically', 'goes ahead with no question'],
    ['auto', 'Auto', 'doing only what the person asked']
  ] as const)('tells the model the plan was approved and the mode is now %s, so the same task carries it out', async (after, name, rule) => {
    const run = pressed('plan', after, 'go')
    const result = await run.call({ steps: STEPS })
    expect(result.isError).toBe(false)
    expect(result.text).toContain('The person approved the plan')
    expect(result.text).toContain(`the mode is now ${name}`)
    expect(result.text).toContain('Carry the plan out now, in this same task')
    expect(result.text).toContain(rule)
    expect(result.card).toBe('the person approved it')
    expect(result.declined).toBe(false)
    expect(run.counted).toEqual(['allowed'])
  })

  it('tells the model when a press left the mode at Plan, and that nothing that changes something can run', async () => {
    const run = pressed('plan', 'plan', 'go')
    const result = await run.call({ steps: STEPS })
    expect(result.isError).toBe(false)
    expect(result.text).toContain('the mode is still Plan')
    expect(result.text).toContain('refused')
    expect(run.counted).toEqual(['allowed'])
  })

  it('tells the model Keep planning is a wish to plan more and that the mode is still Plan, and does not say the person refused the calls', async () => {
    const run = pressed('plan', 'plan', 'no')
    const result = await run.call({ steps: STEPS })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('The person wants more planning')
    expect(result.text).toContain('The mode is still Plan')
    expect(result.text).not.toContain('Do not make the calls it lists')
    expect(result.card).toBe('the person wants more planning')
    expect(result.declined).toBe(true)
    expect(run.counted).toEqual(['declined'])
  })

  it('tells a no outside Plan mode as it always did: the calls are not to be made', async () => {
    for (const mode of ['manual', 'edits', 'auto'] as const) {
      const run = pressed(mode, mode, 'no')
      const result = await run.call({ steps: STEPS })
      expect(result.text, mode).toContain('The person did not allow this plan')
      expect(result.text, mode).toContain('Do not make the calls it lists')
      expect(result.card, mode).toBe('the person did not allow it')
    }
  })

  it('says a plan accepted in Manual as it always did, and one accepted in Edit automatically by what then goes ahead', async () => {
    const manual = await pressed('manual', 'manual', 'go').call({ steps: STEPS })
    expect(manual.text).toContain('The person allowed the plan')
    expect(manual.card).toBe('the person allowed it')
    const edits = await pressed('edits', 'edits', 'go').call({ steps: STEPS })
    expect(edits.text).toContain('The plan was accepted')
    expect(edits.text).toContain('stays on this computer goes ahead with no question')
    expect(edits.text).toContain('confirmed by the person one by one')
  })

  it('says a plan declared in Auto was noted, and that the browser asks nothing of its own', async () => {
    const result = await pressed('auto', 'auto', 'go').call({ steps: STEPS })
    expect(result.isError).toBe(false)
    expect(result.text).toContain('The plan was noted')
    expect(result.text).toContain('asks nothing of its own')
  })

  it('falls back to the plan\'s old words when the mode cannot be read, and when the page has no such member', async () => {
    const unreadable = begin(async () => {}, async () => { throw new Error('gone') })
    expect((await unreadable.call({ steps: STEPS })).text).toContain('The person allowed the plan')
    expect((await begin(async () => {}).call({ steps: STEPS })).text).toContain('The person allowed the plan')
    const refused = begin(async () => { throw refusedWith('denied') }, async () => { throw new Error('gone') })
    expect((await refused.call({ steps: STEPS })).text).toContain('The person did not allow this plan')
  })

  it('tells a plan the browser called invalid or one still waiting the same in Plan mode, never as Keep planning', async () => {
    for (const code of ['invalid', 'limit']) {
      const run = begin(async () => { throw refusedWith(code) }, async () => 'plan')
      const result = await run.call({ steps: STEPS })
      expect(result.text, code).not.toContain('wants more planning')
      expect(run.counted, code).toEqual(['failed'])
    }
  })
})
