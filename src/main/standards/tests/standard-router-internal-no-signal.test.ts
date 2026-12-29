// A call the browser's own code makes of a function that declares no deadline, with nothing that can ever end it: it is given the longest a call may take, so a caller that
// forgets the signal of its flow is bounded and never holds a place among the calls in flight for good. A call that carries a signal keeps no deadline, and is ended by it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { USE_LIMITS } from '../../../contracts/index.js'
import { NO_DEADLINE } from '../../../standards/call-context.js'
import type { CallContext } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider, ProviderContext } from '../standard-router.js'

const NET = 'BTC_NET_0_1'
const WALLET = 'internal:payments'
const TRANSACTION = [new Uint8Array([1])]

/** The fixture module with `broadcastTransaction` an Account's function that declares no deadline; `getBlockHeight` keeps its own. */
function accountModule (): StandardModule {
  const module = moduleJson()
  module.functions.broadcastTransaction.effect = 'account'
  delete module.functions.broadcastTransaction.deadlineMs
  return module as StandardModule
}

/** A provider that never answers, and records what it was handed. */
function silent () {
  const state = { asked: 0, contexts: [] as ProviderContext[] }
  const provider: CodeProvider = {
    id: 'account',
    name: 'account',
    where: 'this computer',
    codes: [NET],
    call: async (_code, _fn, _args, context) => {
      state.asked++
      state.contexts.push(context)
      return await new Promise<unknown>(() => {})
    }
  }
  const router = createStandardRouter({ registry: createStandardRegistry([accountModule()]).asView(), providers: { providersFor: () => [provider], coreFor: () => [] }, now: Date.now })
  return { router, state }
}

/** How a call ended, as the code of its refusal, or 'pending' while it has not. */
function watch (call: Promise<unknown>): { readonly ended: () => string } {
  let how = 'pending'
  call.then(() => { how = 'resolved' }, (error: { code?: string }) => { how = error.code ?? 'error' })
  return { ended: () => how }
}

const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('an internal call of a function with no deadline and no signal', () => {
  it('ends `timeout` at the longest a call may take and frees its place, so sixteen of them never keep the code from the next', async () => {
    const { router, state } = silent()
    const calls = Array.from({ length: USE_LIMITS.inFlightPerCode }, () => watch(router.callInternal(WALLET, NET, 'broadcastTransaction', TRANSACTION, {})))
    await settle()
    expect(state.asked).toBe(USE_LIMITS.inFlightPerCode)
    await vi.advanceTimersByTimeAsync(USE_LIMITS.maxCallMs - 1)
    expect(calls.map((call) => call.ended())).toEqual(calls.map(() => 'pending'))
    await vi.advanceTimersByTimeAsync(2)
    expect(calls.map((call) => call.ended())).toEqual(calls.map(() => 'timeout'))
    await vi.advanceTimersByTimeAsync(USE_LIMITS.maxCallMs + 1)
    const next = watch(router.callInternal(WALLET, NET, 'broadcastTransaction', TRANSACTION, {}))
    await settle()
    expect(next.ended(), 'the places were freed').toBe('pending')
    expect(state.asked).toBe(USE_LIMITS.inFlightPerCode + 1)
  })

  it('is handed the deadline and a signal that fires at it, so a provider that waits is told to stop', async () => {
    const { router, state } = silent()
    const started = Date.now()
    watch(router.callInternal(WALLET, NET, 'broadcastTransaction', TRANSACTION, {}))
    await settle()
    expect(state.contexts[0]?.deadlineAt).toBe(started + USE_LIMITS.maxCallMs)
    await vi.advanceTimersByTimeAsync(USE_LIMITS.maxCallMs + 1)
    expect(state.contexts[0]?.signal.aborted).toBe(true)
  })

  it('made inside a call with no deadline is bounded the same way', async () => {
    const { router, state } = silent()
    const parent: CallContext = { caller: WALLET, depth: 1, deadlineAt: NO_DEADLINE }
    const call = watch(router.callInternal(WALLET, NET, 'broadcastTransaction', TRANSACTION, { parent }))
    await settle()
    expect(state.asked).toBe(1)
    await vi.advanceTimersByTimeAsync(USE_LIMITS.maxCallMs + 1)
    expect(call.ended()).toBe('timeout')
  })
})

describe('an internal call of a function with no deadline that carries a signal', () => {
  it('keeps no deadline, arms no timer, and ends when the signal does', async () => {
    const { router, state } = silent()
    const left = new AbortController()
    const call = watch(router.callInternal(WALLET, NET, 'broadcastTransaction', TRANSACTION, { signal: left.signal }))
    await settle()
    expect(state.contexts[0]?.deadlineAt).toBe(NO_DEADLINE)
    await vi.advanceTimersByTimeAsync(100 * USE_LIMITS.maxCallMs)
    expect(call.ended()).toBe('pending')
    left.abort()
    await settle()
    expect(call.ended()).toBe('closed')
  })

  it('made inside a call with no deadline has none either', async () => {
    const { router, state } = silent()
    const parent: CallContext = { caller: WALLET, depth: 1, deadlineAt: NO_DEADLINE }
    const left = new AbortController()
    const call = watch(router.callInternal(WALLET, NET, 'broadcastTransaction', TRANSACTION, { parent, signal: left.signal }))
    await settle()
    expect(state.contexts[0]?.deadlineAt).toBe(NO_DEADLINE)
    await vi.advanceTimersByTimeAsync(100 * USE_LIMITS.maxCallMs)
    expect(call.ended()).toBe('pending')
    left.abort()
  })
})

describe('an internal call of a function that has a deadline', () => {
  it('keeps its own, with a signal or without one', async () => {
    const { router, state } = silent()
    const started = Date.now()
    watch(router.callInternal(WALLET, NET, 'getBlockHeight', [], {}))
    watch(router.callInternal(WALLET, NET, 'getBlockHeight', [], { signal: new AbortController().signal }))
    await settle()
    expect(state.contexts.map((context) => context.deadlineAt)).toEqual([started + 10_000, started + 10_000])
  })
})
