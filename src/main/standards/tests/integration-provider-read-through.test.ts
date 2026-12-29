import { describe, expect, it } from 'vitest'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import type { CallContext } from '../../../standards/call-context.js'
import { NET, NODE } from '../../integration-host/tests/channel-fakes.js'
import { createIntegrationProvider } from '../integration-provider.js'
import { createStandardRouter } from '../standard-router.js'
import type { ProviderContext, StandardRouter } from '../standard-router.js'

// The calls an installed integration makes inside the call it answers go through its channel, which nests them under what the provider hands it: the chain's report of the providers its reads were answered through goes with them.
function setup (seen: CallContext[]) {
  const view = createStandardRegistry([moduleJson() as StandardModule]).asView()
  let router: StandardRouter | undefined
  const provider = createIntegrationProvider({
    principal: NODE, name: 'Fixture resolver', where: 'a hidden page', codes: [NET],
    channelFor: async () => ({ call: async (call: { readonly serves: CallContext }) => { seen.push(call.serves); return 5 } }) as never,
    partiesOf: (context: ProviderContext) => router?.partiesOf(context),
    registry: view,
    strike: () => {}
  })
  router = createStandardRouter({ registry: view, providers: { providersFor: () => [provider], coreFor: () => [] }, now: () => Date.now() })
  return router
}

describe('the chain an installed integration answers a call of', () => {
  it('carries the report of the providers the chain\'s reads were answered through, to the calls the integration makes inside it', async () => {
    const seen: CallContext[] = []
    const told: string[] = []
    await setup(seen).callInternal('internal:verifier', NET, 'getBlockHeight', [], { readThrough: (provider) => { told.push(provider) } })
    expect(seen[0]?.readThrough).toBeTypeOf('function')
    seen[0]?.readThrough?.('node')
    expect(told).toEqual(['node'])
  })

  it('carries none when the first asker asked for none', async () => {
    const seen: CallContext[] = []
    await setup(seen).callInternal('internal:verifier', NET, 'getBlockHeight', [], {})
    expect(seen[0]).not.toHaveProperty('readThrough')
  })
})
