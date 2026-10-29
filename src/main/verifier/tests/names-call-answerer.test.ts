// Main answers the verifier host's calls to an installed name resolver, treating the host as one that may lie: only a handle it was given, only a name of
// that handle's namespace, only a load of that very name, a bounded deadline and a bounded number of calls open. The resolver asked is the only one asked.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_NAMES_CALL_MS } from '../../../protocols/verifier-host/protocol.js'
import type { ToHost } from '../../../protocols/verifier-host/protocol.js'
import { MAX_OPEN_NAMES_CALLS, createNamesCallAnswerer } from '../names-call-answerer.js'
import type { NamesCall, NamesRoute } from '../names-call-answerer.js'

type Reply = Extract<ToHost, { type: 'names-reply' }>

const ROUTES: Record<string, NamesRoute> = {
  r1: { provider: 'integration:https://fixture.example#names', namespace: '.fixturens' },
  r2: { provider: 'integration:https://other.example#names', namespace: '.eth' }
}
const call = (fields: Partial<NamesCall> = {}): NamesCall => ({ id: 1, name: 'site.fixturens', deadlineMs: 5000, onBehalfOf: 'load of site.fixturens', provider: 'r1', ...fields })

interface Open { readonly resolve: (value: unknown) => void, readonly reject: (error: unknown) => void, readonly signal: AbortSignal }

function harness (router: boolean = true): { readonly replies: Reply[], readonly opened: Open[], readonly callInternal: ReturnType<typeof vi.fn>, readonly answerer: ReturnType<typeof createNamesCallAnswerer> } {
  const replies: Reply[] = []
  const opened: Open[] = []
  const callInternal = vi.fn(async (_principal: string, _code: string, _fn: string, _args: readonly unknown[], options: { signal?: AbortSignal }) => await new Promise<unknown>((resolve, reject) => { opened.push({ resolve, reject, signal: options.signal as AbortSignal }) }))
  const answerer = createNamesCallAnswerer({ router: () => router ? { callInternal } as never : undefined, routeOf: (handle) => ROUTES[handle], reply: (message) => replies.push(message) })
  return { replies, opened, callInternal, answerer }
}

