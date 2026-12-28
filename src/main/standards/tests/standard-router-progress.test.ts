import { describe, expect, it } from 'vitest'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { topLevel } from '../../../standards/call-context.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider, ProviderContext } from '../standard-router.js'

const SITE = 'https://bisq.eth'
const NET = 'BTC_NET_0_1'
const never = new AbortController().signal

function recording (): CodeProvider & { contexts: ProviderContext[] } {
  const contexts: ProviderContext[] = []
  return { id: 'only', name: 'only', where: 'this computer', codes: [NET], contexts, async call (_code, _fn, _args, ctx) { contexts.push(ctx); return 7 } }
}

function routerOver (only: CodeProvider) {
  const registry = createStandardRegistry([moduleJson() as StandardModule])
  return createStandardRouter({ registry: registry.asView(), providers: { providersFor: (code) => code === NET ? [only] : [], coreFor: () => [] }, now: Date.now })
}

describe('where the lines of the provider that answers a call go', () => {
  it('hands the sink of an internal call to the browser\'s own providers that ask whom the call serves', async () => {
    const only = recording()
    const router = routerOver(only)
    const lines: string[] = []
    await router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { onBehalfOf: 'load of bisq.eth', progress: (detail) => { lines.push(detail) } })
    const parties = router.partiesOf(only.contexts[0] as ProviderContext)
    parties?.progress?.('3 of 5 chunks')
    expect(lines).toEqual(['3 of 5 chunks'])
    expect(parties).toMatchObject({ caller: 'internal:verifier', onBehalfOf: 'load of bisq.eth', internal: true })
  })

  it('hands none for a call that has no sink and for a page\'s call', async () => {
    const only = recording()
    const router = routerOver(only)
    const sink = (): void => {}
    await router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { onBehalfOf: 'load of bisq.eth' })
    await router.call({ ...topLevel(SITE, Date.now(), 10_000), code: NET, fn: 'getBlockHeight', args: [] }, never)
    await router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { onBehalfOf: 'load of bisq.eth', progress: sink })
    expect(only.contexts.map((context) => router.partiesOf(context)?.progress)).toEqual([undefined, undefined, sink])
  })
})

describe('the lines of a provider that answers a call made inside the call a step is served by', () => {
  /** Providers by name; each is asked in turn and may make a call inside its own through `parent`. */
  function chain (names: readonly string[]) {
    const contexts: Record<string, ProviderContext> = {}
    const providers = names.map((name, depth): CodeProvider => ({
      id: name, name, where: 'this computer', codes: [NET],
      async call (_code, _fn, _args, ctx) {
        contexts[name] = ctx
        const next = names[depth + 1]
        if (next !== undefined) await router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { parent: ctx, provider: next })
        return 7
      }
    }))
    const registry = createStandardRegistry([moduleJson() as StandardModule])
    const router = createStandardRouter({ registry: registry.asView(), providers: { providersFor: (code) => code === NET ? providers : [], coreFor: () => [] }, now: Date.now })
    return { router, contexts, first: names[0] as string }
  }

  it('shows them on the step of the first call, under the nested provider\'s own name, never the outer one\'s and never with a fraction', async () => {
    const { router, contexts, first } = chain(['Outer row', 'Helios'])
    const lines: Array<readonly [string, number | undefined]> = []
    await router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { onBehalfOf: 'load of bisq.eth', provider: first, progress: (detail, fraction) => { lines.push([detail, fraction]) } })
    router.partiesOf(contexts['Outer row'] as ProviderContext)?.progress?.('reading the record', 0.2)
    router.partiesOf(contexts['Helios'] as ProviderContext)?.progress?.('syncing with the Ethereum network', 0.9)
    expect(lines).toEqual([['reading the record', 0.2], ['Helios: syncing with the Ethereum network', undefined]])
  })

  it('does so at any depth: each provider is named for itself, and the chain\'s step is the one the first call was given', async () => {
    const { router, contexts, first } = chain(['One', 'Two', 'Three'])
    const lines: string[] = []
    await router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { onBehalfOf: 'load of bisq.eth', provider: first, progress: (detail) => { lines.push(detail) } })
    router.partiesOf(contexts['Two'] as ProviderContext)?.progress?.('asking')
    router.partiesOf(contexts['Three'] as ProviderContext)?.progress?.('waiting for a block')
    expect(lines).toEqual(['Two: asking', 'Three: waiting for a block'])
    // What a provider that calls inside its own carries on is the chain's sink as it is, so the name is added once, whoever calls.
    const serves = (name: string): ((detail: string) => void) | undefined => router.partiesOf(contexts[name] as ProviderContext)?.lines
    expect(serves('One')).toBe(serves('Three'))
  })

  it('cuts a name and a line together to one line of at most 100 characters, and hears a provider whose name is no text never', async () => {
    const { router, contexts, first } = chain(['Outer', 'N'.repeat(80)])
    const lines: string[] = []
    await router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { provider: first, progress: (detail) => { lines.push(detail) } })
    router.partiesOf(contexts['N'.repeat(80)] as ProviderContext)?.progress?.('x'.repeat(300))
    expect(lines).toHaveLength(1)
    expect(lines[0]?.length).toBeLessThanOrEqual(100)
    expect(lines[0]?.startsWith(`${'N'.repeat(31)}\u2026: xxx`)).toBe(true)
    const blank = chain(['Outer', '\u202e  '])
    const heard: string[] = []
    await blank.router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { provider: blank.first, progress: (detail) => { heard.push(detail) } })
    blank.router.partiesOf(blank.contexts['\u202e  '] as ProviderContext)?.progress?.('who am I')
    expect(heard).toEqual([])
  })

  it('hands none to a nested call of a chain that serves no step', async () => {
    const { router, contexts, first } = chain(['Outer', 'Inner'])
    await router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { onBehalfOf: 'load of bisq.eth', provider: first })
    expect(router.partiesOf(contexts['Inner'] as ProviderContext)?.progress).toBeUndefined()
  })
})
