import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson, streamModuleJson } from '../../../standards/tests/module-fixture.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider } from '../standard-router.js'
import { paymentWalk } from '../who-pays.js'
import type { Billing } from '../who-pays.js'

const SITE = 'https://bisq.eth'
const NET = 'BTC_NET_0_1'
const never = new AbortController().signal

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the rule of who pays', () => {
  const plan = { billing: 'subscription' as const }
  const metered = { billing: 'per-request' as const }
  const free = { billing: 'none' as const }

  it('passes every provider until one the plan pays for has missed', () => {
    const walk = paymentWalk(() => false)
    expect([plan, metered, free, {}].map((provider) => walk.passes(provider))).toEqual([true, true, true, true])
  })

  it('stops passing a per-request provider after a plan provider missed, and nothing else', () => {
    const walk = paymentWalk(() => false)
    walk.missed(plan)
    expect(walk.passes(metered)).toBe(false)
    expect(walk.passes(plan)).toBe(true)
    expect(walk.passes(free)).toBe(true)
    expect(walk.passes({})).toBe(true)
  })

  it('passes a per-request provider when the person allowed it, whenever the setting is read', () => {
    let allowed = false
    const walk = paymentWalk(() => allowed)
    walk.missed(plan)
    expect(walk.passes(metered)).toBe(false)
    allowed = true
    expect(walk.passes(metered)).toBe(true)
  })

  it('is not moved by a miss of a provider that is not paid for by a plan', () => {
    const walk = paymentWalk(() => false)
    walk.missed(metered)
    walk.missed(free)
    walk.missed({})
    expect(walk.passes(metered)).toBe(true)
  })
})

function provider (id: string, billing: Billing | undefined, answer: () => unknown): CodeProvider & { asked: number } {
  const made = {
    id,
    name: id,
    where: 'this computer',
    codes: [NET],
    ...(billing === undefined ? {} : { billing }),
    asked: 0,
    async call () {
      made.asked += 1
      return answer() as never
    }
  }
  return made
}

const down = (): never => { throw fail('unavailable', 'out of plan usage') }

function build (module: unknown, providers: CodeProvider[], allowed: boolean | undefined) {
  const registry = createStandardRegistry([module as StandardModule])
  return createStandardRouter({
    registry: registry.asView(),
    providers: { providersFor: (code) => code === NET ? providers : [], coreFor: () => [] },
    now: Date.now,
    ...(allowed === undefined ? {} : { fallbackToPerRequest: () => allowed })
  })
}

const call = { ...topLevel(SITE, Date.now(), 10_000), code: NET, fn: 'getBlockHeight', args: [] as unknown[] }
const watch = { ...topLevel(SITE, Date.now(), 10_000), code: NET, fn: 'watchBlocks', args: [5] as unknown[] }

describe('a call through the router', () => {
  it('does not go from a plan to a provider paid per request, and ends unavailable', async () => {
    const plan = provider('plan', 'subscription', down)
    const metered = provider('metered', 'per-request', () => 7)
    await expect(build(moduleJson(), [plan, metered], undefined).call(call, never)).rejects.toMatchObject({ code: 'unavailable' })
    expect(metered.asked).toBe(0)
  })

  it('goes on to the next provider, paid some other way, in the person\'s order', async () => {
    const plan = provider('plan', 'subscription', down)
    const metered = provider('metered', 'per-request', () => 7)
    const local = provider('local', 'none', () => 9)
    await expect(build(moduleJson(), [plan, metered, local], false).call(call, never)).resolves.toBe(9)
    expect(metered.asked).toBe(0)
  })

  it('goes to a provider paid per request when the person turned that on', async () => {
    const plan = provider('plan', 'subscription', down)
    const metered = provider('metered', 'per-request', () => 7)
    await expect(build(moduleJson(), [plan, metered], true).call(call, never)).resolves.toBe(7)
  })

  it('asks a provider paid per request that comes first, whatever the setting', async () => {
    const metered = provider('metered', 'per-request', down)
    const plan = provider('plan', 'subscription', () => 7)
    await expect(build(moduleJson(), [metered, plan], false).call(call, never)).resolves.toBe(7)
    expect(metered.asked).toBe(1)
  })
})

describe('a stream through the router', () => {
  const streamOf = (value: number) => () => (async function * () { yield value; return { sent: 1 } })()

  it('does not go from a plan to a provider paid per request before the first item', async () => {
    const plan = provider('plan', 'subscription', down)
    const metered = provider('metered', 'per-request', streamOf(6))
    await expect(build(streamModuleJson(), [plan, metered], undefined).stream(watch, never)).rejects.toMatchObject({ code: 'unavailable' })
    expect(metered.asked).toBe(0)
  })

  it('goes on to a provider paid per request when the person turned that on', async () => {
    const plan = provider('plan', 'subscription', down)
    const metered = provider('metered', 'per-request', streamOf(6))
    const stream = await build(streamModuleJson(), [plan, metered], true).stream(watch, never)
    expect(await stream.next()).toEqual({ done: false, value: 6 })
  })
})
