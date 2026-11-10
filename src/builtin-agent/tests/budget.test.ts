import { describe, expect, it } from 'vitest'
import { MAX_CONVERSATION_BYTES } from '../bounds.js'
import { MAX_CALLS_PER_STEP, MAX_TASK_STEPS, MAX_TASK_TOKENS, endWords, limitReached, outputLimit, tokensOf } from '../budget.js'
import { MAX_WRAPPED_BYTES } from '../untrusted.js'

describe('the budget of one task', () => {
  it('names its two limits, which are provisional', () => {
    expect([MAX_TASK_STEPS, MAX_TASK_TOKENS]).toEqual([10, 100_000])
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

  it('asks the model for no more output than the task has left, and never more than one answer may be', () => {
    expect(outputLimit(0)).toBe(2048)
    expect(outputLimit(MAX_TASK_TOKENS - 500)).toBe(500)
    expect(outputLimit(MAX_TASK_TOKENS - 1)).toBe(1)
    expect(outputLimit(MAX_TASK_TOKENS * 2)).toBe(1)
  })

  it('keeps the largest request a task can make under the one MiB a call may carry', () => {
    const results = MAX_TASK_STEPS * MAX_CALLS_PER_STEP * MAX_WRAPPED_BYTES
    expect(results + MAX_CONVERSATION_BYTES).toBeLessThan(1024 * 1024)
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
    expect(words).toContain('100000')
    expect(words).not.toContain('step limit')
  })

  it('say so when nothing was done', () => {
    expect(endWords('token-limit', [], 100_000)).toContain('Nothing was done')
  })

  it('stay short however many steps there were', () => {
    const many = Array.from({ length: 100 }, () => steps[0]!)
    expect(endWords('step-limit', many, 5).length).toBeLessThan(2000)
  })
})
