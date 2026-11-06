import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentSwitchChanged, agentsOn, onAgentSwitch, seatAgentSwitch, setAgentsOn } from '../agent-switch.js'

afterEach(() => { seatAgentSwitch({ get: () => false, set: () => {} }) })

describe('the switch for AI agents', () => {
  it('is off until it is seated, and cannot be turned on then', () => {
    expect(agentsOn()).toBe(false)
    setAgentsOn(true)
    expect(agentsOn()).toBe(false)
  })

  it('reads and writes where it was seated', () => {
    let value = false
    seatAgentSwitch({ get: () => value, set: (on) => { value = on } })
    expect(agentsOn()).toBe(false)
    setAgentsOn(true)
    expect(value).toBe(true)
    expect(agentsOn()).toBe(true)
  })

  it('tells each listener the new state when the settings say it changed, and a listener that throws does not stop the others', () => {
    let value = true
    seatAgentSwitch({ get: () => value, set: () => {} })
    const first = vi.fn(() => { throw new Error('broken') })
    const second = vi.fn()
    const stopFirst = onAgentSwitch(first)
    const stopSecond = onAgentSwitch(second)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    agentSwitchChanged()
    expect(second).toHaveBeenCalledWith(true)
    value = false
    agentSwitchChanged()
    expect(second).toHaveBeenLastCalledWith(false)
    stopFirst()
    stopSecond()
    agentSwitchChanged()
    expect(second).toHaveBeenCalledTimes(2)
    expect(logged).toHaveBeenCalled()
    logged.mockRestore()
  })

  it('calls a listener that asked to be first before the others, whenever each was added', () => {
    seatAgentSwitch({ get: () => true, set: () => {} })
    const order: string[] = []
    const stops = [
      onAgentSwitch(() => { order.push('after') }),
      onAgentSwitch(() => { order.push('first') }, 'first')
    ]
    agentSwitchChanged()
    for (const stop of stops) stop()
    expect(order).toEqual(['first', 'after'])
  })
})
