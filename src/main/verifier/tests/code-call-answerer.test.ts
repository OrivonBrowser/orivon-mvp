import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import type { ToHost } from '../../../protocols/verifier-host/protocol.js'
import { createCodeCallAnswerer, MAX_OPEN_CODE_CALLS } from '../code-call-answerer.js'
import type { CodeCall } from '../code-call-answerer.js'

const NODE_ID = 'https://nodes.example#node'

const call = (change: Partial<CodeCall> = {}): CodeCall => ({ id: 1, code: 'ETH_NET_0_1_READONLY', fn: 'getBlock', args: ['latest'], deadlineMs: 20_000, onBehalfOf: 'load of vitalik.eth', provider: 'h1', ...change })

type Reply = Extract<ToHost, { type: 'code-reply' }>

function setup (callInternal: (...args: unknown[]) => Promise<unknown> = async () => ({ number: 5 })) {
  const replies: Reply[] = []
  const router = { callInternal: vi.fn(callInternal) }
  const answerer = createCodeCallAnswerer({
    router: () => router as never,
    providerOf: (handle) => handle === 'h1' ? NODE_ID : handle === 'hb' ? 'builtin-ethereum' : undefined,
    reply: (message) => { replies.push(message) }
  })
  return { answerer, router, replies }
}

const settled = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }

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

  it('never lets the router walk on to another node: the call names exactly one provider', async () => {
    const { answerer, router } = setup()
    answerer.answer(call())
    await settled()
    const options = router.callInternal.mock.calls[0]?.[4] as { provider?: string }
    expect(options.provider).toBe(NODE_ID)
  })

  it.each([
    ['a handle main did not give', { provider: 'zz' }],
    ['the light client, whose handle is not one', { provider: 'hb' }]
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
    const answerer = createCodeCallAnswerer({ router: () => undefined, providerOf: () => NODE_ID, reply: (message) => { replies.push(message) } })
    answerer.answer(call())
    await settled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: false, code: 'unavailable' }])
  })

  it('holds at most 64 calls open, and answers the next limit', async () => {
    const { answerer, replies } = setup(async () => await new Promise(() => {}))
    for (let id = 1; id <= MAX_OPEN_CODE_CALLS; id++) answerer.answer(call({ id }))
    answerer.answer(call({ id: 1000 }))
    await settled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1000, ok: false, code: 'limit' }])
  })

  it('frees a place when a call ends', async () => {
    const finishers: Array<() => void> = []
    const { answerer, replies, router } = setup(async () => await new Promise((resolve) => { finishers.push(() => { resolve(1) }) }))
    for (let id = 1; id <= MAX_OPEN_CODE_CALLS; id++) answerer.answer(call({ id }))
    finishers[0]?.()
    await settled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: true, value: 1 }])
    answerer.answer(call({ id: 1000 }))
    await settled()
    expect(router.callInternal).toHaveBeenCalledTimes(MAX_OPEN_CODE_CALLS + 1)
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
