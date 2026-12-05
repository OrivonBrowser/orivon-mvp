import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { nested, topLevel } from '../../../standards/call-context.js'
import type { CallContext } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { NET } from '../../integration-host/tests/channel-fakes.js'
import type { IntegrationChannel } from '../../integration-host/channel.js'
import { hostedPartitionOf, unowedPartitionOf } from '../hosted-partition.js'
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
    expect(hostedPartitionOf(stamp, () => {})({ caller: SITE, sender: 7 })).toBe(`space:${SITE}@${SITE}`)
    expect(asked).toEqual([[SITE, SITE, 7]])
  })

  it('is the root site\'s for a call an integration made inside the site\'s, whichever integration made it, and never that integration\'s or none', () => {
    const { stamp, asked } = stampOf()
    const stampOfCall = hostedPartitionOf(stamp, () => {})
    for (const middle of [MIDDLE, OTHER_MIDDLE]) {
      expect(stampOfCall({ caller: middle, root: SITE, onBehalfOf: SITE, sender: 7 })).toBe(`space:${SITE}@${SITE}`)
    }
    expect(asked).toEqual([[SITE, SITE, 7], [SITE, SITE, 7]])
  })

  it('is none for a call the browser made for itself or an integration made on its own behalf, whatever it passes through', () => {
    const { stamp, asked } = stampOf()
    const stampOfCall = hostedPartitionOf(stamp, () => {})
    expect(stampOfCall({ caller: 'internal:verifier', onBehalfOf: SITE })).toBeUndefined()
    expect(stampOfCall({ caller: 'internal:verifier', root: SITE })).toBeUndefined()
    expect(stampOfCall({ caller: MIDDLE })).toBeUndefined()
    expect(stampOfCall({ caller: LEAF, root: MIDDLE, onBehalfOf: MIDDLE })).toBeUndefined()
    expect(stampOfCall({ caller: LEAF, root: 'internal:payments', onBehalfOf: SITE })).toBeUndefined()
    expect(stampOfCall({ caller: LEAF, onBehalfOf: SITE })).toBeUndefined()
    expect(asked).toEqual([])
  })
})

describe('what the stamp of a site\'s space is asked for', () => {
  const supplier = (): { stamp: PartitionStamp, keeping: Array<boolean | undefined> } => {
    const keeping: Array<boolean | undefined> = []
    return { stamp: (_principal, _origin, _webContentsId, keep) => { keeping.push(keep); return 'a'.repeat(43) }, keeping }
  }

  it('is a keep when a site writes through a module that reaches a store of files', () => {
    const { stamp, keeping } = supplier()
    expect(hostedPartitionOf(stamp, () => {})({ caller: SITE }, { code: 'IPFS_0_1', writes: true })).toBe('a'.repeat(43))
    expect(keeping).toEqual([true])
  })

  it('is a keep for the root site when an integration writes through such a module inside the site\'s call', () => {
    const { stamp, keeping } = supplier()
    hostedPartitionOf(stamp, () => {})({ caller: MIDDLE, root: SITE, onBehalfOf: SITE }, { code: 'IPFS_0_1', writes: true })
    expect(keeping).toEqual([true])
  })

  it('is no keep when the call only reads, or writes through a module that reaches no store of files', () => {
    const { stamp, keeping } = supplier()
    const stampOfCall = hostedPartitionOf(stamp, () => {})
    stampOfCall({ caller: SITE }, { code: 'IPFS_0_1', writes: false })
    stampOfCall({ caller: SITE }, { code: 'ETH_NET_0_1', writes: true })
    stampOfCall({ caller: SITE })
    expect(keeping).toEqual([false, false, false])
  })
})

describe('a stamp the browser cannot make', () => {
  it('throws `unavailable` and says why, however it failed, and never names the site', () => {
    const lines: string[] = []
    for (const failure of [new Error('unavailable: the tab\'s tunnel cannot carry this page'), 'code storage is stopped']) {
      const stampOfCall = hostedPartitionOf(() => { throw failure }, (line) => { lines.push(line) })
      expect(() => stampOfCall({ caller: SITE, sender: 7 })).toThrow(expect.objectContaining({ code: 'unavailable' }))
    }
    expect(lines).toHaveLength(2)
    expect(lines[1]).toContain('code storage is stopped')
    expect(lines.join('\n')).not.toContain(SITE)
  })

  it('is not asked for a call that has no space, so a call of the browser\'s own never fails with it', () => {
    const stampOfCall = hostedPartitionOf(() => { throw new Error('stopped') }, () => {})
    expect(stampOfCall({ caller: 'internal:verifier' })).toBeUndefined()
  })
})

