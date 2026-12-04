import { describe, expect, it, vi } from 'vitest'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import type { ProviderOutcomes } from '../../../integrations/strikes.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider, ProviderContext } from '../standard-router.js'

const SITE = 'https://bisq.eth'
const NET = 'BTC_NET_0_1'
const never = new AbortController().signal

/** A provider that answers `height`, calling `prove` with each of `marks` first. */
function provider (id: string, height: number, ...marks: Array<readonly [unknown?]>): CodeProvider {
  return { id, name: id, where: 'this computer', codes: [NET], async call (_code, _fn, _args, context) { for (const mark of marks) (context.prove as (block?: unknown) => void)(...mark); return height } }
}

function routerOver (providers: readonly CodeProvider[], outcomes?: ProviderOutcomes) {
  const registry = createStandardRegistry([moduleJson() as StandardModule])
  return createStandardRouter({ registry: registry.asView(), providers: { providersFor: (code) => code === NET ? providers : [], coreFor: () => [] }, now: Date.now, ...(outcomes === undefined ? {} : { outcomes: () => outcomes }) })
}

const call = (proof?: 'with' | 'only') => ({ caller: SITE, depth: 1, deadlineAt: Date.now() + 10_000, code: NET, fn: 'getBlockHeight', args: [] as unknown[], ...(proof === undefined ? {} : { proof }) })

describe('a provider saying its answer is proven, as the router carries it', () => {
  it('answers a caller that did not ask with the value alone, whatever the provider said', async () => {
    const router = routerOver([provider('node', 812, [19_000_000])])
    await expect(router.forBroker.call(call(), never)).resolves.toBe(812)
  })

  it('hands one that asked with `with` the value, whether it is proven, and the block the provider named', async () => {
    const router = routerOver([provider('node', 812, [19_000_000])])
    await expect(router.forBroker.call(call('with'), never)).resolves.toEqual({ value: 812, proven: true, block: 19_000_000 })
  })

  it('says unproven for a provider that said nothing, and proven with no block for one that named none', async () => {
    await expect(routerOver([provider('node', 5)]).forBroker.call(call('with'), never)).resolves.toEqual({ value: 5, proven: false })
    await expect(routerOver([provider('node', 5, [])]).forBroker.call(call('with'), never)).resolves.toEqual({ value: 5, proven: true })
  })

  it('drops a block that is no whole number from 0 to 9007199254740991, leaving the answer unproven', async () => {
    for (const block of [1.5, -1, Number.NaN, Infinity, '7', 2 ** 53, {}, null]) {
      await expect(routerOver([provider('node', 5, [block])]).forBroker.call(call('with'), never), String(block)).resolves.toEqual({ value: 5, proven: false })
    }
    await expect(routerOver([provider('node', 5, [0])]).forBroker.call(call('with'), never)).resolves.toEqual({ value: 5, proven: true, block: 0 })
    await expect(routerOver([provider('node', 5, [Number.MAX_SAFE_INTEGER])]).forBroker.call(call('with'), never)).resolves.toEqual({ value: 5, proven: true, block: Number.MAX_SAFE_INTEGER })
  })

  it('keeps the mark once heard and lets a later call replace the block', async () => {
    const router = routerOver([provider('node', 5, [10], [11], [Number.NaN])])
    await expect(router.forBroker.call(call('with'), never)).resolves.toEqual({ value: 5, proven: true, block: 11 })
  })

  it('starts each call unproven', async () => {
    let first = true
    const only: CodeProvider = { id: 'node', name: 'node', where: 'here', codes: [NET], async call (_c, _f, _a, context) { if (first) context.prove?.(1); first = false; return 5 } }
    const router = routerOver([only])
    await expect(router.forBroker.call(call('with'), never)).resolves.toMatchObject({ proven: true })
    await expect(router.forBroker.call(call('with'), never)).resolves.toEqual({ value: 5, proven: false })
  })

  it('drops a mark that comes after the call ended', async () => {
    const stashed: ProviderContext[] = []
    const only: CodeProvider = { id: 'node', name: 'node', where: 'here', codes: [NET], async call (_c, _f, _a, context) { stashed.push(context); return 5 } }
    const router = routerOver([only])
    await expect(router.forBroker.call(call('with'), never)).resolves.toEqual({ value: 5, proven: false })
    stashed[0]?.prove?.(3)
    await expect(router.forBroker.call(call('with'), never)).resolves.toEqual({ value: 5, proven: false })
  })

  it('walks past a provider that is not proven with `only`, counting it as no failure of that provider', async () => {
    const outcomes = { asked: vi.fn(() => true), answered: vi.fn(), missed: vi.fn() }
    const router = routerOver([provider('first', 1), provider('second', 2, [40])], outcomes)
    await expect(router.forBroker.call(call('only'), never)).resolves.toEqual({ value: 2, proven: true, block: 40 })
    expect(outcomes.missed).not.toHaveBeenCalled()
    expect(outcomes.answered.mock.calls).toEqual([['second']])
  })

  it('ends `unavailable` with `only` when no provider answers proven', async () => {
    const router = routerOver([provider('first', 1), provider('second', 2)])
    await expect(router.forBroker.call(call('only'), never)).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('answers the same call with `with` from the first provider, unproven', async () => {
    const router = routerOver([provider('first', 1), provider('second', 2, [40])])
    await expect(router.forBroker.call(call('with'), never)).resolves.toEqual({ value: 1, proven: false })
  })

  it('refuses a function that streams its result `invalid` for a call that asked for proof', async () => {
    const registry = createStandardRegistry([streamingModule()])
    const only: CodeProvider = { id: 'node', name: 'node', where: 'here', codes: [NET], async call () { throw new Error('never asked') } }
    const router = createStandardRouter({ registry: registry.asView(), providers: { providersFor: () => [only], coreFor: () => [] }, now: Date.now })
    await expect(router.forBroker.stream({ ...call('with'), fn: 'watchHeight' }, never)).rejects.toMatchObject({ code: 'invalid' })
    await expect(router.forBroker.stream({ ...call('only'), fn: 'watchHeight' }, never)).rejects.toMatchObject({ code: 'invalid' })
  })
})

function streamingModule (): StandardModule {
  const json = moduleJson()
  json.functions.watchHeight = { group: 'read', args: [], result: { kind: 'stream', item: { kind: 'integer', min: 0, max: 100000000 }, final: { kind: 'integer', min: 0, max: 100000000 } }, deadlineMs: 10000, effect: 'network' }
  return json as StandardModule
}

describe('what a provider is told of the proof a caller asked for', () => {
  /** A provider that records the proof its context carried. */
  function recording (): CodeProvider & { proofs: Array<string | undefined> } {
    const proofs: Array<string | undefined> = []
    return { id: 'node', name: 'node', where: 'this computer', codes: [NET], proofs, async call (_code, _fn, _args, context) { proofs.push(context.proof); context.prove?.(); return 1 } }
  }

  it('is the proof the caller asked for, and nothing for a caller that asked none', async () => {
    const node = recording()
    const router = routerOver([node])
    await router.forBroker.call(call('with'), never)
    await router.forBroker.call(call('only'), never)
    await router.forBroker.call(call(), never)
    expect(node.proofs).toEqual(['with', 'only', undefined])
  })

  it('is never handed to a provider for a call that streams or a call the browser makes itself', async () => {
    const node = recording()
    const router = routerOver([node])
    await router.callInternal('internal:verifier', NET, 'getBlockHeight', [], {})
    expect(node.proofs).toEqual([undefined])
  })
})
