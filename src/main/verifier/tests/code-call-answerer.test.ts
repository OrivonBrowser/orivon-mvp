import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { MAX_NAMES_CALL_MS } from '../../../protocols/verifier-host/protocol.js'
import type { ToHost } from '../../../protocols/verifier-host/protocol.js'
import { createCodeCallAnswerer, MAX_OPEN_CODE_CALLS, PAGE_LANE_OPEN_ROOM } from '../code-call-answerer.js'
import type { CodeCall } from '../code-call-answerer.js'
import type { NamesRoute } from '../name-resolvers.js'

const NODE_ID = 'https://nodes.example#node'
const RESOLVERS: Record<string, NamesRoute> = {
  r1: { provider: 'integration:https://fixture.example#names', namespace: '.fixturens', code: 'NAMES_0_1' },
  r2: { provider: 'integration:https://other.example#names', namespace: '.eth', code: 'NAMES_0_1' },
  r3: { provider: 'integration:https://address.example#names', namespace: '.addr', code: 'NAMES_0_3' },
  r4: { provider: 'integration:https://all.example#names', namespace: '*', code: 'NAMES_0_2' }
}

/** The namespaces that have a group of their own in the list last handed to the host: a name of one is never the row of `*`'s to answer. */
const GROUPED = ['.fixturens', '.eth', '.addr']

const call = (change: Partial<CodeCall> = {}): CodeCall => ({ id: 1, code: 'ETH_NET_0_1_READONLY', fn: 'getBlock', args: ['latest'], deadlineMs: 20_000, onBehalfOf: 'load of vitalik.eth', provider: 'h1', ...change })

type Reply = Extract<ToHost, { type: 'code-reply' }>

function setup (callInternal: (...args: unknown[]) => Promise<unknown> = async () => ({ number: 5 })) {
  const replies: Reply[] = []
  const router = { callInternal: vi.fn(callInternal) }
  const answerer = createCodeCallAnswerer({
    router: () => router as never,
    providerOf: (handle) => handle === 'h1' ? NODE_ID : undefined,
    resolverOf: (handle) => RESOLVERS[handle],
    handleOf: (provider) => `n${String(provider.length)}`,
    hasGroup: (namespace) => GROUPED.includes(namespace),
    reply: (message) => { replies.push(message) }
  })
  return { answerer, router, replies }
}

const settled = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }

