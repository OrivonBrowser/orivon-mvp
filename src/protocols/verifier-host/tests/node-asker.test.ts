import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NodeCallFailed, createNodeAsker } from '../node-asker.js'
import type { FromHost } from '../protocol.js'
import { MAX_NAMES_CALL_MS } from '../protocol.js'
import { USE_LIMITS } from '../../../contracts/index.js'

type CodeCall = Extract<FromHost, { type: 'code-call' }>

function setup () {
  const posted: FromHost[] = []
  const asker = createNodeAsker((message) => { posted.push(message) })
  const calls = (): CodeCall[] => posted.filter((message): message is CodeCall => message.type === 'code-call')
  return { asker, posted, calls }
}

const ask = { code: 'NAMES_0_1' as const, fn: 'resolve', args: ['bisq.eth'], provider: 'r1', onBehalfOf: 'load of bisq.eth', deadlineMs: 5_000 }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the host\'s asker of a name resolver main reaches', () => {
  it('posts the call for the code it names with its own id, and resolves with the value main answers', async () => {
    const { asker, calls } = setup()
    const pending = asker.ask(ask)
    expect(calls()).toEqual([{ type: 'code-call', id: 1, code: 'NAMES_0_1', fn: 'resolve', args: ['bisq.eth'], deadlineMs: 5_000, onBehalfOf: 'load of bisq.eth', provider: 'r1' }])
    asker.reply({ type: 'code-reply', id: 1, ok: true, value: { number: 7 } })
    await expect(pending).resolves.toEqual({ number: 7 })
  })

  it('tells the call the nodes the resolver it asked read through, before the call resolves, and nothing of them when main named none or the reader breaks', async () => {
    const { asker } = setup()
    const said: Array<{ provedBy?: readonly string[] }> = []
    const first = asker.ask({ ...ask, proof: (proof) => { said.push(proof) } })
    const second = asker.ask({ ...ask, proof: (proof) => { said.push(proof) } })
    const third = asker.ask({ ...ask, proof: () => { throw new Error('a reader that breaks') } })
    asker.reply({ type: 'code-reply', id: 1, ok: true, value: 1, provedBy: ['na', 'nb'] })
    asker.reply({ type: 'code-reply', id: 2, ok: true, value: 2 })
    asker.reply({ type: 'code-reply', id: 3, ok: true, value: 3, provedBy: ['nc'] })
    await expect(first).resolves.toBe(1)
    await expect(second).resolves.toBe(2)
    await expect(third).resolves.toBe(3)
    expect(said).toEqual([{ provedBy: ['na', 'nb'] }, {}])
  })

  it('numbers every call, and pairs each reply with its call alone', async () => {
    const { asker, calls } = setup()
    const first = asker.ask(ask)
    const second = asker.ask(ask)
    expect(calls().map((call) => call.id)).toEqual([1, 2])
    asker.reply({ type: 'code-reply', id: 2, ok: true, value: 'two' })
    asker.reply({ type: 'code-reply', id: 1, ok: true, value: 'one' })
    await expect(first).resolves.toBe('one')
    await expect(second).resolves.toBe('two')
  })

  it('rejects with the code main refused with', async () => {
    const { asker } = setup()
    const pending = asker.ask(ask)
    pending.catch(() => {})
    asker.reply({ type: 'code-reply', id: 1, ok: false, code: 'denied' })
    await expect(pending).rejects.toMatchObject({ name: 'Error', code: 'denied' })
    await expect(pending).rejects.toBeInstanceOf(NodeCallFailed)
  })

  it('drops a reply for a call that is not open, and one that comes twice', async () => {
    const { asker } = setup()
    asker.reply({ type: 'code-reply', id: 99, ok: true, value: 1 })
    const pending = asker.ask(ask)
    asker.reply({ type: 'code-reply', id: 1, ok: true, value: 'first' })
    asker.reply({ type: 'code-reply', id: 1, ok: true, value: 'second' })
    await expect(pending).resolves.toBe('first')
  })

  it('tells main to stop the call and rejects with the reason when the caller gives up', async () => {
    const { asker, posted } = setup()
    const stopped = new AbortController()
    const pending = asker.ask(ask, stopped.signal)
    pending.catch(() => {})
    stopped.abort(new Error('the load ended'))
    await expect(pending).rejects.toThrow('the load ended')
    expect(posted.at(-1)).toEqual({ type: 'code-cancel', id: 1 })
  })

  it('asks nothing for a caller that has already given up', async () => {
    const { asker, posted } = setup()
    const stopped = new AbortController()
    stopped.abort(new Error('gone'))
    await expect(asker.ask(ask, stopped.signal)).rejects.toThrow('gone')
    expect(posted).toEqual([])
  })

  it('counts a reply that never comes as the node not answering in time, a little after the deadline it named, and tells main to stop', async () => {
    const { asker, posted } = setup()
    const pending = asker.ask(ask)
    pending.catch(() => {})
    await vi.advanceTimersByTimeAsync(5_000)
    expect(posted.at(-1)?.type).toBe('code-call')
    await vi.advanceTimersByTimeAsync(2_001)
    await expect(pending).rejects.toMatchObject({ code: 'timeout' })
    expect(posted.at(-1)).toEqual({ type: 'code-cancel', id: 1 })
  })

  it('names a deadline main accepts: a whole number of milliseconds, at least 1 and no more than a call may take', () => {
    const { asker, calls } = setup()
    asker.ask({ ...ask, deadlineMs: 0.2 }).catch(() => {})
    asker.ask({ ...ask, deadlineMs: -5 }).catch(() => {})
    asker.ask({ ...ask, deadlineMs: 1_234.9 }).catch(() => {})
    asker.ask({ ...ask, deadlineMs: 10 * MAX_NAMES_CALL_MS }).catch(() => {})
    expect(calls().map((call) => call.deadlineMs)).toEqual([1, 1, 1_234, MAX_NAMES_CALL_MS])
  })

  it('keeps no more calls open with main than a code may have in flight, and posts the rest in order as replies come', async () => {
    const { asker, calls } = setup()
    const limit = USE_LIMITS.inFlightPerCode
    const all = Array.from({ length: limit + 3 }, async () => await asker.ask(ask))
    expect(calls().map((call) => call.id)).toEqual(Array.from({ length: limit }, (_, i) => i + 1))
    asker.reply({ type: 'code-reply', id: 1, ok: true, value: 'a' })
    expect(calls().at(-1)?.id).toBe(limit + 1)
    asker.reply({ type: 'code-reply', id: 2, ok: false, code: 'unavailable' })
    expect(calls().at(-1)?.id).toBe(limit + 2)
    await expect(all[0]).resolves.toBe('a')
    await expect(all[1]).rejects.toBeInstanceOf(NodeCallFailed)
    for (let id = 3; id <= limit + 3; id++) asker.reply({ type: 'code-reply', id, ok: true, value: id })
    expect(calls()).toHaveLength(limit + 3)
    await expect(Promise.all(all)).rejects.toBeInstanceOf(NodeCallFailed)
  })

  it('lets a call that waits for its place give up without telling main, and gives the time it waited back to its deadline', async () => {
    const { asker, calls, posted } = setup()
    const limit = USE_LIMITS.inFlightPerCode
    for (let i = 0; i < limit; i++) asker.ask({ ...ask, deadlineMs: 60_000 }).catch(() => {})
    const stopped = new AbortController()
    const waiting = asker.ask(ask, stopped.signal)
    waiting.catch(() => {})
    const late = asker.ask({ ...ask, deadlineMs: 4_000 })
    late.catch(() => {})
    stopped.abort(new Error('gone'))
    await expect(waiting).rejects.toThrow('gone')
    expect(posted.some((message) => message.type === 'code-cancel')).toBe(false)
    await vi.advanceTimersByTimeAsync(1_000)
    asker.reply({ type: 'code-reply', id: 1, ok: true, value: 0 })
    const sent = calls().at(-1)
    expect(sent?.deadlineMs).toBe(3_000)
    await vi.advanceTimersByTimeAsync(10_000)
    await expect(late).rejects.toMatchObject({ code: 'timeout' })
  })

  it('counts a call that waited past its deadline as lost without ever posting it', async () => {
    const { asker, calls, posted } = setup()
    const limit = USE_LIMITS.inFlightPerCode
    for (let i = 0; i < limit; i++) asker.ask({ ...ask, deadlineMs: 60_000 }).catch(() => {})
    const late = asker.ask({ ...ask, deadlineMs: 1_000 })
    late.catch(() => {})
    await vi.advanceTimersByTimeAsync(3_001)
    await expect(late).rejects.toMatchObject({ code: 'timeout' })
    expect(calls()).toHaveLength(limit)
    expect(posted.some((message) => message.type === 'code-cancel')).toBe(false)
  })
})

