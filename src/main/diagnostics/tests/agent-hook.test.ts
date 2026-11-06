import { afterEach, describe, expect, it } from 'vitest'
import { agentReading, setAgentReader } from '../agent-hook.js'

const OFF = { switchOn: false, inUse: null, panelOpen: false, lastEnd: null }

afterEach(() => { setAgentReader(() => OFF) })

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
