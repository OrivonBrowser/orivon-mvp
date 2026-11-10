import { afterEach, describe, expect, it } from 'vitest'
import { agentModelCallsOf, setModelCallsReader } from '../model-hook.js'

afterEach(() => { setModelCallsReader(() => []) })

describe('reading the agents\' model calls before the connections are installed, or in a unit test', () => {
  it('finds none', () => {
    expect(agentModelCallsOf(new Set(['integration:https://agent.orivon.invalid#agent']))).toEqual([])
  })

  it('gives what the reader says of the agents it is asked about', () => {
    const call = { provider: 'openai', model: 'gpt-5', calls: 1, outcomes: { end: 1 }, inputTokens: 5, outputTokens: 1 }
    setModelCallsReader((callers) => callers.has('integration:https://agent.orivon.invalid#agent') ? [call] : [])
    expect(agentModelCallsOf(new Set(['integration:https://agent.orivon.invalid#agent']))).toEqual([call])
    expect(agentModelCallsOf(new Set(['https://bisq.eth']))).toEqual([])
  })

  it('never throws into the report that asked, which is still a report without it', () => {
    setModelCallsReader(() => { throw new Error('the record is gone') })
    expect(agentModelCallsOf(new Set())).toEqual([])
  })
})
