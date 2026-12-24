// How many calls an integration says it answers at once (`provide`'s `atOnce`), as the channel takes it from the document's `ready`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OTHER_LANE_WINDOW } from '../channel-lane.js'
import type { InboundCall } from '../channel.js'
import { ETH, NET, SITE, callsOf, rig } from './channel-fakes.js'
import type { Rig } from './channel-fakes.js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }

function inbound (overrides: Partial<Omit<InboundCall, 'serves'>> = {}): InboundCall {
  const deadlineAt = Date.now() + 10_000
  return { code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt, signal: new AbortController().signal, serves: { caller: SITE, depth: 1, deadlineAt }, ...overrides }
}

/** Offers `count` calls and leaves them unanswered. */
async function offer (r: Rig, count: number, overrides: Parameters<typeof inbound>[0] = {}): Promise<void> {
  for (let index = 0; index < count; index++) r.channel.call(inbound(overrides)).catch(() => {})
  await settle()
}

describe('the calls an integration says it answers at once', () => {
  it('are handed to it together, and the next one waits in main', async () => {
    const r = rig({ provide: false })
    r.channel.receive({ type: 'ready', provides: [NET], atOnce: 20 })
    await offer(r, 21)
    expect(callsOf(r.sent)).toHaveLength(20)
    expect(r.strikes).toEqual([])
  })

  it('never hold a call that serves a page the person opened, at one call at a time too', async () => {
    const r = rig({ provide: false })
    r.channel.receive({ type: 'ready', provides: [NET], atOnce: 1 })
    await offer(r, 3)
    expect(callsOf(r.sent)).toHaveLength(1)
    await offer(r, 1, { lane: 'page', args: ['page'] })
    expect(callsOf(r.sent).map((call) => call.args)).toEqual([[], ['page']])
  })

  it('count from when it says them: a host that said nothing yet is handed eight, and the waiting calls follow', async () => {
    const r = rig({ provide: false, eth: true, declared: { provides: [NET, ETH], uses: [NET, ETH] } })
    r.channel.receive({ type: 'ready', provides: [NET] })
    await offer(r, 12)
    expect(callsOf(r.sent)).toHaveLength(OTHER_LANE_WINDOW)
    r.channel.receive({ type: 'ready', provides: [NET, ETH], atOnce: 10 })
    await settle()
    expect(callsOf(r.sent)).toHaveLength(10)
  })

  it('are one number over all its codes, whichever code it was given with', async () => {
    const r = rig({ provide: false, eth: true, declared: { provides: [NET, ETH], uses: [NET, ETH] } })
    r.channel.receive({ type: 'ready', provides: [NET], atOnce: 10 })
    r.channel.receive({ type: 'ready', provides: [NET, ETH], atOnce: 10 })
    await offer(r, 6)
    await offer(r, 6, { code: ETH, fn: 'chainId' })
    expect(callsOf(r.sent).map((call) => call.code)).toEqual([...Array<string>(6).fill(NET), ...Array<string>(4).fill(ETH)])
  })

  it.each([0, 49, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '16', null, true])('are not taken as %s from a document that skipped its own check: it is struck, and the code is not provided', async (atOnce) => {
    const r = rig({ provide: false, provideWaitMs: 0 })
    r.channel.receive({ type: 'ready', provides: [NET], atOnce })
    expect(r.strikes).toHaveLength(1)
    await expect(r.channel.call(inbound())).rejects.toMatchObject({ code: 'unavailable' })
  })
})
