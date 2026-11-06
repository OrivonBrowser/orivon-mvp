import { describe, expect, it } from 'vitest'
import { createAgentWork } from '../agent-work.js'

const AGENT = 'integration:https://agent.example#helper'

function setup (options: { cancels?: number[], sleep?: () => Promise<void> } = {}) {
  const log: string[] = []
  const cancels = [...(options.cancels ?? [2, 0])]
  const work = createAgentWork({
    cancelCalls: (principal) => { log.push(`cancel ${principal}`); return cancels.shift() ?? 0 },
    closePanels: (principal) => { log.push(`panels ${principal}`) },
    sleepHost: async (principal) => { log.push(`sleep ${principal}`); await options.sleep?.() },
    now: () => 1_000,
    log: (message) => { log.push(`log ${message}`) }
  })
  return { work, log }
}

describe('ending the work of the AI agent', () => {
  it('cuts off its calls, then ends its panels, then its host, and says how many calls it ended', async () => {
    const { work, log } = setup({ cancels: [2, 1] })
    const ended = await work.end(AGENT, 'stop')
    expect(log).toEqual([`cancel ${AGENT}`, `panels ${AGENT}`, `sleep ${AGENT}`, `cancel ${AGENT}`])
    expect(ended).toEqual({ by: 'stop', calls: 3, at: 1_000 })
  })

  it('does all of it at once, before the host has left, so nothing the page does in the meantime outlasts it', async () => {
    let leave: () => void = () => {}
    const { work, log } = setup({ sleep: async () => { await new Promise<void>((resolve) => { leave = resolve }) } })
    const pending = work.end(AGENT, 'switch-off')
    expect(log).toEqual([`cancel ${AGENT}`, `panels ${AGENT}`, `sleep ${AGENT}`])
    expect(work.last()).toEqual({ by: 'switch-off', calls: 2, at: 1_000 })
    leave()
    expect(await pending).toEqual({ by: 'switch-off', calls: 2, at: 1_000 })
  })

  it('keeps the last end for the report, and none before the first', async () => {
    const { work } = setup({ cancels: [0, 0, 4, 0] })
    expect(work.last()).toBeNull()
    await work.end(AGENT, 'stop')
    await work.end(AGENT, 'switch-off')
    expect(work.last()).toEqual({ by: 'switch-off', calls: 4, at: 1_000 })
  })

  it('does not reject when the host does not leave: the calls were cut off already, and it is logged', async () => {
    const { work, log } = setup({ sleep: async () => { throw new Error('it stayed') } })
    const ended = await work.end(AGENT, 'stop')
    expect(ended.calls).toBe(2)
    expect(log.some((line) => line.startsWith('log ') && line.includes('did not leave') && line.includes('it stayed'))).toBe(true)
  })
})
