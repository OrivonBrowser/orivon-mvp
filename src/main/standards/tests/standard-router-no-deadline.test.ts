// A function whose effect is `account` may declare no deadline: the browser then sets no time for the call. Here over a fixture module whose broadcast function is one.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { NO_DEADLINE, topLevel } from '../../../standards/call-context.js'
import type { ProviderOutcomes } from '../../../integrations/strikes.js'
import { USE_LIMITS } from '../../../contracts/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider, ProviderContext } from '../standard-router.js'

const NET = 'BTC_NET_0_1'
const SITE = 'https://bisq.eth'
const WALLET = 'internal:payments'
const TRANSACTION = [new Uint8Array([1, 2, 3])]
const EVER_LONG = 100 * USE_LIMITS.maxCallMs

/** The fixture module with `broadcastTransaction` an Account's function that declares no deadline; `getBlockHeight` keeps its own. */
function accountModule (): StandardModule {
  const module = moduleJson()
  module.functions.broadcastTransaction.effect = 'account'
  delete module.functions.broadcastTransaction.deadlineMs
  return module as StandardModule
}

/** A provider whose answer comes when the test says, and that records what it was handed. */
function waiting () {
  const state = { finish: (_value: unknown): void => {}, fail: (_error: unknown): void => {}, contexts: [] as ProviderContext[], asked: 0 }
  const provider: CodeProvider = {
    id: 'account',
    name: 'account',
    where: 'this computer',
    codes: [NET],
    call: async (_code, _fn, _args, context) => {
      state.asked++
      state.contexts.push(context)
      return await new Promise<unknown>((resolve, reject) => { state.finish = resolve; state.fail = reject })
    }
  }
  return { provider, state }
}

function build (provider: CodeProvider, missed: string[] = []) {
  const outcomes: ProviderOutcomes = { asked: () => true, answered: () => {}, missed: (id) => { missed.push(id) } }
  return createStandardRouter({
    registry: createStandardRegistry([accountModule()]).asView(),
    providers: { providersFor: () => [provider], coreFor: () => [] },
    now: Date.now,
    outcomes: () => outcomes,
    // An Account's function is confirmed by the person before any provider is asked.
    confirmEach: () => async () => 'go'
  })
}

const broadcast = (deadlineMs: number | undefined = undefined) => ({ ...topLevel(SITE, Date.now(), deadlineMs), code: NET, fn: 'broadcastTransaction', args: TRANSACTION as unknown[] })
const never = new AbortController().signal
const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }
const codeOf = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('a call of a function that declares no deadline', () => {
  it('is not ended at the longest a call may take, nor at any later time, and arms no timer', async () => {
    const { provider, state } = waiting()
    const missed: string[] = []
    const router = build(provider, missed)
    const answered = router.forBroker.call(broadcast(), never)
    await settle()
    expect(state.asked).toBe(1)
    await vi.advanceTimersByTimeAsync(EVER_LONG)
    expect(vi.getTimerCount(), 'nothing is armed for it, so nothing can end it').toBe(0)
    state.finish('0xhash')
    expect(await answered).toBe('0xhash')
    expect(missed).toEqual([])
  })

  it('hands the provider no deadline, and a signal that fires only when the answer is no longer wanted', async () => {
    const { provider, state } = waiting()
    const router = build(provider)
    const leaving = new AbortController()
    const answered = codeOf(router.forBroker.call(broadcast(), leaving.signal))
    await settle()
    await vi.advanceTimersByTimeAsync(EVER_LONG)
    expect(state.contexts[0]?.deadlineAt).toBe(NO_DEADLINE)
    expect(state.contexts[0]?.signal.aborted).toBe(false)
    leaving.abort()
    expect(await answered).toBe('closed')
    expect(state.contexts[0]?.signal.aborted, 'the provider is told the asker left').toBe(true)
  })

  it('is ended by the Account\'s own refusal, whatever it says, and never counts as a miss of the deadline', async () => {
    const { provider, state } = waiting()
    const missed: string[] = []
    const router = build(provider, missed)
    const answered = codeOf(router.forBroker.call(broadcast(), never))
    await settle()
    await vi.advanceTimersByTimeAsync(EVER_LONG)
    state.fail(fail('timeout', 'the device did not answer'))
    expect(await answered).toBe('timeout')
    expect(missed, 'the Account ran out of time by its own logic, not ours').toEqual([])
  })

  it('counts the failure of a provider that gave up long after as no miss, whichever code it wore', async () => {
    const { provider, state } = waiting()
    const missed: string[] = []
    const router = build(provider, missed)
    const answered = codeOf(router.forBroker.call(broadcast(), never))
    await settle()
    await vi.advanceTimersByTimeAsync(EVER_LONG)
    state.fail(fail('unavailable', 'gave up'))
    expect(await answered).toBe('unavailable')
    expect(missed).toEqual([])
  })

  it('keeps the deadline of a function that declares one, as a call a page made always did', async () => {
    const { provider } = waiting()
    const missed: string[] = []
    const router = build(provider, missed)
    const answered = codeOf(router.forBroker.call({ ...topLevel(SITE, Date.now(), 10_000), code: NET, fn: 'getBlockHeight', args: [] }, never))
    await vi.advanceTimersByTimeAsync(10_001)
    expect(await answered).toBe('timeout')
    expect(missed).toEqual(['account'])
  })
})

