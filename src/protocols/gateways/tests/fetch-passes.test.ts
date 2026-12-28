import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_PASSES, fetchAcrossGateways } from '../fetch-passes.js'
import { GatewayPool } from '../gateways.js'
import type { AttemptOutcome } from '../race.js'

const A = 'https://a.gateway'
const B = 'https://b.gateway'
const C = 'https://c.gateway'

afterEach(() => { vi.useRealTimers() })

describe('a read whose live gateways both sent bytes that fail the check, while the last one is down', () => {
  it('asks the down gateway again in each pass, after its cooldown, and only then ends as the forgery', async () => {
    vi.useFakeTimers()
    const pool = new GatewayPool([A, B, C], 4, Date.now)
    pool.drop(A) // it forged another block earlier in the session
    const asked: Array<{ gateway: string, at: number }> = []
    const startedAt = Date.now()
    const attempt = async (gateway: string): Promise<AttemptOutcome<Uint8Array>> => {
      asked.push({ gateway, at: Date.now() - startedAt })
      if (gateway === B) {
        pool.drop(B)
        return { kind: 'lied', reason: `${B} sent bytes that fail the hash` }
      }
      pool.note(C, { kind: 'unreachable' })
      return { kind: 'failed', retryable: true, reason: `${C} refused the connection` }
    }
    const ended = fetchAcrossGateways('block x', { network: 'IPFS', pool, hedgeDelayMs: 2_000, resource: 'x' }, attempt, new AbortController().signal).then(() => undefined, (error: unknown) => error)

    await vi.advanceTimersByTimeAsync(1_000)
    expect(asked.map((a) => a.gateway)).toEqual([B, C]) // the read is still open: the down gateway is the only one left to wait for
    await vi.advanceTimersByTimeAsync(60_000)

    expect(asked.map((a) => a.gateway)).toEqual([B, ...Array<string>(MAX_PASSES).fill(C)])
    expect(asked[MAX_PASSES]!.at).toBeGreaterThan(asked[1]!.at + 2_000) // each ask of it waited out the cooldown its refusal earned
    expect(await ended).toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })
})