/** The most calls that are in no lane the host may have open at once. */
const OTHER_CALLS = MAX_OPEN_CODE_CALLS - PAGE_LANE_OPEN_ROOM

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the answerer of the verifier host\'s calls to an Ethereum node', () => {
  it('asks the node named by the handle, as the verifier, for the load, and sends back what it said', async () => {
    const { answerer, router, replies } = setup()
    answerer.answer(call())
    await settled()
    expect(router.callInternal).toHaveBeenCalledWith('internal:verifier', 'ETH_NET_0_1_READONLY', 'getBlock', ['latest'], expect.objectContaining({ onBehalfOf: 'load of vitalik.eth', provider: NODE_ID }))
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: true, value: { number: 5 } }])
  })

  it('asks a node with proof, and sends back what the node said of its answer beside the value', async () => {
    const { answerer, router, replies } = setup(async () => ({ value: { number: 5 }, proven: true, block: 41 }))
    answerer.answer(call())
    await settled()
    expect(router.callInternal.mock.calls[0]?.[4]).toMatchObject({ proof: 'with' })
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: true, value: { number: 5 }, proven: true, block: 41 }])
  })

  it('sends no proof for a node that proved nothing, and asks a resolver none', async () => {
    const unproven = setup(async () => ({ value: 7, proven: false }))
    unproven.answerer.answer(call())
    await settled()
    expect(unproven.replies).toEqual([{ type: 'code-reply', id: 1, ok: true, value: 7 }])
    const resolver = setup(async () => ({ value: 'x', proven: true }))
    resolver.answerer.answer(call({ code: 'NAMES_0_1', fn: 'resolve', args: ['a.fixturens'], provider: 'r1', onBehalfOf: 'load of a.fixturens' }))
    await settled()
    expect(resolver.router.callInternal.mock.calls[0]?.[4]).not.toHaveProperty('proof')
    expect(resolver.replies).toEqual([{ type: 'code-reply', id: 1, ok: true, value: { value: 'x', proven: true } }])
  })

  it('never lets the router walk on to another node: the call names exactly one provider', async () => {
    const { answerer, router } = setup()
    answerer.answer(call())
    await settled()
    const options = router.callInternal.mock.calls[0]?.[4] as { provider?: string }
    expect(options.provider).toBe(NODE_ID)
  })

  it.each([
    ['a handle main did not give', { provider: 'zz' }],
    ['a node that the last list no longer holds, whose handle was given before', { provider: 'hb' }]
  ])('refuses %s as invalid and asks nobody', async (_what, change) => {
    const { answerer, router, replies } = setup()
    answerer.answer(call(change))
    await settled()
    expect(router.callInternal).not.toHaveBeenCalled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: false, code: 'invalid' }])
  })

  it.each([
    ['another code', { code: 'ETH_NET_0_1' }],
    ['a party that is not a load', { onBehalfOf: 'the browser' }]
  ])('refuses %s as denied', async (_what, change) => {
    const { answerer, router, replies } = setup()
    answerer.answer(call(change as Partial<CodeCall>))
    await settled()
    expect(router.callInternal).not.toHaveBeenCalled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: false, code: 'denied' }])
  })

  it('answers unavailable while the standards do not exist yet', async () => {
    const replies: Reply[] = []
    const answerer = createCodeCallAnswerer({ router: () => undefined, providerOf: () => NODE_ID, resolverOf: () => undefined, handleOf: () => 'n0', hasGroup: () => false, reply: (message) => { replies.push(message) } })
    answerer.answer(call())
    await settled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: false, code: 'unavailable' }])
  })

  it('holds at most 56 calls that are in no lane open, and answers the next limit', async () => {
    const { answerer, replies } = setup(async () => await new Promise(() => {}))
    for (let id = 1; id <= OTHER_CALLS; id++) answerer.answer(call({ id }))
    answerer.answer(call({ id: 1000 }))
    await settled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1000, ok: false, code: 'limit' }])
  })

  it('frees a place when a call ends', async () => {
    const finishers: Array<() => void> = []
    const { answerer, replies, router } = setup(async () => await new Promise((resolve) => { finishers.push(() => { resolve(1) }) }))
    for (let id = 1; id <= OTHER_CALLS; id++) answerer.answer(call({ id }))
    finishers[0]?.()
    await settled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: true, value: 1 }])
    answerer.answer(call({ id: 1000 }))
    await settled()
    expect(router.callInternal).toHaveBeenCalledTimes(OTHER_CALLS + 1)
  })

  it.each(['unavailable', 'timeout', 'denied', 'limit', 'invalid', 'closed'] as const)('sends the router\'s %s on, and any other failure as unavailable', async (code) => {
    const { answerer, replies } = setup(async () => { throw fail(code, 'words') })
    answerer.answer(call())
    await settled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: false, code }])
  })

  it('answers unavailable to a failure that is not a code of the standards', async () => {
    const { answerer, replies } = setup(async () => { throw new Error('boom') })
    answerer.answer(call())
    await settled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: false, code: 'unavailable' }])
  })

  it('stops the call at the deadline the host named and answers timeout', async () => {
    const seen: AbortSignal[] = []
    const { answerer, replies } = setup(async (...args) => await new Promise((_resolve, reject) => {
      const signal = (args[4] as { signal: AbortSignal }).signal
      seen.push(signal)
      signal.addEventListener('abort', () => { reject(fail('closed', 'no longer wanted')) })
    }))
    answerer.answer(call({ deadlineMs: 5_000 }))
    await vi.advanceTimersByTimeAsync(4_999)
    expect(seen[0]?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(seen[0]?.aborted).toBe(true)
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: false, code: 'timeout' }])
  })

  it('stops a call the host gave up on, and sends nothing', async () => {
    const seen: AbortSignal[] = []
    const { answerer, replies } = setup(async (...args) => await new Promise((_resolve, reject) => {
      const signal = (args[4] as { signal: AbortSignal }).signal
      seen.push(signal)
      signal.addEventListener('abort', () => { reject(fail('closed', 'no longer wanted')) })
    }))
    answerer.answer(call())
    answerer.cancel(1)
    await settled()
    expect(seen[0]?.aborted).toBe(true)
    expect(replies).toEqual([])
  })

  it('drops every reply and stops every call when the host process is gone', async () => {
    const seen: AbortSignal[] = []
    const { answerer, replies } = setup(async (...args) => await new Promise((resolve) => {
      seen.push((args[4] as { signal: AbortSignal }).signal)
      setTimeout(() => { resolve('late') }, 100)
    }))
    answerer.answer(call({ id: 1 }))
    answerer.answer(call({ id: 2 }))
    answerer.hostGone()
    await vi.advanceTimersByTimeAsync(200)
    expect(seen.every((signal) => signal.aborted)).toBe(true)
    expect(replies).toEqual([])
  })

  it('ignores a second call that reuses the id of one still open', async () => {
    const { answerer, router } = setup(async () => await new Promise(() => {}))
    answerer.answer(call())
    answerer.answer(call({ fn: 'chainId', args: [] }))
    await settled()
    expect(router.callInternal).toHaveBeenCalledTimes(1)
  })
})

