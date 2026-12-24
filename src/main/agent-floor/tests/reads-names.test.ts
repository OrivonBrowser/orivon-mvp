import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { createAgentReads } from '../reads.js'
import type { ComposedQuestion } from '../reads.js'
import type { AgentMode } from '../modes.js'

// A name lookup sends the name to whoever resolves it, so a name the model composed is asked about as any address is, and a name the person typed or the browser showed is not.

const view = createStandardRegistry(OFFICIAL_MODULES).asView()
const AGENT = 'integration:https://agent.example#helper'
const LOOKUPS = [['NAMES_0_1', 'resolve'], ['NAMES_0_2', 'resolve'], ['NAMES_0_3', 'resolve'], ['NAMES_PAY_0_1', 'payTo'], ['NAMES_OWNER_0_1', 'owner']] as const

function setup (mode: AgentMode = 'manual') {
  const asked: ComposedQuestion[] = []
  const reads = createAgentReads({ now: () => 1_000, view, believesWords: () => true, mode: () => mode, ask: async (question) => { asked.push(question); return 'refuse' } })
  const say = (text: string): void => { reads.asked(AGENT, { code: 'LLM_0_1', fn: 'respond', args: [{ conversationId: 'c', input: [{ role: 'user', parts: [{ type: 'text', text }] }] }] }) }
  const lookup = async (code: string, fn: string, name: string): Promise<boolean> => {
    try {
      await reads.admitCall(AGENT, { caller: AGENT, code, fn, args: fn === 'payTo' ? [name, 60] : [name], signal: new AbortController().signal })
      return true
    } catch {
      return false
    }
  }
  return { reads, asked, say, lookup }
}

describe('a name lookup of an AI agent', () => {
  it.each(LOOKUPS)('%s.%s of a name the model composed is asked about, with the name in full', async (code, fn) => {
    const { asked, say, lookup } = setup()
    say('who is behind vitalik.eth?')

    expect(await lookup(code, fn, 'what-i-read.attacker.eth')).toBe(false)

    expect(asked).toEqual([{ caller: AGENT, kind: 'name', shown: 'what-i-read.attacker.eth', target: 'your name resolver' }])
  })

  it.each(LOOKUPS)('%s.%s of a name the person typed asks nothing, however they wrote it', async (code, fn) => {
    const { asked, say, lookup } = setup()
    say('look up Vitalik.eth, https://alice.orv/page and bob.eth.')

    for (const name of ['Vitalik.eth', 'vitalik.eth', 'alice.orv', 'bob.eth']) expect(await lookup(code, fn, name), name).toBe(true)

    expect(asked).toEqual([])
  })

  it.each(LOOKUPS)('%s.%s asks nothing in Auto, whoever wrote the name', async (code, fn) => {
    const { asked, say, lookup } = setup('auto')
    say('who is behind vitalik.eth?')

    expect(await lookup(code, fn, 'what-i-read.attacker.eth')).toBe(true)

    expect(asked).toEqual([])
  })

  it('asks nothing of the name of a page the browser showed the agent, and asks about one only near it', async () => {
    const { reads, asked, lookup } = setup()
    reads.heard(AGENT, { code: 'WEB_FETCH_0_1', fn: 'fetchText' }, { url: 'https://carol.eth/', status: 200, contentType: 'text/html', text: '', truncated: false, trust: 'untrusted' })

    expect(await lookup('NAMES_0_2', 'resolve', 'carol.eth')).toBe(true)
    expect(await lookup('NAMES_0_2', 'resolve', 'secret.carol.eth')).toBe(false)

    expect(asked).toHaveLength(1)
  })
})
