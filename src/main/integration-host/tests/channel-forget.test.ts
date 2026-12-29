// What a channel says of a `forget` it sent: delivered only once the page's handler said it received it, never when the host exits first.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InboundCall } from '../channel.js'
import { OTHER_LANE_WINDOW } from '../channel-lane.js'
import { NET, SITE, callsOf, rig } from './channel-fakes.js'
import type { Rig } from './channel-fakes.js'

const sentForgets = (sent: ReadonlyArray<{ readonly type: string }>): Array<{ readonly type: string, readonly id: number, readonly partitions: readonly string[], readonly all?: true }> => sent.filter((message) => message.type === 'forget') as never

describe('a forget the channel sends', () => {
  it('settles true when the page says its handler received it, and not before', async () => {
    const { channel, sent } = rig()
    const pending = channel.forget(['a', 'b'])
    let settled: boolean | undefined
    void Promise.resolve(pending).then((heard) => { settled = heard })
    await Promise.resolve()
    expect(settled).toBeUndefined()
    const [message] = sentForgets(sent)
    expect(message?.partitions).toEqual(['a', 'b'])
    channel.receive({ type: 'forgot', id: message?.id })
    await Promise.resolve()
    expect(settled).toBe(true)
  })

  it('settles false when the host exits before its page received it, so it stays owed', async () => {
    const { channel } = rig()
    const pending = channel.forget(['a'])
    channel.close()
    expect(await pending).toBe(false)
  })

  it('ignores an acknowledgement for a forget it never sent, and one it already had', () => {
    const { channel, sent } = rig()
    void channel.forget(['a'])
    const [message] = sentForgets(sent)
    expect(() => { channel.receive({ type: 'forgot', id: 9999 }); channel.receive({ type: 'forgot', id: message?.id }); channel.receive({ type: 'forgot', id: message?.id }) }).not.toThrow()
  })

  it('sends a clear as a forget that says all and names no partition, and settles as any forget does', async () => {
    const { channel, sent } = rig()
    const pending = channel.forget([], true)
    const [message] = sentForgets(sent)
    expect(message).toMatchObject({ partitions: [], all: true })
    channel.receive({ type: 'forgot', id: message?.id })
    expect(await pending).toBe(true)
  })

  it('sends no all with a forget of partitions', () => {
    const { channel, sent } = rig()
    void channel.forget(['a'])
    expect(sentForgets(sent)[0]).not.toHaveProperty('all')
  })
})

describe('a call that carries a stamp the browser retired before the call was posted', () => {
  beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
  afterEach(() => { vi.useRealTimers() })

  const settle = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }

  function inbound (overrides: Partial<Omit<InboundCall, 'serves'>> = {}): InboundCall {
    const deadlineAt = overrides.deadlineAt ?? Date.now() + 10_000
    return { code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt, signal: new AbortController().signal, serves: { caller: SITE, depth: 1, deadlineAt }, ...overrides }
  }

  /** Asks for a call, which is held in main or posted; its outcome is read from the promise. */
  function offer (r: Rig, overrides: Partial<Omit<InboundCall, 'serves'>> = {}): Promise<unknown> {
    const settled = r.channel.call(inbound(overrides))
    settled.catch(() => {})
    return settled
  }

  /** Posts a full window of calls that serve nothing a person opened, so that the next such call waits in main; returns the id of each. */
  async function fill (r: Rig): Promise<number[]> {
    for (let index = 0; index < OTHER_LANE_WINDOW; index++) offer(r, { args: [`filler ${String(index)}`] })
    await settle()
    return callsOf(r.sent).map((call) => call.id)
  }

  const argsPosted = (r: Rig): unknown[] => callsOf(r.sent).map((call) => call.args[0])

  it('is ended unavailable and never posted when it was held behind a full window and its stamp was forgotten meanwhile', async () => {
    const r = rig()
    const [first] = await fill(r)
    const held = offer(r, { args: ['held'], partition: 'stamp-a' })
    await settle()
    expect(argsPosted(r)).not.toContain('held')
    void r.channel.forget(['stamp-a'])
    r.channel.receive({ type: 'reply', id: first ?? 0, ok: true, value: 1 })
    await settle()
    await expect(held).rejects.toMatchObject({ code: 'unavailable' })
    expect(argsPosted(r)).not.toContain('held')
    expect(callsOf(r.sent)).toHaveLength(OTHER_LANE_WINDOW)
  })

  it('is ended unavailable and never posted when it was held behind a full window and the browser cleared everything meanwhile', async () => {
    const r = rig()
    const [first] = await fill(r)
    const held = offer(r, { args: ['held'], partition: 'stamp-a' })
    const own = offer(r, { args: ['own'] })
    await settle()
    void r.channel.forget([], true)
    r.channel.receive({ type: 'reply', id: first ?? 0, ok: true, value: 1 })
    await settle()
    await expect(held).rejects.toMatchObject({ code: 'unavailable' })
    expect(argsPosted(r)).not.toContain('held')
    // A call that carries no stamp serves no site's space, so a clear leaves it alone.
    expect(argsPosted(r)).toContain('own')
    r.channel.close()
    await expect(own).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('is ended unavailable when it waited for a host that had not provided its code and the stamp was forgotten before it did', async () => {
    const r = rig({ provide: false })
    const waiting = offer(r, { args: ['waiting'], partition: 'stamp-a' })
    await settle(10)
    void r.channel.forget(['stamp-a'])
    r.channel.receive({ type: 'ready', provides: [NET] })
    await settle()
    await expect(waiting).rejects.toMatchObject({ code: 'unavailable' })
    expect(callsOf(r.sent)).toEqual([])
  })

  it('is ended unavailable when its stamp was forgotten before it was routed, so a retired stamp is never posted', async () => {
    const r = rig()
    void r.channel.forget(['stamp-a'])
    await expect(offer(r, { partition: 'stamp-a' })).rejects.toMatchObject({ code: 'unavailable' })
    expect(callsOf(r.sent)).toEqual([])
  })

  it('writes one line to the host log that names the call and no stamp', async () => {
    const r = rig()
    void r.channel.forget(['stamp-secret'])
    await expect(offer(r, { partition: 'stamp-secret' })).rejects.toMatchObject({ code: 'unavailable' })
    expect(r.logged).toHaveLength(1)
    expect(r.logged[0]).toContain(`${NET}`)
    expect(r.logged[0]).not.toContain('stamp-secret')
  })

  it('is served when it was routed after the forget with a fresh stamp, and after a clear, and when it carries no stamp', async () => {
    const r = rig()
    void r.channel.forget(['stamp-a'])
    void r.channel.forget([], true)
    offer(r, { args: ['fresh'], partition: 'stamp-b' })
    offer(r, { args: ['none'] })
    await settle()
    expect(argsPosted(r)).toEqual(['fresh', 'none'])
    expect(callsOf(r.sent)[0]).toMatchObject({ partition: 'stamp-b' })
    r.channel.close()
  })
})
