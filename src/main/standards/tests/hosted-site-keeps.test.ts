// The top-level site a hosted call's space is counted for, and a keep the sender refuses: the call is `unavailable` and nothing is sent to the integration. The sender is told once the host is up, with the stamp named then, so a refusal has sent nothing.
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { fail } from '../../../broker/errors.js'
import { topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { NET } from '../../integration-host/tests/channel-fakes.js'
import type { IntegrationChannel } from '../../integration-host/channel.js'
import { hostedPartitionOf, hostedSiteOf } from '../hosted-partition.js'
import { createIntegrationProvider } from '../integration-provider.js'
import { createStandardRouter } from '../standard-router.js'
import type { ProviderContext, StandardRouter } from '../standard-router.js'

const LEAF = integrationPrincipal('https://leaf.example', 'leaf') ?? ''
const never = new AbortController().signal

describe('the top-level site a hosted call serves', () => {
  it('is the registrable domain of the site, so a page\'s own subdomains are one site', () => {
    const site = (caller: string): string | undefined => hostedSiteOf({ caller })
    expect(site('https://a.page.example')).toBe('page.example')
    expect(site('https://b.deep.page.example')).toBe('page.example')
    expect(site('https://page.example')).toBe('page.example')
    expect(site('https://other.example')).toBe('other.example')
  })

  it('keeps the customers of a service that hands out domains apart, and an address Orivon serves whole', () => {
    expect(hostedSiteOf({ caller: 'https://alice.github.io' })).toBe('alice.github.io')
    expect(hostedSiteOf({ caller: 'https://bob.github.io' })).toBe('bob.github.io')
    expect(hostedSiteOf({ caller: 'https://bafyexample.ipfs.orivon' })).toBe('bafyexample.ipfs.orivon')
  })

  it('is the root site\'s for a call an integration makes inside it, the integration\'s own site for a call it makes on its own behalf, and none for a call the browser made for itself', () => {
    const middle = integrationPrincipal('https://middle.example', 'middle') ?? ''
    expect(hostedSiteOf({ caller: middle, root: 'https://x.page.example' })).toBe('page.example')
    expect(hostedSiteOf({ caller: middle })).toBe('middle.example')
    expect(hostedSiteOf({ caller: 'internal:verifier' })).toBeUndefined()
    expect(hostedSiteOf({ caller: middle, root: 'internal:verifier' })).toBeUndefined()
  })
})

describe('a keep the sender refuses', () => {
  /** A router over one hosted provider whose sender is `handed`, and whose channel counts what it is started for and sent. */
  function chain (handed: (space: string, call: { readonly code: string, readonly writes: boolean, readonly site?: string }) => void) {
    const started = { channels: 0, calls: 0 }
    const channel = { call: async () => { started.calls += 1; return 123 }, provided: () => [NET] } as unknown as IntegrationChannel
    const view = createStandardRegistry([moduleJson() as StandardModule]).asView()
    let router: StandardRouter | undefined
    const provider = createIntegrationProvider({
      principal: LEAF, name: 'Leaf', where: 'a hidden page', codes: [NET],
      channelFor: async () => { started.channels += 1; return channel },
      partiesOf: (context: ProviderContext) => router?.partiesOf(context),
      partitionOf: hostedPartitionOf(({ principal }) => `space:${principal}`, () => {}),
      siteOf: hostedSiteOf,
      handed: (_principal, space, call) => { handed(space, call) },
      registry: view, strike: () => {}
    })
    router = createStandardRouter({ registry: view, providers: { providersFor: () => [provider], coreFor: () => [] }, now: () => Date.now() })
    return { router, started }
  }
  const request = (caller: string) => ({ ...topLevel(caller, Date.now(), 10_000, undefined, 7), code: NET, fn: 'getBlockHeight', args: [] as unknown[] })

  it('is handed with the site its space is for, once the host is up and before anything is sent to the integration', async () => {
    const told: Array<{ readonly space: string, readonly site?: string, readonly channels: number, readonly calls: number }> = []
    let probe: () => { channels: number, calls: number } = () => ({ channels: 0, calls: 0 })
    const { router, started } = chain((space, call) => { told.push({ space, ...(call.site === undefined ? {} : { site: call.site }), ...probe() }) })
    probe = () => ({ ...started })
    await expect(router.forBroker.call(request('https://a.page.example'), never)).resolves.toBe(123)
    expect(told).toEqual([{ space: 'space:https://a.page.example', site: 'page.example', channels: 1, calls: 0 }])
  })

  it('is refused `unavailable` and nothing is sent to the integration', async () => {
    const { router, started } = chain(() => { throw fail('unavailable', 'the integration holds as much for this site as it may') })
    await expect(router.forBroker.call(request('https://a.page.example'), never)).rejects.toMatchObject({ code: 'unavailable' })
    expect(started).toEqual({ channels: 1, calls: 0 })
  })
})
