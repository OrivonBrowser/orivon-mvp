import { afterEach, describe, expect, it } from 'vitest'
import { agentReading, agentTaskReading, setAgentReader, setAgentTaskReader } from '../agent-hook.js'

const OFF = { switchOn: false, inUse: null, panelOpen: false, lastEnd: null }

afterEach(() => { setAgentReader(() => OFF); setAgentTaskReader(async () => null) })

describe('reading the AI agent before its panel has filled the hook, or in a unit test', () => {
  it('finds the switch off and no agent in use', () => {
    expect(agentReading()).toEqual(OFF)
  })
})

describe('reading the AI agent once its panel has filled the hook', () => {
  it('gives what the reader says, as it is now', () => {
    let open = false
    setAgentReader(() => ({ switchOn: true, inUse: 'helper', panelOpen: open, lastEnd: { by: 'stop', calls: 3, secondsAgo: 9 } }))
    expect(agentReading()).toEqual({ switchOn: true, inUse: 'helper', panelOpen: false, lastEnd: { by: 'stop', calls: 3, secondsAgo: 9 } })
    open = true
    expect(agentReading().panelOpen).toBe(true)
  })

  it('never throws into the report that asked, which is still a report without it', () => {
    setAgentReader(() => { throw new Error('the registry is gone') })
    expect(agentReading()).toEqual(OFF)
  })
})

describe('reading the built-in agent\'s last task', () => {
  const TASK = { state: 'done' as const, message: 'hello', answer: null, tokens: 1, steps: [] }

  it('finds none before the agent\'s panel has filled the hook, or in a unit test', async () => {
    expect(await agentTaskReading()).toBeNull()
  })

  it('gives what the reader says', async () => {
    setAgentTaskReader(async () => TASK)
    expect(await agentTaskReading()).toEqual(TASK)
  })

  it('never throws into the report that asked, which is still a report without it', async () => {
    setAgentTaskReader(async () => { throw new Error('the session is gone') })
    expect(await agentTaskReading()).toBeNull()
  })
})
