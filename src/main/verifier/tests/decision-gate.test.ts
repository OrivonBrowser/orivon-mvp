import { describe, expect, it } from 'vitest'
import { createDecisionGate, DECISION_WAIT_MS } from '../decision-gate.js'

/** A clock the sleeps advance, so a wait takes no time. */
function clock (): { now: () => number, sleep: (ms: number) => Promise<void> } {
  let at = 0
  return { now: () => at, sleep: async (ms) => { at += ms } }
}

describe('the first request for a name on the integration path', () => {
  it('goes on at once when a decision stands, with no connection opened', async () => {
    const opened: string[] = []
    const gate = createDecisionGate({ connect: async (_session, host) => { opened.push(host) }, refused: () => false, ...clock() })
    expect(await gate.settle({}, 'name.eth', () => 'content')).toBe('content')
    expect(opened).toEqual([])
  })

  it('has the front decide first, and goes on with the decision once it is recorded', async () => {
    let decision: string | undefined
    const opened: string[] = []
    const gate = createDecisionGate({ connect: async (_session, host) => { opened.push(host); setTimeout(() => { decision = 'content' }, 0) }, refused: () => false })
    expect(await gate.settle({}, 'name.eth', () => decision)).toBe('content')
    expect(opened).toEqual(['name.eth'])
  })

  it('shares one connection between the requests that arrive while the front decides', async () => {
    let decision: string | undefined
    let opened = 0
    const gate = createDecisionGate({ connect: async () => { opened += 1; setTimeout(() => { decision = 'address' }, 20) }, refused: () => false })
    const session = {}
    expect(await Promise.all([gate.settle(session, 'name.eth', () => decision), gate.settle(session, 'NAME.eth', () => decision)])).toEqual(['address', 'address'])
    expect(opened).toBe(1)
  })

  it('stops waiting when the front noted a refusal, and lets the next request through without a wait', async () => {
    let opened = 0
    const timing = clock()
    const gate = createDecisionGate({ connect: async () => { opened += 1 }, refused: () => opened > 0, ...timing })
    const session = {}
    expect(await gate.settle(session, 'name.eth', () => undefined)).toBeUndefined()
    expect(await gate.settle(session, 'name.eth', () => undefined)).toBeUndefined()
    expect(opened).toBe(1)
    expect(timing.now()).toBeLessThan(DECISION_WAIT_MS)
  })

  it('gives up after the longest wait when nothing is decided or refused, and asks again only after a while', async () => {
    let opened = 0
    const timing = clock()
    const gate = createDecisionGate({ connect: async () => { opened += 1 }, refused: () => false, ...timing })
    const session = {}
    expect(await gate.settle(session, 'name.eth', () => undefined)).toBeUndefined()
    expect(timing.now()).toBeGreaterThanOrEqual(DECISION_WAIT_MS)
    expect(await gate.settle(session, 'name.eth', () => undefined)).toBeUndefined()
    expect(opened).toBe(1)
    await timing.sleep(20_000)
    expect(await gate.settle(session, 'name.eth', () => undefined)).toBeUndefined()
    expect(opened).toBe(2)
  })

  it('goes on when the connection to the front cannot be made', async () => {
    const gate = createDecisionGate({ connect: async () => { throw new Error('no front') }, refused: () => true })
    expect(await gate.settle({}, 'name.eth', () => undefined)).toBeUndefined()
  })

  it('forgets a host it gave up on once the time it is let through for has passed, so what it holds does not grow with every host a front refused', async () => {
    const timing = clock()
    const gate = createDecisionGate({ connect: async () => {}, refused: () => true, ...timing })
    const session = {}
    for (const host of ['a.eth', 'b.eth', 'c.eth']) await gate.settle(session, host, () => undefined)
    expect(gate.givenUp(session)).toBe(3)
    await timing.sleep(10_000)
    await gate.settle(session, 'd.eth', () => undefined)
    expect(gate.givenUp(session)).toBe(1)
  })

  it('says whether a front noted a refusal of the host, so a wait that ended with none can be told from one that ended on a refusal', () => {
    const gate = createDecisionGate({ connect: async () => {}, refused: (host) => host === 'refused.eth' })
    expect(gate.refused('refused.eth')).toBe(true)
    expect(gate.refused('slow.eth')).toBe(false)
  })

  it('keeps each session\'s waits apart', async () => {
    let opened = 0
    const gate = createDecisionGate({ connect: async () => { opened += 1 }, refused: () => true })
    await gate.settle({}, 'name.eth', () => undefined)
    await gate.settle({}, 'name.eth', () => undefined)
    expect(opened).toBe(2)
  })
})