describe('a call made inside another', () => {
  type Inner = ReadonlyArray<{ readonly fn: string, readonly args: readonly unknown[] }>

  /** A provider that, asked for a function named in `plan` by a page, makes the calls listed there of the browser's own inside it; it records the deadline each call is handed. */
  function nesting (plan: Readonly<Record<string, Inner>>) {
    const seen: Array<{ readonly fn: string, readonly deadlineAt: number }> = []
    const held: { router?: ReturnType<typeof build> } = {}
    const provider: CodeProvider = {
      id: 'nesting',
      name: 'nesting',
      where: 'this computer',
      codes: [NET],
      call: async (_code, fn, _args, context) => {
        seen.push({ fn, deadlineAt: context.deadlineAt })
        for (const call of context.depth === 1 ? plan[fn] ?? [] : []) await held.router?.callInternal(WALLET, NET, call.fn, call.args, { parent: context, signal: context.signal })
        return fn === 'getBlockHeight' ? 7 : '0xhash'
      }
    }
    held.router = build(provider)
    return { router: held.router, seen }
  }

  it('under a call with no deadline is given its own function\'s deadline when it has one', async () => {
    const { router, seen } = nesting({ broadcastTransaction: [{ fn: 'getBlockHeight', args: [] }] })
    await vi.advanceTimersByTimeAsync(5_000)
    const started = Date.now()
    expect(await router.forBroker.call(broadcast(), never)).toBe('0xhash')
    expect(seen).toEqual([{ fn: 'broadcastTransaction', deadlineAt: NO_DEADLINE }, { fn: 'getBlockHeight', deadlineAt: started + 10_000 }])
  })

  it('under a call with no deadline has none either when its own function declares none', async () => {
    const { router, seen } = nesting({ broadcastTransaction: [{ fn: 'broadcastTransaction', args: TRANSACTION }] })
    expect(await router.forBroker.call(broadcast(), never)).toBe('0xhash')
    expect(seen.map((one) => one.deadlineAt)).toEqual([NO_DEADLINE, NO_DEADLINE])
  })

  it('under a call that has a deadline is bounded by what is left of it, when its own function declares none', async () => {
    const { router, seen } = nesting({ getBlockHeight: [{ fn: 'broadcastTransaction', args: TRANSACTION }] })
    const started = Date.now()
    expect(await router.forBroker.call({ ...topLevel(SITE, started, 10_000), code: NET, fn: 'getBlockHeight', args: [] }, never)).toBe(7)
    expect(seen.map((one) => one.deadlineAt)).toEqual([started + 10_000, started + 10_000 - 250])
  })
})

describe('the place a call of a function with no deadline holds among the calls in flight', () => {
  it('is kept while the asker waits however long, and freed one longest call after the asker left for a provider that ignores it', async () => {
    const { provider } = waiting()
    const router = build(provider)
    const ended: Promise<void>[] = []
    const left = new AbortController()
    const answered = codeOf(router.callInternal(WALLET, NET, 'broadcastTransaction', TRANSACTION, { signal: left.signal, onWork: (over) => { ended.push(over) } }))
    await settle()
    let over = false
    void ended[0]?.then(() => { over = true })
    await vi.advanceTimersByTimeAsync(EVER_LONG)
    expect(over, 'nothing frees the place while the asker waits').toBe(false)
    left.abort()
    expect(await answered).toBe('closed')
    await vi.advanceTimersByTimeAsync(USE_LIMITS.maxCallMs - 1)
    expect(over).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(over, 'a provider that ignores the asker leaving cannot keep the place for ever').toBe(true)
  })
})