const named = (change: Partial<CodeCall> = {}): CodeCall => ({ id: 1, code: 'NAMES_0_1', fn: 'resolve', args: ['site.fixturens'], deadlineMs: 5_000, onBehalfOf: 'load of site.fixturens', provider: 'r1', ...change })

describe('the answerer of the verifier host\'s calls to an installed name resolver', () => {
  it('asks the resolver of the handle, as the verifier, for the name and the load it serves, and sends back what it said', async () => {
    const { answerer, router, replies } = setup(async () => ({ ownerDefault: null, records: [] }))
    answerer.answer(named())
    await settled()
    expect(router.callInternal).toHaveBeenCalledWith('internal:verifier', 'NAMES_0_1', 'resolve', ['site.fixturens'], { onBehalfOf: 'load of site.fixturens', provider: RESOLVERS['r1']?.provider, signal: expect.any(AbortSignal), readThrough: expect.any(Function) })
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: true, value: { ownerDefault: null, records: [] } }])
  })

  it('names the one resolver for a .eth name too, so the router never walks on to the built-in names provider', async () => {
    const { answerer, router } = setup()
    answerer.answer(named({ provider: 'r2', args: ['bisq.eth'], onBehalfOf: 'load of bisq.eth' }))
    await settled()
    expect(router.callInternal).toHaveBeenCalledWith('internal:verifier', 'NAMES_0_1', 'resolve', ['bisq.eth'], expect.objectContaining({ provider: RESOLVERS['r2']?.provider }))
  })

  it('asks a row over the names code it was listed under, and only that one', async () => {
    const { answerer, router, replies } = setup()
    answerer.answer(named({ provider: 'r3', code: 'NAMES_0_3', args: ['site.addr'], onBehalfOf: 'load of site.addr' }))
    await settled()
    expect(router.callInternal).toHaveBeenCalledWith('internal:verifier', 'NAMES_0_3', 'resolve', ['site.addr'], expect.objectContaining({ provider: RESOLVERS['r3']?.provider }))
    router.callInternal.mockClear()
    for (const code of ['NAMES_0_1', 'NAMES_0_2'] as const) answerer.answer(named({ id: 2, provider: 'r3', code, args: ['site.addr'], onBehalfOf: 'load of site.addr' }))
    await settled()
    expect(router.callInternal).not.toHaveBeenCalled()
    expect(replies.filter((reply) => !reply.ok).map((reply) => reply.ok === false && reply.code)).toEqual(['invalid', 'invalid'])
  })

  it('asks the row of `*` for a name of any top-level domain, and not for a host that is no name of a domain', async () => {
    const { answerer, router, replies } = setup()
    answerer.answer(named({ provider: 'r4', code: 'NAMES_0_2', args: ['bob.zed'], onBehalfOf: 'load of bob.zed' }))
    await settled()
    expect(router.callInternal).toHaveBeenCalledWith('internal:verifier', 'NAMES_0_2', 'resolve', ['bob.zed'], expect.objectContaining({ provider: RESOLVERS['r4']?.provider }))
    router.callInternal.mockClear()
    answerer.answer(named({ id: 2, provider: 'r4', code: 'NAMES_0_2', args: ['localhost'], onBehalfOf: 'load of localhost' }))
    await settled()
    expect(router.callInternal).not.toHaveBeenCalled()
    expect(replies.at(-1)).toEqual({ type: 'code-reply', id: 2, ok: false, code: 'invalid' })
  })

  it.each([
    ['a name the protocols serve under their suffix', 'bafy.ipfs.orivon'],
    ['a name of a domain that has a group of its own', 'bob.eth'],
    ['an address', '93.184.216.34'],
    ['a single label', 'localhost']
  ])('never asks the row of `*` for %s: %s', async (_what, name) => {
    const { answerer, router, replies } = setup()
    answerer.answer(named({ provider: 'r4', code: 'NAMES_0_2', args: [name], onBehalfOf: `load of ${name}` }))
    await settled()
    expect(router.callInternal).not.toHaveBeenCalled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: false, code: 'invalid' }])
  })

  it('refuses a code that is not a names code, whatever the handle', async () => {
    const { answerer, router, replies } = setup()
    answerer.answer(named({ code: 'NAMES_0_4' as never }))
    await settled()
    expect(router.callInternal).not.toHaveBeenCalled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: false, code: 'denied' }])
  })

  it.each([
    ['a party that is not the load of that name', { onBehalfOf: 'load of other.fixturens' }],
    ['a party that is a page', { onBehalfOf: 'the page at https://evil.example' }],
    ['a deadline past the longest a resolver is waited on', { deadlineMs: MAX_NAMES_CALL_MS + 1 }],
    ['a function other than resolve', { fn: 'ownerOf' }],
    ['no name', { args: [] }],
    ['more than a name', { args: ['site.fixturens', 'other.fixturens'], onBehalfOf: 'load of site.fixturens' }],
    ['a name that is not a string', { args: [5], onBehalfOf: 'load of 5' }]
  ])('refuses %s as denied and asks nobody', async (_what, change) => {
    const { answerer, router, replies } = setup()
    answerer.answer(named(change as Partial<CodeCall>))
    await settled()
    expect(router.callInternal).not.toHaveBeenCalled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: false, code: 'denied' }])
  })

  it.each([
    ['a handle main did not give', { provider: 'r9' }],
    ['the handle of an Ethereum node', { provider: 'h1' }],
    ['a name outside the namespace of the handle', { args: ['site.other'], onBehalfOf: 'load of site.other' }],
    ['the namespace itself', { args: ['.fixturens'], onBehalfOf: 'load of .fixturens' }],
    ['a name of another resolver\'s namespace', { args: ['bisq.eth'], onBehalfOf: 'load of bisq.eth' }]
  ])('refuses %s as invalid and asks nobody', async (_what, change) => {
    const { answerer, router, replies } = setup()
    answerer.answer(named(change as Partial<CodeCall>))
    await settled()
    expect(router.callInternal).not.toHaveBeenCalled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: false, code: 'invalid' }])
  })

  it('refuses the handle of a resolver for a read of an Ethereum node, and answers unavailable while the standards do not exist', async () => {
    const { answerer, router, replies } = setup()
    answerer.answer(call({ provider: 'r1' }))
    await settled()
    expect(router.callInternal).not.toHaveBeenCalled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: false, code: 'invalid' }])
    const later: Reply[] = []
    createCodeCallAnswerer({ router: () => undefined, providerOf: () => NODE_ID, resolverOf: (handle) => RESOLVERS[handle], handleOf: () => 'n0', hasGroup: () => false, reply: (message) => { later.push(message) } }).answer(named())
    expect(later).toEqual([{ type: 'code-reply', id: 1, ok: false, code: 'unavailable' }])
  })

  it('sends the code of a failure the host may be told, and never the words of any other', async () => {
    const { answerer, replies } = setup(async () => { throw Object.assign(new Error('boom: /home/person/secret'), { code: 'EPERM' }) })
    answerer.answer(named())
    await settled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: false, code: 'unavailable' }])
    expect(JSON.stringify(replies)).not.toContain('secret')
  })

  it('counts its calls against the same places as the calls to a node, and stops with the host', async () => {
    const seen: AbortSignal[] = []
    const { answerer, replies } = setup(async (...args) => await new Promise(() => { seen.push((args[4] as { signal: AbortSignal }).signal) }))
    for (let id = 1; id < OTHER_CALLS; id++) answerer.answer(named({ id }))
    answerer.answer(call({ id: 999 }))
    answerer.answer(named({ id: 1000 }))
    await settled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1000, ok: false, code: 'limit' }])
    answerer.hostGone()
    expect(seen.every((signal) => signal.aborted)).toBe(true)
  })

  it('stops a call the host gave up on, and answers a deadline it named as a timeout', async () => {
    const seen: AbortSignal[] = []
    const { answerer, replies } = setup(async (...args) => await new Promise((_resolve, reject) => {
      const signal = (args[4] as { signal: AbortSignal }).signal
      seen.push(signal)
      signal.addEventListener('abort', () => { reject(fail('closed', 'no longer wanted')) })
    }))
    answerer.answer(named({ id: 1, deadlineMs: 1_000 }))
    answerer.answer(named({ id: 2 }))
    answerer.cancel(2)
    await vi.advanceTimersByTimeAsync(1_001)
    expect(seen.map((signal) => signal.aborted)).toEqual([true, true])
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: false, code: 'timeout' }])
  })
})

