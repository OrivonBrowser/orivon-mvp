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

/** One provider that records the context of each call it is handed. */
function recording (): CodeProvider & { contexts: ProviderContext[] } {
  const contexts: ProviderContext[] = []
  return {
    id: 'only',
    name: 'only',
    where: 'this computer',
    codes: [NET],
    contexts,
    async call (_code, _fn, _args, ctx) {
      contexts.push(ctx)
      return 7
    }
  }
}

function routerOver (only: CodeProvider) {
  const registry = createStandardRegistry([moduleJson() as StandardModule])
  return createStandardRouter({ registry: registry.asView(), providers: { providersFor: (code) => code === NET ? [only] : [], coreFor: () => [] }, now: Date.now })
}

describe('what a provider can learn of the door a call came through', () => {
  it('says a call came through the internal door and no other, whatever its caller is named', async () => {
    const only = recording()
    const router = routerOver(only)
    await router.call({ ...topLevel('internal:payments', Date.now(), 10_000), code: NET, fn: 'getBlockHeight', args: [] }, never)
    await router.callInternal('internal:payments', NET, 'getBlockHeight', [], {})
    expect(router.partiesOf(only.contexts[0] as ProviderContext)).toEqual({ caller: 'internal:payments' })
    expect(router.partiesOf(only.contexts[1] as ProviderContext)).toEqual({ caller: 'internal:payments', internal: true })
  })

  it('hands the tab an internal call serves to the providers that ask whom it serves', async () => {
    const only = recording()
    const router = routerOver(only)
    await router.callInternal('internal:payments', NET, 'getBlockHeight', [], { onBehalfOf: SITE, sender: 12 })
    expect(router.partiesOf(only.contexts[0] as ProviderContext)).toEqual({ caller: 'internal:payments', onBehalfOf: SITE, sender: 12, internal: true })
  })

  it('marks work no tab caused, for the providers that ask the person over the wallet\'s own page', async () => {
    const only = recording()
    const router = routerOver(only)
    await router.callInternal('internal:payments', NET, 'getBlockHeight', [], { onBehalfOf: SITE, background: true })
    expect(router.partiesOf(only.contexts[0] as ProviderContext)).toEqual({ caller: 'internal:payments', onBehalfOf: SITE, background: true, internal: true })
  })

  it('does not mark a call background when a tab caused it', async () => {
    const only = recording()
    const router = routerOver(only)
    await router.callInternal('internal:payments', NET, 'getBlockHeight', [], { onBehalfOf: SITE, sender: 4, background: true })
    expect(router.partiesOf(only.contexts[0] as ProviderContext)).toEqual({ caller: 'internal:payments', onBehalfOf: SITE, sender: 4, internal: true })
  })
})
