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

  it('hands none for a call that has no sink, a page\'s call and a call made inside another', async () => {
    const only = recording()
    const router = routerOver(only)
    const sink = (): void => {}
    await router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { onBehalfOf: 'load of bisq.eth' })
    await router.call({ ...topLevel(SITE, Date.now(), 10_000), code: NET, fn: 'getBlockHeight', args: [] }, never)
    await router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { onBehalfOf: 'load of bisq.eth', progress: sink })
    await router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { parent: only.contexts[2] as ProviderContext, progress: sink })
    expect(only.contexts.map((context) => router.partiesOf(context)?.progress)).toEqual([undefined, undefined, sink, undefined])
  })
})
