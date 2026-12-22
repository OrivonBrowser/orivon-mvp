import { describe, expect, it } from 'vitest'
import { AGENT_NAME, AGENT_ORIGIN } from '../../../packages/agent/integration/declaration.js'
import { AGENT_SHOWN, COMES_WITH, shownOrigin } from '../shown-origin.js'

describe('how a question names the agent that comes with the browser', () => {
  it('names it by its name and that it comes with Orivon in place of its reserved origin', () => {
    expect(shownOrigin(AGENT_ORIGIN)).toBe('Orivon AI agent (comes with Orivon)')
    expect(AGENT_SHOWN).toBe(`${AGENT_NAME} (${COMES_WITH})`)
    expect(shownOrigin(AGENT_ORIGIN)).not.toContain('orivon.invalid')
  })

  it.each([
    'https://agent.example', 'https://agent.orivon.invalid.example.com', 'https://other.orivon.invalid', 'http://agent.orivon.invalid', 'https://AGENT.orivon.invalid', 'ipfs://name.eth', ''
  ])('shows any other origin, %s, as it is', (origin) => {
    expect(shownOrigin(origin)).toBe(origin)
  })
})
