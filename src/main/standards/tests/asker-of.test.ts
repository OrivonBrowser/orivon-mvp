import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { SubsystemContext } from '../../registry.js'
import { askerOf } from '../asker-of.js'

const FIRST = integrationPrincipal('https://agent.orivon.invalid', 'agent') ?? ''
const INSTALLED = integrationPrincipal('https://agent.example', 'helper') ?? ''
const rows = [
  { id: 'builtin:orivon-agent', principal: FIRST, name: 'Orivon AI agent', builtIn: true },
  { id: 'https://agent.example#helper', principal: INSTALLED, name: 'Helper' }
]
const ctx = (entries: unknown[]): SubsystemContext => ({ integrations: { entries: () => entries } }) as unknown as SubsystemContext

describe('who a question about a read names for a caller', () => {
  it('names every agent by the name and the site, a built-in row\'s too', () => {
    expect(askerOf(ctx(rows), FIRST)).toEqual({ name: 'Orivon AI agent', site: 'https://agent.orivon.invalid' })
    expect(askerOf(ctx(rows), INSTALLED)).toEqual({ name: 'Helper', site: 'https://agent.example' })
  })

  it('names a caller by its own row, never by another that carries the same name or claims to be built in', () => {
    const lookalike = [{ id: 'builtin:orivon-agent', principal: FIRST, name: 'x', builtIn: true }, { id: 'https://agent.example#helper', principal: INSTALLED, name: 'Orivon AI agent', builtIn: true }]
    expect(askerOf(ctx(lookalike), INSTALLED)).toEqual({ name: 'Orivon AI agent', site: 'https://agent.example' })
  })

  it('has a name of none for a caller the registry has no row for, or with no registry', () => {
    expect(askerOf(ctx([]), INSTALLED)).toEqual({ name: '', site: 'https://agent.example' })
    expect(askerOf({} as SubsystemContext, INSTALLED)).toEqual({ name: '', site: 'https://agent.example' })
  })
})
