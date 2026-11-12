import { describe, expect, it } from 'vitest'
import { normaliseSpec } from '../../shell/question/question-spec.js'
import { ALLOW_ONCE, REFUSE, composedReadQuestion } from '../reads-question.js'

const LONG = `https://pages.example/log?d=${'x'.repeat(1900)}&more=a%20b#fragment-never-sent`

describe('the question about an address the agent composed', () => {
  it('names who asks and who receives the address, shows the address in full, and offers Allow once and Refuse', () => {
    const spec = composedReadQuestion({ name: 'Helper', site: 'https://agent.example' }, 'page', LONG, 'https://pages.example')
    expect(spec.message).toContain('Helper from https://agent.example wrote this address itself')
    expect(spec.message).toContain('https://pages.example')
    expect(spec.detail).toBe(LONG)
    expect(spec.buttons).toEqual(['Allow once', 'Refuse'])
    expect(spec.cancelId).toBe(REFUSE)
    expect(spec.guarded).toEqual([ALLOW_ONCE])
  })

  it('reaches the person with the address uncut after the panel cleans every string, and with Escape meaning Refuse', () => {
    const cleaned = normaliseSpec(composedReadQuestion({ name: 'Helper' }, 'page', LONG, 'https://pages.example'))
    expect(cleaned.detail).toBe(LONG)
    expect(cleaned.cancelId).toBe(REFUSE)
    expect(cleaned.guarded).toEqual([ALLOW_ONCE])
  })

  it('says what a reference is a read of, in its own title, and is the same question for each kind', () => {
    const titles = (['page', 'ipfs', 'swarm'] as const).map((kind) => composedReadQuestion({ name: 'Helper' }, kind, 'x', 'there').title)
    expect(new Set(titles).size).toBe(3)
  })

  it('names the agent that comes with the browser by its name and that it comes with Orivon, and never by the site it is served from', () => {
    const spec = composedReadQuestion({ name: 'Orivon AI agent', site: 'https://agent.orivon.invalid', builtIn: true }, 'ipfs', 'ipfs://x', 'the IPFS network')
    expect(spec.message.startsWith('Orivon AI agent, which comes with Orivon, wrote this address itself')).toBe(true)
    expect(JSON.stringify(spec)).not.toContain('orivon.invalid')
  })

  it('writes a name of its own when the agent gave none, and cuts a name that is too long', () => {
    expect(composedReadQuestion({ name: '  ' }, 'page', 'x', 'there').message).toMatch(/^An AI agent wrote this address itself/)
    expect(composedReadQuestion({ name: 'N'.repeat(500) }, 'page', 'x', 'there').message.indexOf('wrote')).toBeLessThan(120)
  })
})
