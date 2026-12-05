import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { nested, topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { NET } from '../../integration-host/tests/channel-fakes.js'
import type { IntegrationChannel } from '../../integration-host/channel.js'
import { hostedPartitionOf } from '../hosted-partition.js'
import type { PartitionStamp } from '../hosted-partition.js'
import { createIntegrationProvider } from '../integration-provider.js'
import { createStandardRouter } from '../standard-router.js'
import type { ProviderContext, StandardRouter } from '../standard-router.js'

const SITE = 'https://app.example'
const MIDDLE = integrationPrincipal('https://middle.example', 'middle') ?? ''
const OTHER_MIDDLE = integrationPrincipal('https://other.example', 'other') ?? ''
const LEAF = integrationPrincipal('https://leaf.example', 'leaf') ?? ''
const never = new AbortController().signal

/** A stamp that names the space it was asked for, so a test reads whose space a call was given. */
const stampOf = (): { stamp: PartitionStamp, asked: Array<[string, string | undefined, number | undefined]> } => {
  const asked: Array<[string, string | undefined, number | undefined]> = []
  return { stamp: (principal, origin, webContentsId) => { asked.push([principal, origin, webContentsId]); return `space:${principal}@${String(origin)}` }, asked }
}

describe('the stamp of the space a hosted call serves', () => {
  it('is the calling site\'s own, in the route of its tab', () => {
    const { stamp, asked } = stampOf()
    expect(hostedPartitionOf(stamp)({ caller: SITE, sender: 7 })).toBe(`space:${SITE}@${SITE}`)
    expect(asked).toEqual([[SITE, SITE, 7]])
  })

  it('is the root site\'s for a call an integration made inside the site\'s, whichever integration made it, and never that integration\'s or none', () => {
    const { stamp, asked } = stampOf()
    const stampOfCall = hostedPartitionOf(stamp)
    for (const middle of [MIDDLE, OTHER_MIDDLE]) {
      expect(stampOfCall({ caller: middle, root: SITE, onBehalfOf: SITE, sender: 7 })).toBe(`space:${SITE}@${SITE}`)
    }
    expect(asked).toEqual([[SITE, SITE, 7], [SITE, SITE, 7]])
  })

  it('is none for a call the browser made for itself or an integration made on its own behalf, whatever it passes through', () => {
    const { stamp, asked } = stampOf()
    const stampOfCall = hostedPartitionOf(stamp)
    expect(stampOfCall({ caller: 'internal:verifier', onBehalfOf: SITE })).toBeUndefined()
    expect(stampOfCall({ caller: 'internal:verifier', root: SITE })).toBeUndefined()
    expect(stampOfCall({ caller: MIDDLE })).toBeUndefined()
    expect(stampOfCall({ caller: LEAF, root: MIDDLE, onBehalfOf: MIDDLE })).toBeUndefined()
    expect(stampOfCall({ caller: LEAF, root: 'internal:payments', onBehalfOf: SITE })).toBeUndefined()
    expect(stampOfCall({ caller: LEAF, onBehalfOf: SITE })).toBeUndefined()
    expect(asked).toEqual([])
  })
})

describe('a call an integration makes inside a site\'s call', () => {
  /** A router over one hosted provider whose channel records what it is handed: the chain's first call is the site's, and the provider is asked for each call the test routes. */
  function chain (stamp: PartitionStamp) {
    const handed: Array<{ readonly serves?: { readonly caller: string, readonly root?: string }, readonly partition?: string }> = []
    const channel = { call: async (request: (typeof handed)[number]) => { handed.push(request); return 123 }, provided: () => [NET] } as unknown as IntegrationChannel
    const view = createStandardRegistry([moduleJson() as StandardModule]).asView()
    let router: StandardRouter | undefined
    const provider = createIntegrationProvider({
      principal: LEAF, name: 'Leaf', where: 'a hidden page', codes: [NET],
      channelFor: async () => channel,
      partiesOf: (context: ProviderContext) => router?.partiesOf(context),
      partitionOf: hostedPartitionOf(stamp),
      registry: view, strike: () => {}
    })
    router = createStandardRouter({ registry: view, providers: { providersFor: () => [provider], coreFor: () => [] }, now: () => Date.now() })
    return { router, handed }
  }
  const request = (context: object) => ({ ...context, code: NET, fn: 'getBlockHeight', args: [] as unknown[] })
  const second = (parent: ReturnType<typeof topLevel>, caller: string) => {
    const next = nested(parent, caller, 0)
    if (!next.ok) throw new Error('nested')
    return next.context
  }

  it('is handed the root site\'s space, at every depth, and the context it serves names the root for a call it makes in turn', async () => {
    const { stamp, asked } = stampOf()
    const { router, handed } = chain(stamp)
    const first = topLevel(SITE, Date.now(), 10_000, undefined, 7)
    const inside = second(first, MIDDLE)
    await router.forBroker.call(request(inside), never)
    const deeper = second(inside, OTHER_MIDDLE)
    await router.forBroker.call(request(deeper), never)
    await router.forBroker.call(request(first), never)
    expect(handed.map((each) => each.partition)).toEqual([`space:${SITE}@${SITE}`, `space:${SITE}@${SITE}`, `space:${SITE}@${SITE}`])
    expect(handed.map((each) => each.serves?.root)).toEqual([SITE, SITE, undefined])
    expect(asked.every(([principal, origin, sender]) => principal === SITE && origin === SITE && sender === 7)).toBe(true)
  })

  it('is handed no space when the chain was not a site\'s: the browser\'s own call, or an integration\'s own', async () => {
    const { stamp, asked } = stampOf()
    const { router, handed } = chain(stamp)
    await router.forBroker.call(request(second(topLevel('internal:verifier', Date.now(), 10_000, `load of ${SITE}`), MIDDLE)), never)
    await router.forBroker.call(request(second(topLevel(MIDDLE, Date.now(), 10_000), OTHER_MIDDLE)), never)
    expect(handed.map((each) => each.partition)).toEqual([undefined, undefined])
    expect(asked).toEqual([])
  })
})
