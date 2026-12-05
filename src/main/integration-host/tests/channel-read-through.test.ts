import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NET, SITE, callsOf, rig } from './channel-fakes.js'
import type { Rig } from './channel-fakes.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }

/** Gives the integration a call to answer on behalf of a chain whose first asker wants the providers its reads were answered through, and returns the call's id. */
async function serving (r: Rig, told: string[]): Promise<number> {
  const asked = r.channel.call({ code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt: Date.now() + 10_000, signal: new AbortController().signal, serves: { caller: SITE, depth: 1, deadlineAt: Date.now() + 10_000, readThrough: (provider) => { told.push(provider) } } })
  asked.catch(() => {})
  await settle()
  return callsOf(r.sent).at(-1)?.id ?? 0
}

async function request (r: Rig, message: Record<string, unknown>): Promise<void> {
  r.channel.receive({ type: 'call-code', id: 1, code: NET, fn: 'getBlockHeight', args: [], ...message })
  await settle()
}

describe('a request the integration makes inside a call whose chain wants the providers its reads went through', () => {
  it('tells the chain the provider that answered a request made with proof, whether or not it proved the answer', async () => {
    const proving = rig()
    proving.answerWith((_fn, _args, context) => { context.prove?.(812); return 7 })
    const told: string[] = []
    await request(proving, { serving: await serving(proving, told), proof: 'with' })
    expect(told).toEqual(['double'])

    const plain = rig()
    const toldPlain: string[] = []
    await request(plain, { serving: await serving(plain, toldPlain), proof: 'with' })
    expect(toldPlain).toEqual(['double'])
  })

  it('tells it nothing for a request made without proof', async () => {
    const r = rig()
    const told: string[] = []
    await request(r, { serving: await serving(r, told) })
    expect(told).toEqual([])
  })

  it('tells it nothing for a request the integration makes on its own behalf, which serves no chain', async () => {
    const r = rig()
    const told: string[] = []
    await serving(r, told)
    await request(r, { proof: 'with' })
    expect(told).toEqual([])
  })
})