describe('the same asker, for a call over another names code', () => {
  const resolve = { code: 'NAMES_0_1', fn: 'resolve', args: ['site.fixturens'], provider: 'r1', onBehalfOf: 'load of site.fixturens', deadlineMs: 5_000 } as const

  it('posts the call for the names code it names, and numbers it among the calls before it', async () => {
    const { asker, calls } = setup()
    const node = asker.ask({ ...ask, code: 'NAMES_0_3' })
    const name = asker.ask(resolve)
    expect(calls()).toEqual([
      expect.objectContaining({ id: 1, code: 'NAMES_0_3' }),
      { type: 'code-call', id: 2, code: 'NAMES_0_1', fn: 'resolve', args: ['site.fixturens'], deadlineMs: 5_000, onBehalfOf: 'load of site.fixturens', provider: 'r1' }
    ])
    asker.reply({ type: 'code-reply', id: 2, ok: true, value: { ownerDefault: null, records: [] } })
    asker.reply({ type: 'code-reply', id: 1, ok: true, value: 'block' })
    await expect(name).resolves.toEqual({ ownerDefault: null, records: [] })
    await expect(node).resolves.toBe('block')
  })

  it('counts a reply that comes after the deadline as a timeout, even within the grace', async () => {
    const { asker } = setup()
    const late = asker.ask({ ...resolve, deadlineMs: 1_000 })
    const seen = expect(late).rejects.toMatchObject({ code: 'timeout' })
    await vi.advanceTimersByTimeAsync(1_500)
    asker.reply({ type: 'code-reply', id: 1, ok: true, value: { ownerDefault: null, records: [] } })
    await seen
    await expect(late).rejects.toBeInstanceOf(NodeCallFailed)
  })
})

