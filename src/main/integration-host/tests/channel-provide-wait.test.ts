// A call that reaches a host before its document has called `provide` for the code waits for it, and the line the log gets for one
// that was not answered says what ended the wait, as the asker is told: the deadline is a timeout, an asker that left writes nothing,
// and only a document that let its window pass without providing is `unavailable`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InboundCall } from '../channel.js'
import { ETH, NET, NODE, SITE, callsOf, rig } from './channel-fakes.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }

function inbound (overrides: Partial<InboundCall> = {}): InboundCall {
  const deadlineAt = overrides.deadlineAt ?? Date.now() + 10_000
  return { code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt, signal: new AbortController().signal, serves: { caller: SITE, depth: 1, deadlineAt }, ...overrides }
}

const LINE = `[integration-host] ${NODE} ${NET}.getBlockHeight failed`
const STILL_STARTING = `${LINE} (timeout): the call's deadline came while the integration's host was still starting`
const NOT_PROVIDED_BY_DEADLINE = `${LINE} (timeout): the call's deadline came before the integration's document called provide for this code`

/** A host whose port connects when `connect` is called, as a host does once its document has loaded. */
function startingHost (): { rig: ReturnType<typeof rig>, connect: () => void } {
  let connect: () => void = () => {}
  const connected = new Promise<void>((resolve) => { connect = resolve })
  return { rig: rig({ provide: false, provideWaitMs: 3_000, connected }), connect }
}

describe('a call that waits for the document to provide its code', () => {
  it('is answered when the document provides after the host connected, though the deadline is a second away', async () => {
    const host = startingHost()
    const waiting = host.rig.channel.call(inbound({ deadlineAt: Date.now() + 5_000 }))
    waiting.catch(() => {})
    await settle(4_000)
    host.connect()
    await settle(100)
    host.rig.channel.receive({ type: 'ready', provides: [NET] })
    await settle()
    const [sent] = callsOf(host.rig.sent)
    expect(sent?.code).toBe(NET)
    host.rig.channel.receive({ type: 'reply', id: sent?.id ?? 0, ok: true, value: 812 })
    await expect(waiting).resolves.toBe(812)
    expect(host.rig.logged).toEqual([])
  })

  it('is a timeout, and says the host was still starting, when its deadline comes before the host connected: the router ending the call at that moment changes neither the code nor the line', async () => {
    for (const routerFirst of [true, false]) {
      const host = startingHost()
      const router = new AbortController()
      const deadlineAt = Date.now() + 5_000
      if (routerFirst) setTimeout(() => { router.abort() }, 5_000)
      const waiting = host.rig.channel.call(inbound({ deadlineAt, signal: router.signal }))
      waiting.catch(() => {})
      if (!routerFirst) setTimeout(() => { router.abort() }, 5_001)
      await settle(5_001)
      await expect(waiting).rejects.toMatchObject({ code: 'timeout' })
      expect(host.rig.logged, routerFirst ? 'the router first' : 'the channel first').toEqual([STILL_STARTING])
    }
  })

  it('is a timeout, and says the document had not provided, when its deadline comes after the host connected and before the document called provide', async () => {
    const host = startingHost()
    const router = new AbortController()
    const waiting = host.rig.channel.call(inbound({ deadlineAt: Date.now() + 5_000, signal: router.signal }))
    waiting.catch(() => {})
    setTimeout(() => { router.abort() }, 5_000)
    await settle(4_000)
    host.connect()
    await settle(1_000)
    await expect(waiting).rejects.toMatchObject({ code: 'timeout' })
    expect(host.rig.logged).toEqual([NOT_PROVIDED_BY_DEADLINE])
  })

  it('is a timeout when it reaches the channel after its deadline, which the host\'s start took, and its asker was told so already', async () => {
    const host = startingHost()
    host.connect()
    await settle()
    const router = new AbortController()
    router.abort()
    await expect(host.rig.channel.call(inbound({ deadlineAt: Date.now() - 1, signal: router.signal }))).rejects.toMatchObject({ code: 'timeout' })
    expect(host.rig.logged).toEqual([NOT_PROVIDED_BY_DEADLINE])
  })

  it('ends at once, and writes nothing, when its asker leaves before the deadline while the host is starting', async () => {
    const host = startingHost()
    const asker = new AbortController()
    const waiting = host.rig.channel.call(inbound({ deadlineAt: Date.now() + 5_000, signal: asker.signal }))
    waiting.catch(() => {})
    await settle(1_000)
    asker.abort()
    await settle()
    await expect(waiting).rejects.toMatchObject({ code: 'closed' })
    await settle(10_000)
    expect(host.rig.logged).toEqual([])
    expect(callsOf(host.rig.sent)).toEqual([])
  })

  it('writes nothing for a call whose asker had left before it reached the channel, whatever the document did', async () => {
    const r = rig({ provide: false, provideWaitMs: 0 })
    const asker = new AbortController()
    asker.abort()
    await expect(r.channel.call(inbound({ signal: asker.signal }))).rejects.toMatchObject({ code: 'closed' })
    expect(r.logged).toEqual([])
  })

  it('is still unavailable, with the words the log has always had, for a document that let its window pass without providing the code', async () => {
    const host = startingHost()
    const waiting = host.rig.channel.call(inbound({ deadlineAt: Date.now() + 10_000 }))
    waiting.catch(() => {})
    await settle(1_000)
    host.connect()
    await settle(3_000)
    await expect(waiting).rejects.toMatchObject({ code: 'unavailable' })
    expect(host.rig.logged).toEqual([`${LINE} (unavailable): the integration has not provided this code: its document did not call provide for it`])
  })

  it('refuses at once, as unavailable, a function of a code the document already provided that the standard does not give it, whatever the deadline', async () => {
    const r = rig({ provideWaitMs: 3_000 })
    await expect(r.channel.call(inbound({ fn: 'definedNowhere', deadlineAt: Date.now() + 50 }))).rejects.toMatchObject({ code: 'unavailable' })
    expect(r.logged).toEqual([`[integration-host] ${NODE} ${NET}.definedNowhere failed (unavailable): the integration has not provided this code: its document did not call provide for it`])
  })

  it('goes on waiting for the full code when the document provided only the profile its declaration also names', async () => {
    const r = rig({ provide: false, eth: true, provideWaitMs: 3_000, declared: { provides: ['ETH_NET_0_1_READONLY', ETH], uses: [NET, ETH] } })
    r.channel.receive({ type: 'ready', provides: ['ETH_NET_0_1_READONLY'] })
    const waiting = r.channel.call(inbound({ code: ETH, fn: 'sendRawTransaction', args: ['0x00'], deadlineAt: Date.now() + 5_000 }))
    waiting.catch(() => {})
    await settle(500)
    expect(callsOf(r.sent)).toEqual([])
    r.channel.receive({ type: 'ready', provides: ['ETH_NET_0_1_READONLY', ETH] })
    await settle()
    expect(callsOf(r.sent).map((sent) => [sent.code, sent.fn])).toEqual([[ETH, 'sendRawTransaction']])
    expect(r.logged).toEqual([])
  })
})