const settle = async (): Promise<void> => { for (let tick = 0; tick < 10; tick++) await Promise.resolve() }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('a call of the verifier host to an installed name resolver', () => {
  it('is made through the standards as the verifier, pinned to the resolver of the handle, for the load it serves', async () => {
    const { answerer, callInternal, opened, replies } = harness()
    answerer.answer(call())
    expect(callInternal).toHaveBeenCalledWith('internal:verifier', 'NAMES_0_1', 'resolve', ['site.fixturens'], { onBehalfOf: 'load of site.fixturens', provider: 'integration:https://fixture.example#names', signal: expect.any(AbortSignal) })
    opened[0]?.resolve({ ownerDefault: null, records: [] })
    await settle()
    expect(replies).toEqual([{ type: 'names-reply', id: 1, ok: true, value: { ownerDefault: null, records: [] } }])
  })

  it('is pinned to the resolver of the handle for a .eth name too, so the built-in names provider is never walked', () => {
    const { answerer, callInternal } = harness()
    answerer.answer(call({ provider: 'r2', name: 'bisq.eth', onBehalfOf: 'load of bisq.eth' }))
    expect(callInternal).toHaveBeenCalledWith('internal:verifier', 'NAMES_0_1', 'resolve', ['bisq.eth'], expect.objectContaining({ provider: 'integration:https://other.example#names' }))
  })

  it('is answered with the code of a failure the host may be told, and with unavailable for any other', async () => {
    const { answerer, opened, replies } = harness()
    answerer.answer(call({ id: 1 }))
    answerer.answer(call({ id: 2 }))
    opened[0]?.reject(Object.assign(new Error('x'), { code: 'denied' }))
    opened[1]?.reject(Object.assign(new Error('boom: /home/person/secret'), { code: 'EPERM' }))
    await settle()
    expect(replies).toEqual([{ type: 'names-reply', id: 1, ok: false, code: 'denied' }, { type: 'names-reply', id: 2, ok: false, code: 'unavailable' }])
    expect(JSON.stringify(replies)).not.toContain('secret')
  })

  it.each([
    ['a party that is not the load of that name', { onBehalfOf: 'load of other.fixturens' }, 'denied'],
    ['a party that is a page', { onBehalfOf: 'the page at https://evil.example' }, 'denied'],
    ['a deadline past the longest', { deadlineMs: MAX_NAMES_CALL_MS + 1 }, 'denied'],
    ['a handle main did not give', { provider: 'r9' }, 'invalid'],
    ['a name outside the namespace of the handle', { name: 'site.other', onBehalfOf: 'load of site.other' }, 'invalid'],
    ['the namespace itself', { name: '.fixturens', onBehalfOf: 'load of .fixturens' }, 'invalid'],
    ['a name of another resolver\'s namespace', { name: 'bisq.eth', onBehalfOf: 'load of bisq.eth' }, 'invalid']
  ] as const)('is refused for %s, and nothing is asked', async (_what, fields, code) => {
    const { answerer, callInternal, replies } = harness()
    answerer.answer(call(fields))
    expect(callInternal).not.toHaveBeenCalled()
    expect(replies).toEqual([{ type: 'names-reply', id: 1, ok: false, code }])
  })

  it('is answered unavailable while the standards do not exist', () => {
    const { answerer, replies } = harness(false)
    answerer.answer(call())
    expect(replies).toEqual([{ type: 'names-reply', id: 1, ok: false, code: 'unavailable' }])
  })

  it('is limited to a number open at once, and a place frees as one is answered', async () => {
    const { answerer, opened, replies } = harness()
    for (let id = 1; id <= MAX_OPEN_NAMES_CALLS; id++) answerer.answer(call({ id }))
    answerer.answer(call({ id: 1000 }))
    expect(replies).toEqual([{ type: 'names-reply', id: 1000, ok: false, code: 'limit' }])
    opened[0]?.resolve(null)
    await settle()
    answerer.answer(call({ id: 1001 }))
    expect(opened).toHaveLength(MAX_OPEN_NAMES_CALLS + 1)
  })

  it('answers a second call under an id still open with nothing, so the first is not settled by it', () => {
    const { answerer, callInternal, replies } = harness()
    answerer.answer(call({ id: 7 }))
    answerer.answer(call({ id: 7, name: 'other.fixturens', onBehalfOf: 'load of other.fixturens' }))
    expect(callInternal).toHaveBeenCalledTimes(1)
    expect(replies).toEqual([])
  })

  it('is stopped at its deadline and answered as a timeout, with the call told to stop', async () => {
    const { answerer, opened, replies } = harness()
    answerer.answer(call({ deadlineMs: 1000 }))
    await vi.advanceTimersByTimeAsync(1001)
    expect(opened[0]?.signal.aborted).toBe(true)
    opened[0]?.reject(new Error('aborted'))
    await settle()
    expect(replies).toEqual([{ type: 'names-reply', id: 1, ok: false, code: 'timeout' }])
  })

  it('is stopped, and not answered, when the host cancels it', async () => {
    const { answerer, opened, replies } = harness()
    answerer.answer(call())
    answerer.cancel(1)
    expect(opened[0]?.signal.aborted).toBe(true)
    opened[0]?.resolve({ ownerDefault: null, records: [] })
    await settle()
    expect(replies).toEqual([])
    answerer.cancel(99)
  })

  it('is stopped, and not answered, when the host process is gone', async () => {
    const { answerer, opened, replies } = harness()
    answerer.answer(call({ id: 1 }))
    answerer.answer(call({ id: 2 }))
    answerer.hostGone()
    expect(opened.map((open) => open.signal.aborted)).toEqual([true, true])
    opened[0]?.reject(new Error('aborted'))
    await settle()
    expect(replies).toEqual([])
  })
})
