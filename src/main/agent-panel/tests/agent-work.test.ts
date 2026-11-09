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

describe('the browser quitting while the AI agent works', () => {
  const OTHER = 'integration:https://other-agent.example#helper'

  it('answers the calls of every agent it is given at once, and ends nothing else', () => {
    const { work, log } = setup({ cancels: [2, 1] })
    expect(work.quit([AGENT, OTHER])).toBe(3)
    expect(log).toEqual([`cancel ${AGENT}`, `cancel ${OTHER}`, 'log [ai-agent] the browser is quitting: 3 calls of the AI agent were answered closed, so its tasks read stopped when it starts again.'])
  })

  it('says nothing when no call was in flight, and a second quit pass ends none', () => {
    const { work, log } = setup({ cancels: [0, 4, 0] })
    expect(work.quit([AGENT])).toBe(0)
    expect(log).toEqual([`cancel ${AGENT}`])
    expect(work.quit([AGENT])).toBe(4)
    expect(work.quit([AGENT])).toBe(0)
    expect(log.filter((line) => line.startsWith('log '))).toHaveLength(1)
  })

  it('names one call in the singular', () => {
    const { work, log } = setup({ cancels: [1] })
    work.quit([AGENT])
    expect(log).toContain('log [ai-agent] the browser is quitting: 1 call of the AI agent was answered closed, so its tasks read stopped when it starts again.')
  })

  it('never throws out of the quit: a call that cannot be cancelled is logged and the others are still answered', () => {
    const log: string[] = []
    const work = createAgentWork({
      cancelCalls: (principal) => { if (principal === AGENT) throw new Error('router gone'); return 1 },
      closePanels: () => {},
      sleepHost: async () => {},
      now: () => 1_000,
      log: (message) => { log.push(message) }
    })
    expect(work.quit([AGENT, OTHER])).toBe(1)
    expect(log.some((line) => line.includes('router gone'))).toBe(true)
  })
})
