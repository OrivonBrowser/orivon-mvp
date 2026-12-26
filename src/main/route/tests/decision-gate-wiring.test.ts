// The gate asks a session which front a host goes to. A session on the system's config hands the name to the system's code, so it is never asked, and no wait is made for a decision no front was asked for.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installDecisionGate } from '../decision-gate-wiring.js'
import type { DecisionGate } from '../../verifier/decision-gate.js'

const world = vi.hoisted(() => ({ runsCode: false, gate: undefined as unknown, asked: [] as string[], connected: [] as string[] }))
vi.mock('../system-code.js', () => ({ wouldRunSystemCode: () => world.runsCode, awaitFinding: async () => {} }))
vi.mock('../../verifier/partition-stamp.js', () => ({ setDecisionGate: (gate: unknown) => { world.gate = gate } }))
vi.mock('../../verifier/decide-by-connecting.js', () => ({ decideByConnecting: async (_port: number, _credentials: unknown, host: string) => { world.connected.push(host) } }))

function gateOver (answer: string): { gate: DecisionGate, session: object } {
  const session = { resolveProxy: async (url: string) => { world.asked.push(new URL(url).hostname); return answer } }
  installDecisionGate({ credentialsOfFront: ({ port }) => port === 4000 ? { username: 'u', password: 'p' } : undefined, refusalNoted: () => false, fronted: () => true, defaultSession: () => session })
  return { gate: world.gate as DecisionGate, session }
}

afterEach(() => { Object.assign(world, { runsCode: false, asked: [], connected: [] }) })

describe('the question the decision gate puts to a session', () => {
  it('is not put to a session that would run the system\'s own code, and no decision is waited for', async () => {
    const { gate, session } = gateOver('PROXY 127.0.0.1:4000')
    world.runsCode = true
    const began = Date.now()
    expect(await gate.settle(session, 'name.eth', () => undefined)).toBeUndefined()
    expect(world.asked).toEqual([])
    expect(Date.now() - began).toBeLessThan(1_000)

    // Asked again once the session holds a config of Orivon's own: nothing was given up on.
    world.runsCode = false
    let decision: string | undefined
    setTimeout(() => { decision = 'content' }, 10)
    expect(await gate.settle(session, 'name.eth', () => decision)).toBe('content')
    expect(world.connected).toEqual(['name.eth'])
  })

  it('ends at once when the session names no front of Orivon\'s', async () => {
    const { gate, session } = gateOver('DIRECT')
    const began = Date.now()
    expect(await gate.settle(session, 'name.eth', () => undefined)).toBeUndefined()
    expect(Date.now() - began).toBeLessThan(1_000)
    expect(world.asked).toEqual(['name.eth'])
  })
})
