import { describe, expect, it } from 'vitest'
import { normaliseSpec } from '../../shell/question/question-spec.js'
import { ALLOW_ONCE, REFUSE, composedReadQuestion } from '../reads-question.js'

const LONG = `https://pages.example/log?d=${'x'.repeat(1900)}&more=a%20b#fragment-never-sent`

describe('the question about an address the agent composed', () => {
  it('names who asks and who receives the address, shows the address in full, and offers Allow once and Refuse', () => {
    const spec = composedReadQuestion({ name: 'Helper', site: 'https://agent.example' }, 'page', LONG, 'https://pages.example')
    expect(spec.message).toContain('Helper from https://agent.example wants to read this address')
    expect(spec.message).toContain('https://pages.example')
    expect(spec.detail).toBe(LONG)
    expect(spec.buttons).toEqual(['Allow once', 'Refuse'])
    expect(spec.cancelId).toBe(REFUSE)
    expect(spec.guarded).toEqual([ALLOW_ONCE])
  })

  it('claims nothing about who wrote the address, which the browser does not know, and says what it means when the person did not', () => {
    const { message } = composedReadQuestion({ name: 'Helper' }, 'page', 'x', 'there')
    expect(message).not.toMatch(/wrote|not in your words/)
    expect(message).toContain('Orivon did not show it this address, and cannot tell whether you typed it. If you did not, it may carry what the agent has read.')
  })

  it('reaches the person with the address uncut after the panel cleans every string, and with Escape meaning Refuse', () => {
    const cleaned = normaliseSpec(composedReadQuestion({ name: 'Helper' }, 'page', LONG, 'https://pages.example'))
    expect(cleaned.detail).toBe(LONG)
    expect(cleaned.cancelId).toBe(REFUSE)
    expect(cleaned.guarded).toEqual([ALLOW_ONCE])
  })

  it('says what a reference is a read of, in its own title, and is the same question for each kind', () => {
    const titles = ([['page', 'there'], ['ipfs', 'the IPFS network'], ['bzz', 'the Swarm network']] as const).map(([kind, to]) => composedReadQuestion({ name: 'Helper' }, kind, 'x', to).title)
    expect(new Set(titles).size).toBe(3)
  })

  it('asks about a name as a name, with the name alone and who hears it', () => {
    const spec = composedReadQuestion({ name: 'Helper' }, 'name', 'alice.eth', 'your name resolver')
    expect(spec.title).toBe('Look up this name?')
    expect(spec.message).toContain('Helper wants to look up this name. Orivon did not show it this name, and cannot tell whether you typed it.')
    expect(spec.message).toContain('Looking it up sends all of it, in full below, to your name resolver. Allow once looks up this name only.')
    expect(spec.detail).toBe('alice.eth')
  })

  it('asks about a web address under one title, and about anything else under who receives it', () => {
    expect(composedReadQuestion({ name: 'Helper' }, 'page', 'x', 'https://pages.example').title).toBe('Read this address?')
    expect(composedReadQuestion({ name: 'Helper' }, 'ipfs', 'ipfs://x', 'the IPFS network').title).toBe('Fetch this from the IPFS network?')
  })

  it('writes a name of its own when the agent gave none, and cuts a name that is too long', () => {
    expect(composedReadQuestion({ name: '  ' }, 'page', 'x', 'there').message).toMatch(/^An AI agent wants to read this address/)
    expect(composedReadQuestion({ name: 'N'.repeat(500) }, 'page', 'x', 'there').message.indexOf('wants to read')).toBeLessThan(120)
    expect(composedReadQuestion({ name: 'N'.repeat(500) }, 'page', 'x', 'there').message).toContain('wants to read')
  })
})
