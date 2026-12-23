import { describe, expect, it } from 'vitest'
import { createOfficialRegistry } from '../../official/index.js'
import { ADDED_TOKENS, DEFAULT_OUTPUT_TOKENS } from '../model-types.js'

describe('the figures a call is counted by', () => {
  it('names the output limit the module\'s meter counts a request that names none at', () => {
    expect(createOfficialRegistry().meterOf('LLM_0_1', 'respond')?.boundDefault).toBe(DEFAULT_OUTPUT_TOKENS)
  })

  it('adds no less than the most the largest prompt for tools any hosted service documents', () => {
    expect(ADDED_TOKENS).toBeGreaterThanOrEqual(804)
  })
})
