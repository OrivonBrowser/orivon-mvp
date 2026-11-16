import { describe, expect, it } from 'vitest'
import { MAX_OUTPUT_TOKENS } from '../bounds.js'
import { MAX_CALLS_PER_STEP, MAX_TASK_STEPS, MAX_TASK_TOKENS, endWords, limitReached, outputLimit, tokensOf } from '../budget.js'
import { MAX_CONTEXT_BYTES, boundContext } from '../context.js'
import { requestBytes, requestFromTranscript } from '../request.js'
import { worstCase } from './transcripts.js'

describe('the budget of one task', () => {
  it('names its two limits and the output of a step, which are provisional', () => {
    expect([MAX_TASK_STEPS, MAX_TASK_TOKENS, MAX_OUTPUT_TOKENS]).toEqual([100, 3_000_000, 32_000])
  })

  it('counts a step\'s tokens the way the router meters a call: the input and the output', () => {
    expect(tokensOf({ inputTokens: 120, outputTokens: 30 })).toBe(150)
    expect(tokensOf({ inputTokens: 0, outputTokens: 0 })).toBe(0)
  })

  it('lets another step start until the steps or the tokens are used', () => {
    expect(limitReached(0, 0)).toBeNull()
    expect(limitReached(MAX_TASK_STEPS - 1, MAX_TASK_TOKENS - 1)).toBeNull()
  })

  it('stops at the step limit and says which', () => {
    expect(limitReached(MAX_TASK_STEPS, 10)).toBe('step-limit')
    expect(limitReached(MAX_TASK_STEPS + 3, 10)).toBe('step-limit')
  })

  it('stops at the token limit and says which, also when the steps are used too', () => {
    expect(limitReached(2, MAX_TASK_TOKENS)).toBe('token-limit')
    expect(limitReached(MAX_TASK_STEPS, MAX_TASK_TOKENS + 1)).toBe('token-limit')
  })

  it('asks the model for no more output than the task has left, and never more than one step may be', () => {
    expect(outputLimit(0)).toBe(MAX_OUTPUT_TOKENS)
    expect(outputLimit(MAX_TASK_TOKENS - 500)).toBe(500)
    expect(outputLimit(MAX_TASK_TOKENS - 1)).toBe(1)
    expect(outputLimit(MAX_TASK_TOKENS * 2)).toBe(1)
  })

  it('keeps the largest request a task can make within the bound of a request, which is under the one MiB a call may carry', () => {
    const { messages, history } = worstCase()
    const request = requestFromTranscript(boundContext(messages, history), 'conversation', MAX_OUTPUT_TOKENS)
    expect(messages.reduce((sum, message) => sum + requestBytes(message), 0)).toBeGreaterThan(20 * 1024 * 1024)
    expect(JSON.stringify(request).length).toBeLessThan(MAX_CONTEXT_BYTES + 64 * 1024)
    expect(JSON.stringify(request).length).toBeLessThan(1024 * 1024)
  })
})

describe('the words a task ends with at a limit', () => {
  const steps = [
    { kind: 'model' as const, text: '', calls: [{ id: 'a', name: 'read_page', outcome: 'ok' as const, summary: 'Some page' }], tokens: 900 },
    { kind: 'steer' as const, text: 'use the second page' },
    { kind: 'model' as const, text: 'I will look again.', calls: [{ id: 'b', name: 'read_page', outcome: 'error' as const, summary: 'Not found' }], tokens: 1200 }
  ]

  it('say which limit was reached, how far the task got, and what was done', () => {
    const words = endWords('step-limit', steps, 2100)
    expect(words).toContain(`${String(MAX_TASK_STEPS)} steps`)
    expect(words).toContain('step limit')
    expect(words).toContain('2 steps')
    expect(words).toContain('read_page')
    expect(words).toContain('2100')
  })

  it('name the token limit when that is the one reached', () => {
    const words = endWords('token-limit', steps, MAX_TASK_TOKENS + 5)
    expect(words).toContain('token limit')
    expect(words).toContain(String(MAX_TASK_TOKENS))
    expect(words).not.toContain('step limit')
  })

  it('read a record whose older steps keep no words as they read the whole one', () => {
    const whole = Array.from({ length: 30 }, (_, index) => ({ kind: 'model' as const, text: `words ${String(index)}`, calls: [{ id: `a${String(index)}`, name: 'read_page', outcome: 'ok' as const, summary: 'page words' }], tokens: 7 }))
    const bare = whole.map((step, index) => index < 20 ? { kind: 'model' as const, text: '', calls: step.calls.map((call) => ({ id: '', name: call.name, outcome: call.outcome, summary: '' })), tokens: step.tokens } : step)
    expect(endWords('step-limit', bare, 210)).toBe(endWords('step-limit', whole, 210))
    expect(endWords('step-limit', bare, 210)).toContain('Step 30: called read_page.')
  })

  it('say so when nothing was done', () => {
    expect(endWords('token-limit', [], 100_000)).toContain('Nothing was done')
  })

  it('stay short however many steps there were, by listing the last ones and saying how many came before', () => {
    const many = Array.from({ length: MAX_TASK_STEPS }, () => steps[0]!)
    const words = endWords('step-limit', many, 5)
    expect(words.length).toBeLessThan(1000)
    expect(words).toContain(`The first ${String(MAX_TASK_STEPS - 10)} steps are not listed.`)
    expect(words).toContain(`Step ${String(MAX_TASK_STEPS)}: called read_page.`)
    expect(words).not.toContain(`Step ${String(MAX_TASK_STEPS - 10)}:`)
    expect(words).toContain(`Step ${String(MAX_TASK_STEPS - 9)}:`)
  })

  it('list every step of a task of ten or fewer, and say nothing of earlier ones', () => {
    expect(endWords('step-limit', steps, 5)).not.toContain('not listed')
    expect(endWords('step-limit', Array.from({ length: 11 }, () => steps[0]!), 5)).toContain('The first step is not listed.')
  })
})
