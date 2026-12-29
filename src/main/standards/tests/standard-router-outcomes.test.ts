import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { OVERDUE, topLevel } from '../../../standards/call-context.js'
import type { ProviderOutcomes } from '../../../integrations/strikes.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { createStandardRouter, MIN_BUDGET_TO_STRIKE_MS } from '../standard-router.js'
import type { CodeProvider } from '../standard-router.js'

const NET = 'BTC_NET_0_1'
const SITE = 'https://bisq.eth'
const never = new AbortController().signal

function provider (id: string, answer: () => Promise<unknown>): CodeProvider {
  return { id, name: id, where: 'here', codes: [NET], call: async () => await answer() }
}

function build (providers: CodeProvider[], allow: (id: string) => boolean = () => true) {
  const seen: string[] = []
  const outcomes: ProviderOutcomes = { asked: allow, answered: (id) => { seen.push(`answered ${id}`) }, missed: (id) => { seen.push(`missed ${id}`) } }
  const router = createStandardRouter({
    registry: createStandardRegistry([moduleJson() as StandardModule]).asView(),
    providers: { providersFor: () => providers, coreFor: () => [] },
    now: Date.now,
    outcomes: () => outcomes
  })
  return { router, seen }
}

const call = (timeoutMs: number) => ({ ...topLevel(SITE, Date.now(), timeoutMs), code: NET, fn: 'getBlockHeight', args: [] as unknown[] })
const code = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('what the router tells of each provider it asks', () => {
  it('says a provider answered when its answer has the shape the standard defines', async () => {
    const { router, seen } = build([provider('good', async () => 7)])
    await router.forBroker.call(call(10_000), never)
    expect(seen).toEqual(['answered good'])
  })

  it('says a provider missed the deadline when the router gave up on it', async () => {
    const { router, seen } = build([provider('slow', () => new Promise(() => {}))])
    const settled = code(router.forBroker.call(call(5_000), never))
    await vi.advanceTimersByTimeAsync(5_001)
    expect(await settled).toBe('timeout')
    expect(seen).toEqual(['missed slow'])
  })

  it('says a provider missed the deadline when it gave up at the deadline with unavailable, which is what an adapter does when its own timer wins the race', async () => {
    const giveUp = provider('adapter', () => new Promise((_resolve, reject) => { setTimeout(() => { reject(fail('unavailable', 'gave up')) }, 5_000) }))
    const { router, seen } = build([giveUp])
    const settled = code(router.forBroker.call(call(5_000), never))
    await vi.advanceTimersByTimeAsync(5_001)
    expect(await settled).toBe('timeout')
    expect(seen).toEqual(['missed adapter'])
  })

  it('says a provider missed the deadline when the caller gave up on its silence before the deadline', async () => {
    const { router, seen } = build([provider('silent', () => new Promise(() => {}))])
    const caller = new AbortController()
    const settled = code(router.forBroker.call(call(120_000), caller.signal))
    await vi.advanceTimersByTimeAsync(32_000)
    caller.abort(OVERDUE)
    expect(await settled).toBe('timeout')
    expect(seen).toEqual(['missed silent'])
  })

  it('says nothing of a provider whose caller left', async () => {
    const { router, seen } = build([provider('slow', () => new Promise(() => {}))])
    const caller = new AbortController()
    const settled = code(router.forBroker.call(call(120_000), caller.signal))
    await vi.advanceTimersByTimeAsync(32_000)
    caller.abort()
    expect(await settled).toBe('closed')
    expect(seen).toEqual([])
  })

  it('says nothing of a provider that was unavailable, and asks the next', async () => {
    const { router, seen } = build([provider('down', async () => { throw fail('unavailable', 'x') }), provider('up', async () => 9)])
    await router.forBroker.call(call(10_000), never)
    expect(seen).toEqual(['answered up'])
  })

  it('says nothing of a provider that refused with timeout well before the deadline: a refusal is an answer, not a miss', async () => {
    const { router, seen } = build([provider('node', async () => { throw fail('timeout', 'the call took too long') })])
    expect(await code(router.forBroker.call(call(60_000), never))).toBe('timeout')
    expect(seen).toEqual([])
  })

  it('says nothing of a provider that said unavailable well before the deadline', async () => {
    const { router, seen } = build([provider('node', async () => { throw fail('unavailable', 'x') })])
    expect(await code(router.forBroker.call(call(60_000), never))).toBe('unavailable')
    expect(seen).toEqual([])
  })

  it('leaves out a provider the observer says not to ask, and asks the next', async () => {
    const { router, seen } = build([provider('trial', async () => 1), provider('other', async () => 2)], (id) => id !== 'trial')
    await expect(router.forBroker.call(call(10_000), never)).resolves.toBe(2)
    expect(seen).toEqual(['answered other'])
  })

  it('says nothing of a call the asker left: that is not the provider\'s fault', async () => {
    const { router, seen } = build([provider('slow', () => new Promise(() => {}))])
    const asker = new AbortController()
    const settled = code(router.forBroker.call(call(10_000), asker.signal))
    asker.abort()
    expect(await settled).toBe('closed')
    expect(seen).toEqual([])
  })

  it('does not blame a provider for a deadline too short to answer in', async () => {
    const { router, seen } = build([provider('slow', () => new Promise(() => {}))])
    const settled = code(router.forBroker.call(call(MIN_BUDGET_TO_STRIKE_MS - 1), never))
    await vi.advanceTimersByTimeAsync(MIN_BUDGET_TO_STRIKE_MS)
    expect(await settled).toBe('timeout')
    expect(seen).toEqual([])
  })

  it('works with no observer at all', async () => {
    const router = createStandardRouter({ registry: createStandardRegistry([moduleJson() as StandardModule]).asView(), providers: { providersFor: () => [provider('good', async () => 7)], coreFor: () => [] }, now: Date.now })
    await expect(router.forBroker.call(call(10_000), never)).resolves.toBe(7)
  })
})