describe('a call an integration makes inside a site\'s call', () => {
  /** A router over one hosted provider whose channel records what it is handed: the chain's first call is the site's, and the provider is asked for each call the test routes. */
  function chain (stamp: PartitionStamp, lines: string[] = []) {
    const handed: Array<{ readonly serves?: { readonly caller: string, readonly root?: string }, readonly partition?: string }> = []
    const started = { channels: 0 }
    const channel = { call: async (request: (typeof handed)[number]) => { handed.push(request); return 123 }, provided: () => [NET] } as unknown as IntegrationChannel
    const view = createStandardRegistry([moduleJson() as StandardModule]).asView()
    let router: StandardRouter | undefined
    const provider = createIntegrationProvider({
      principal: LEAF, name: 'Leaf', where: 'a hidden page', codes: [NET],
      channelFor: async () => { started.channels += 1; return channel },
      partiesOf: (context: ProviderContext) => router?.partiesOf(context),
      partitionOf: hostedPartitionOf(stamp, (line) => { lines.push(line) }),
      registry: view, strike: () => {}
    })
    router = createStandardRouter({ registry: view, providers: { providersFor: () => [provider], coreFor: () => [] }, now: () => Date.now() })
    return { router, handed, started }
  }
  const request = (context: CallContext) => ({ ...context, code: NET, fn: 'getBlockHeight', args: [] as unknown[] })
  const second = (parent: CallContext, caller: string): CallContext => {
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

  it('is refused, with the reason in the report and before the host is started, when the browser cannot name the space of its site', async () => {
    const lines: string[] = []
    const { router, handed, started } = chain(() => { throw new Error('the tab\'s tunnel cannot carry this page') }, lines)
    const inside = second(topLevel(SITE, Date.now(), 10_000, undefined, 7), MIDDLE)
    await expect(router.forBroker.call(request(inside), never)).rejects.toMatchObject({ code: 'unavailable' })
    await expect(router.forBroker.call(request(topLevel(SITE, Date.now(), 10_000, undefined, 7)), never)).rejects.toMatchObject({ code: 'unavailable' })
    expect(started.channels).toBe(0)
    expect(handed).toEqual([])
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('the tab\'s tunnel cannot carry this page')
    expect(lines.join('\n')).not.toContain(SITE)
  })

  it('still answers a call that serves no site while the browser cannot name a space: it asks for none', async () => {
    const { router, handed, started } = chain(() => { throw new Error('code storage is stopped') })
    await expect(router.forBroker.call(request(second(topLevel('internal:verifier', Date.now(), 10_000, `load of ${SITE}`), MIDDLE)), never)).resolves.toBe(123)
    expect(started.channels).toBe(1)
    expect(handed.map((each) => each.partition)).toEqual([undefined])
  })
})

describe('a space an integration has still to be told is retired', () => {
  it('is not handed to a site: the call is refused `unavailable`, with the reason in the report, and a space that is no longer owed is', () => {
    const owed = new Set(['old'])
    const lines: string[] = []
    const stampOfCall = unowedPartitionOf((parties) => parties.caller === SITE ? (owed.has('old') ? 'old' : 'new') : undefined, (space) => owed.has(space), (line) => { lines.push(line) })
    expect(() => stampOfCall({ caller: SITE }, { code: 'IPFS_0_1', writes: false })).toThrow(expect.objectContaining({ code: 'unavailable' }))
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toContain(SITE)
    expect(stampOfCall({ caller: 'internal:verifier' }, { code: 'IPFS_0_1', writes: false })).toBeUndefined()
    owed.delete('old')
    expect(stampOfCall({ caller: SITE }, { code: 'IPFS_0_1', writes: false })).toBe('new')
  })
})

describe('a call that waits for a host that is asleep', () => {
  /**
   * A browser that keeps one space per site, whose stamp a Delete of the site and a Clear of every site replace, and an integration whose host starts when `wake` is called. `reached` is
   * the stamp of each call the channel was handed, `handed` each stamp the sender was told the integration holds.
   */
  function asleep () {
    const generation = new Map<string, number>()
    let cleared = 0
    const stamp: PartitionStamp = (principal) => `space:${principal}:${generation.get(principal) ?? 0}:${cleared}`
    const reached: Array<string | undefined> = []
    const handed: string[] = []
    let wake: () => void = () => {}
    const starting = new Promise<void>((resolve) => { wake = resolve })
    const channel = { call: async (request: { readonly partition?: string }) => { reached.push(request.partition); return 123 }, provided: () => [NET] } as unknown as IntegrationChannel
    const view = createStandardRegistry([moduleJson() as StandardModule]).asView()
    let router: StandardRouter | undefined
    const provider = createIntegrationProvider({
      principal: LEAF, name: 'Leaf', where: 'a hidden program of its site', codes: [NET],
      channelFor: async () => { await starting; return channel },
      partiesOf: (context: ProviderContext) => router?.partiesOf(context),
      partitionOf: hostedPartitionOf(stamp, () => {}),
      handed: (_principal, space) => { handed.push(space) },
      registry: view, strike: () => {}
    })
    router = createStandardRouter({ registry: view, providers: { providersFor: () => [provider], coreFor: () => [] }, now: () => Date.now() })
    const ask = async (fn = 'getBlockHeight', args: unknown[] = []): Promise<unknown> => await router.forBroker.call({ ...topLevel(SITE, Date.now(), 10_000, undefined, 7), code: NET, fn, args }, never)
    const settle = async (): Promise<void> => { await new Promise<void>((resolve) => setTimeout(resolve, 0)) }
    return { ask, settle, wake, reached, handed, deleteSite: () => { generation.set(SITE, (generation.get(SITE) ?? 0) + 1) }, clear: () => { cleared += 1 } }
  }

  it('is posted under the space the site has after a Clear that came while the host started, never the one it had', async () => {
    const browser = asleep()
    const answered = browser.ask()
    await browser.settle()
    browser.clear()
    browser.wake()
    await expect(answered).resolves.toBe(123)
    expect(browser.reached).toEqual([`space:${SITE}:0:1`])
    expect(browser.handed).toEqual([`space:${SITE}:0:1`])
  })

  it('is posted under the space the site has after a Delete that came while the host started, never the one it had', async () => {
    const browser = asleep()
    const answered = browser.ask()
    await browser.settle()
    browser.deleteSite()
    browser.wake()
    await expect(answered).resolves.toBe(123)
    expect(browser.reached).toEqual([`space:${SITE}:1:0`])
    expect(browser.handed).toEqual([`space:${SITE}:1:0`])
  })

  it('is posted under the space the site has when nothing was retired while the host started', async () => {
    const browser = asleep()
    const answered = browser.ask()
    await browser.settle()
    browser.wake()
    await expect(answered).resolves.toBe(123)
    expect(browser.reached).toEqual([`space:${SITE}:0:0`])
  })

  it('is refused `unavailable`, a write as well as a read, when the site has no space the browser can name once the host is up', async () => {
    let naming = true
    const lines: string[] = []
    const stamp: PartitionStamp = () => { if (!naming) throw new Error('code storage is stopped'); return 'a'.repeat(43) }
    const view = createStandardRegistry([moduleJson() as StandardModule]).asView()
    let router: StandardRouter | undefined
    let wake: () => void = () => {}
    const starting = new Promise<void>((resolve) => { wake = resolve })
    const reached: unknown[] = []
    const provider = createIntegrationProvider({
      principal: LEAF, name: 'Leaf', where: 'a hidden program of its site', codes: [NET],
      channelFor: async () => { await starting; return { call: async (request: unknown) => { reached.push(request); return 'ab' }, provided: () => [NET] } as unknown as IntegrationChannel },
      partiesOf: (context: ProviderContext) => router?.partiesOf(context),
      partitionOf: hostedPartitionOf(stamp, (line) => { lines.push(line) }),
      registry: view, strike: () => {}
    })
    router = createStandardRouter({ registry: view, providers: { providersFor: () => [provider], coreFor: () => [] }, now: () => Date.now() })
    const answered = router.forBroker.call({ ...topLevel(SITE, Date.now(), 10_000, undefined, 7), code: NET, fn: 'broadcastTransaction', args: [new Uint8Array(4)] }, never)
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    naming = false
    wake()
    await expect(answered).rejects.toMatchObject({ code: 'unavailable' })
    expect(reached).toEqual([])
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toContain(SITE)
  })
})
