import { describe, expect, it } from 'vitest'
import { MAX_OUTPUT_TOKENS } from '../bounds.js'
import * as budget from '../budget.js'
import { MAX_CONTEXT_BYTES, boundContext } from '../context.js'
import { requestBytes, requestFromTranscript } from '../request.js'
import { worstCase } from './transcripts.js'

describe('what the agent counts and bounds', () => {
  it('bounds the output of a step and the calls taken from one answer, and keeps no limit on a task\'s steps or tokens', () => {
    expect([MAX_OUTPUT_TOKENS, budget.MAX_CALLS_PER_STEP]).toEqual([32_000, 8])
    expect(Object.keys(budget).sort()).toEqual(['MAX_CALLS_PER_STEP', 'tokensOf'])
  })

  it('counts a step\'s tokens the way the router meters a call: the input and the output', () => {
    expect(budget.tokensOf({ inputTokens: 120, outputTokens: 30 })).toBe(150)
    expect(budget.tokensOf({ inputTokens: 0, outputTokens: 0 })).toBe(0)
  })

  it('keeps the largest request a task can make within the bound of a request, which is under the one MiB a call may carry', () => {
    const { messages, history } = worstCase()
    const request = requestFromTranscript(boundContext(messages, history), 'conversation', MAX_OUTPUT_TOKENS)
    expect(messages.reduce((sum, message) => sum + requestBytes(message), 0)).toBeGreaterThan(20 * 1024 * 1024)
    expect(JSON.stringify(request).length).toBeLessThan(MAX_CONTEXT_BYTES + 64 * 1024)
    expect(JSON.stringify(request).length).toBeLessThan(1024 * 1024)
  })
})