describe('the host\'s asker, for a call made for a read that no tab started', () => {
  const background = { ...ask, lane: 'background' as const }

  it('says so on the message as `background`, in no lane, and says nothing on any other call', () => {
    const { asker, calls } = setup()
    void asker.ask(background).catch(() => {})
    void asker.ask(ask).catch(() => {})
    void asker.ask({ ...ask, lane: 'page' }).catch(() => {})
    expect(calls().map((call) => call.background)).toEqual([true, undefined, undefined])
    expect(calls().map((call) => call.lane)).toEqual([undefined, undefined, 'page'])
    expect(Object.keys(calls()[1] ?? {})).not.toContain('background')
    expect(Object.keys(calls()[2] ?? {})).not.toContain('background')
  })
})

describe('the host\'s asker, for a call in the page lane', () => {
  const page = { ...ask, code: 'NAMES_0_1' as const, fn: 'resolve', args: ['site.fixturens'], onBehalfOf: 'load of site.fixturens', lane: 'page' as const }

  it('posts the lane on a call that names it and no lane on any other', () => {
    const { asker, calls } = setup()
    void asker.ask(page).catch(() => {})
    void asker.ask(ask).catch(() => {})
    expect(calls().map((call) => 'lane' in call ? call.lane : undefined)).toEqual(['page', undefined])
    expect(Object.keys(calls()[1] ?? {})).not.toContain('lane')
  })

  it('posts a call in the lane at once while the other calls fill their places and wait for more', () => {
    const { asker, calls } = setup()
    const limit = USE_LIMITS.inFlightPerCode
    for (let i = 0; i < limit + 4; i++) void asker.ask(ask).catch(() => {})
    expect(calls()).toHaveLength(limit)
    void asker.ask(page).catch(() => {})
    expect(calls()).toHaveLength(limit + 1)
    expect(calls().at(-1)).toMatchObject({ lane: 'page', onBehalfOf: 'load of site.fixturens' })
  })

  it('keeps the lane to eight places of its own, posts the rest in order, and leaves the other calls their sixteen', () => {
    const { asker, calls } = setup()
    for (let i = 0; i < 11; i++) void asker.ask(page).catch(() => {})
    expect(calls().filter((call) => call.lane === 'page')).toHaveLength(8)
    const limit = USE_LIMITS.inFlightPerCode
    for (let i = 0; i < limit; i++) void asker.ask(ask).catch(() => {})
    expect(calls()).toHaveLength(8 + limit)
    asker.reply({ type: 'code-reply', id: 1, ok: true, value: 'a' })
    expect(calls().filter((call) => call.lane === 'page')).toHaveLength(9)
    expect(calls().filter((call) => call.lane !== 'page')).toHaveLength(limit)
  })

  it('does not give a place of the lane to a call of the other calls when the lane frees one', () => {
    const { asker, calls } = setup()
    const limit = USE_LIMITS.inFlightPerCode
    for (let i = 0; i < 8; i++) void asker.ask(page).catch(() => {})
    for (let i = 0; i < limit + 1; i++) void asker.ask(ask).catch(() => {})
    expect(calls()).toHaveLength(8 + limit)
    asker.reply({ type: 'code-reply', id: 1, ok: true, value: 'a' })
    expect(calls()).toHaveLength(8 + limit)
  })
})