describe('the page lane of the host\'s calls', () => {
  const inLane = (change: Partial<CodeCall> = {}): CodeCall => named({ lane: 'page', ...change })

  it('passes the lane on to the router for a call that names it, and nothing for any other', async () => {
    const { answerer, router } = setup()
    answerer.answer(inLane({ id: 1 }))
    answerer.answer(named({ id: 2 }))
    answerer.answer(call({ id: 3 }))
    await settled()
    const options = router.callInternal.mock.calls.map((args) => args[4] as Record<string, unknown>)
    expect(options.map((each) => each['lane'])).toEqual(['page', undefined, undefined])
    expect(options.map((each) => Object.keys(each).includes('lane'))).toEqual([true, false, false])
  })

  it('passes the tunnel on to the router for a call that names it, and nothing for any other', async () => {
    const { answerer, router } = setup()
    answerer.answer(named({ id: 1, route: 'nym' }))
    answerer.answer(named({ id: 2, route: 'socks5' }))
    answerer.answer(named({ id: 3 }))
    await settled()
    const options = router.callInternal.mock.calls.map((args) => args[4] as Record<string, unknown>)
    expect(options.map((each) => each['tunnel'])).toEqual(['nym', 'socks5', undefined])
    expect(options.map((each) => Object.keys(each).includes('tunnel'))).toEqual([true, true, false])
  })

  it('takes the places the other calls may not: a call in the lane is answered where the next other call is refused limit', async () => {
    const { answerer, router, replies } = setup(async () => await new Promise(() => {}))
    for (let id = 1; id <= OTHER_CALLS; id++) answerer.answer(named({ id }))
    answerer.answer(named({ id: 1000 }))
    answerer.answer(inLane({ id: 1001 }))
    await settled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1000, ok: false, code: 'limit' }])
    expect(router.callInternal).toHaveBeenCalledTimes(OTHER_CALLS + 1)
    expect(router.callInternal.mock.calls.at(-1)?.[4]).toMatchObject({ lane: 'page' })
  })

  it('holds at most 64 calls open in all, the lane\'s included', async () => {
    const { answerer, replies } = setup(async () => await new Promise(() => {}))
    for (let id = 1; id <= OTHER_CALLS; id++) answerer.answer(named({ id }))
    for (let id = 1; id <= PAGE_LANE_OPEN_ROOM; id++) answerer.answer(inLane({ id: 1000 + id }))
    answerer.answer(inLane({ id: 2000 }))
    await settled()
    expect(replies).toEqual([{ type: 'code-reply', id: 2000, ok: false, code: 'limit' }])
  })

  it('asks the same of a call in the lane as of any other: a party that is not the load of the name is denied', async () => {
    const { answerer, router, replies } = setup()
    answerer.answer(inLane({ onBehalfOf: 'load of another.fixturens' }))
    await settled()
    expect(router.callInternal).not.toHaveBeenCalled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: false, code: 'denied' }])
  })
})
