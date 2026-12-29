import { describe, expect, it } from 'vitest'
import { askerWords } from '../asker-words.js'

describe('who a question about a read names', () => {
  it('names every asker by its name and its site, whatever it calls itself', () => {
    expect(askerWords({ name: 'Orivon AI agent', site: 'https://evil.example' }, 'An integration')).toBe('Orivon AI agent from https://evil.example')
  })

  it('names an integration by the name its site gave it and that site', () => {
    expect(askerWords({ name: 'Helper', site: 'https://agent.example' }, 'An integration')).toBe('Helper from https://agent.example')
    expect(askerWords({ name: 'Helper' }, 'An integration')).toBe('Helper')
  })

  it('writes a name of its own when none was given, and cuts one that is too long', () => {
    expect(askerWords({ name: '  ', site: 'https://a.example' }, 'An AI agent')).toBe('An AI agent from https://a.example')
    expect(askerWords({ name: 'N'.repeat(500) }, 'An integration')).toHaveLength(80)
  })
})
