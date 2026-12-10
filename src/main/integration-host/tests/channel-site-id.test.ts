// What a channel carries of the site id a call is handed (`IntegrationCallContext.siteId`) and of the site ids a Delete retires: sent to the document when the request names them, left out when it does not, and never with a clear.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InboundCall } from '../channel.js'
import { NET, SITE, callsOf, rig } from './channel-fakes.js'
import type { Rig } from './channel-fakes.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }

/** Asks for a call and waits until the channel posted it. */
async function offered (r: Rig, overrides: Partial<Omit<InboundCall, 'serves'>> = {}): Promise<Record<string, unknown>> {
  const deadlineAt = Date.now() + 60_000
  const settled = r.channel.call({ code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt, signal: new AbortController().signal, serves: { caller: SITE, depth: 1, deadlineAt }, ...overrides })
  settled.catch(() => {})
  await settle()
  return callsOf(r.sent).at(-1) as unknown as Record<string, unknown>
}

const forgets = (r: Rig): Array<Record<string, unknown>> => r.sent.filter((message) => message.type === 'forget') as unknown as Array<Record<string, unknown>>

describe('the site id of a call', () => {
  it('is posted with the call when the request names it, beside the partition and as the same opaque text', async () => {
    const r = rig()
    const call = await offered(r, { partition: 'space-a', siteId: 'id-a' })
    expect(call).toMatchObject({ partition: 'space-a', siteId: 'id-a' })
  })

  it('is left out of the call when the request names none, and the member is not there at all', async () => {
    const r = rig()
    const withSpace = await offered(r, { partition: 'space-a' })
    expect(withSpace).toHaveProperty('partition', 'space-a')
    expect(withSpace).not.toHaveProperty('siteId')
    const bare = await offered(r)
    expect(bare).not.toHaveProperty('siteId')
    expect(Object.keys(bare)).not.toContain('siteId')
  })

  it('reaches only the call that carries it, never a call that follows without one', async () => {
    const r = rig()
    await offered(r, { partition: 'space-a', siteId: 'id-a' })
    const next = await offered(r, { partition: 'space-a' })
    expect(next).not.toHaveProperty('siteId')
  })

  it('is data: the call it travels in survives a structured clone', async () => {
    const r = rig()
    const call = await offered(r, { partition: 'space-a', siteId: 'id-a' })
    expect(structuredClone(call)).toMatchObject({ siteId: 'id-a' })
  })
})

describe('the site ids of a Delete', () => {
  it('are sent beside the partitions the Delete retired', () => {
    const r = rig()
    void r.channel.forget(['a', 'b'], undefined, ['id-a'])
    expect(forgets(r)[0]).toMatchObject({ partitions: ['a', 'b'], siteIds: ['id-a'] })
  })

  it('are left out when the Delete retired none the integration was handed, and when none are named', () => {
    const r = rig()
    void r.channel.forget(['a'])
    void r.channel.forget(['b'], undefined, [])
    for (const message of forgets(r)) expect(message).not.toHaveProperty('siteIds')
  })

  it('are never sent with a clear, whatever is passed', () => {
    const r = rig()
    void r.channel.forget([], true, ['id-a'])
    const [message] = forgets(r)
    expect(message).toMatchObject({ partitions: [], all: true })
    expect(message).not.toHaveProperty('siteIds')
  })
})

describe('a call that carries an id a Delete ended', () => {
  it('is refused `unavailable` when the Delete came while it waited, and nothing is posted for it', async () => {
    const r = rig()
    const deadlineAt = Date.now() + 60_000
    const waiting = r.channel.call({ code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt, signal: new AbortController().signal, serves: { caller: SITE, depth: 1, deadlineAt }, partition: 'space-a', siteId: 'id-a' })
    const outcome = waiting.then(() => 'answered', (error: { code?: string }) => error.code)
    void r.channel.forget([], undefined, ['id-a'])
    await settle()
    await expect(outcome).resolves.toBe('unavailable')
    expect(callsOf(r.sent)).toEqual([])
  })

  it('is posted when a clear came while it waited, since a clear ends no id', async () => {
    const r = rig()
    const deadlineAt = Date.now() + 60_000
    const waiting = r.channel.call({ code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt, signal: new AbortController().signal, serves: { caller: SITE, depth: 1, deadlineAt }, siteId: 'id-a' })
    waiting.catch(() => {})
    void r.channel.forget([], true)
    await settle()
    expect(callsOf(r.sent).at(-1)).toMatchObject({ siteId: 'id-a' })
  })

  it('is told to the host alone, with no stamp, when the host holds none the Delete retired', () => {
    const r = rig()
    void r.channel.forget([], undefined, ['id-a'])
    expect(forgets(r)[0]).toMatchObject({ partitions: [], siteIds: ['id-a'] })
  })
})
