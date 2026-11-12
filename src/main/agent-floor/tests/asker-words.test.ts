import { describe, expect, it } from 'vitest'
import { askerWords } from '../asker-words.js'

describe('who a question about a read names', () => {
  it('names the agent that comes with the browser by its name and that it comes with Orivon, and nothing of where it is served from', () => {
    const words = askerWords({ name: 'Orivon AI agent', site: 'https://agent.orivon.invalid', builtIn: true }, 'An integration')
    expect(words).toBe('Orivon AI agent, which comes with Orivon,')
    expect(words).not.toContain('orivon.invalid')
  })

  it('does not take the name of the built-in agent from an asker that is not marked as it, whatever it calls itself', () => {
    expect(askerWords({ name: 'Orivon AI agent', site: 'https://evil.example' }, 'An integration')).toBe('Orivon AI agent from https://evil.example')
  })

  it('names any other integration by the name its site gave it and that site', () => {
    expect(askerWords({ name: 'Helper', site: 'https://agent.example' }, 'An integration')).toBe('Helper from https://agent.example')
    expect(askerWords({ name: 'Helper' }, 'An integration')).toBe('Helper')
  })

  it('writes a name of its own when none was given, and cuts one that is too long', () => {
    expect(askerWords({ name: '  ', site: 'https://a.example' }, 'An AI agent')).toBe('An AI agent from https://a.example')
    expect(askerWords({ name: 'N'.repeat(500) }, 'An integration')).toHaveLength(80)
  })
})
