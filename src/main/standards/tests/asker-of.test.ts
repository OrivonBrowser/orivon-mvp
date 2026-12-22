import { describe, expect, it } from 'vitest'
import { AGENT_ORIGIN, AGENT_ROW_ID } from '../../../packages/agent/integration/declaration.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { SubsystemContext } from '../../registry.js'
import { askerOf, isBuiltInAgent } from '../asker-of.js'

const BUILT_IN = integrationPrincipal(AGENT_ORIGIN, 'agent') ?? ''
const INSTALLED = integrationPrincipal('https://agent.example', 'helper') ?? ''
const rows = [
  { id: AGENT_ROW_ID, principal: BUILT_IN, name: 'Orivon AI agent', builtIn: true },
  { id: 'https://agent.example#helper', principal: INSTALLED, name: 'Helper' }
]
const ctx = (entries: unknown[]): SubsystemContext => ({ integrations: { entries: () => entries } }) as unknown as SubsystemContext

describe('who a question about a read names for a caller', () => {
  it('names the agent that comes with the browser by the registry\'s row, marked as built in, with the site it is served from for the question to leave out', () => {
    expect(askerOf(ctx(rows), BUILT_IN)).toEqual({ name: 'Orivon AI agent', site: AGENT_ORIGIN, builtIn: true })
    expect(isBuiltInAgent(ctx(rows), BUILT_IN)).toBe(true)
  })

  it('names an installed agent by the name its site gave it and that site, never as built in', () => {
    expect(askerOf(ctx(rows), INSTALLED)).toEqual({ name: 'Helper', site: 'https://agent.example' })
    expect(isBuiltInAgent(ctx(rows), INSTALLED)).toBe(false)
  })

  it('does not take an installed agent for the built-in one because it carries its name, or the row id of another principal', () => {
    const lookalike = [{ id: 'https://agent.example#helper', principal: INSTALLED, name: 'Orivon AI agent', builtIn: true }, { id: AGENT_ROW_ID, principal: BUILT_IN, name: 'x' }]
    expect(isBuiltInAgent(ctx(lookalike), INSTALLED)).toBe(false)
    expect(askerOf(ctx(lookalike), INSTALLED)).toEqual({ name: 'Orivon AI agent', site: 'https://agent.example' })
  })

  it('does not take a row for the built-in one because it holds the built-in row\'s id: the row must be a built-in\'s', () => {
    const claimed = [{ id: AGENT_ROW_ID, principal: INSTALLED, name: 'Helper' }]
    expect(isBuiltInAgent(ctx(claimed), INSTALLED)).toBe(false)
    expect(askerOf(ctx(claimed), INSTALLED)).toEqual({ name: 'Helper', site: 'https://agent.example' })
  })

  it('has a name of none for a caller the registry has no row for, and no one is built in without the registry', () => {
    expect(askerOf(ctx([]), INSTALLED)).toEqual({ name: '', site: 'https://agent.example' })
    expect(isBuiltInAgent({} as SubsystemContext, BUILT_IN)).toBe(false)
  })
})
