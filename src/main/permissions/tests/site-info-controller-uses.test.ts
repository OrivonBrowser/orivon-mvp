import { describe, expect, it } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { SubsystemContext } from '../../registry.js'
import { createStandardsService } from '../../standards/standards-service.js'
import type { StandardsService } from '../../standards/standards-service.js'
import type { CodeProvider } from '../../standards/standard-router.js'
import { createSiteInfoController } from '../site-info-controller.js'
import type { SiteTrustSources } from '../site-info-controller.js'
import { mixedVerdict } from '../../../trust/score-mix.js'

// The groups of standard codes a site holds, as the popover lists and switches them, over a real broker and the real standards.

const SITE = 'https://bisq.eth'
const NO_TRUST: SiteTrustSources = {
  isOriginServedFromCacheSync: () => false,
  pinCoverageFor: () => undefined,
  nameEvidenceFor: async () => undefined,
  levelOverrideFor: () => undefined,
  deliveryOverrideFor: () => undefined,
  localDdocHashFor: async () => undefined,
  providerVerdictFor: async () => mixedVerdict([{ status: 'off' }], true)
}
const provider = (id: string, codes: readonly string[], name: string, where = 'this computer'): CodeProvider => ({ id, name, where, codes, call: async () => null })

function world (extra: Partial<SubsystemContext> = {}) {
  const standards: StandardsService = createStandardsService()
  standards.providers.add(provider('light', ['ETH_NET_0_1'], 'Helios'))
  const broker: Broker = createBroker(baseDeps({ standards: standards.view }))
  const ctx = { broker, standards, ...extra } as unknown as SubsystemContext
  return { broker, standards, controller: createSiteInfoController(ctx, NO_TRUST) }
}

const allow = (broker: Broker, code: string, group: string, decision: 'remembered' | 'this-time' = 'remembered'): void => {
  broker.use.grant(SITE, broker.use.plan(SITE, [code], [group]), { decision, groups: [{ code, groups: [group] }] })
}

function routes (via: 'nym' | 'socks5' | null, following: boolean, tunnelOf?: () => string | undefined): SubsystemContext['routes'] {
  return ({
    hub: { state: () => 'off', kindOf: () => via ?? undefined, unreadable: () => false, isEverywhere: () => false, profileFor: () => undefined },
    routeSwitch: { blockedFor: () => undefined, noticeFor: () => undefined },
    store: { stateOf: () => following ? undefined : 'on', entries: () => [] },
    defaultKind: () => 'nym',
    activeTunnel: () => undefined,
    nym: { state: () => ({ state: 'ready' }) },
    controller: { tunnelOf: tunnelOf ?? (() => undefined) }
  }) as unknown as SubsystemContext['routes']
}

describe('createSiteInfoController -- the groups of standard codes a site holds', () => {
  it('lists them on the info of a site that is no registered app, with who would answer each', async () => {
    const { broker, controller } = world()
    allow(broker, 'ETH_NET_0_1', 'read')
    allow(broker, 'IPFS_0_1', 'store', 'this-time')
    const info = await controller.siteInfoFor(SITE)
    expect(info.uses.map((row) => [row.code, row.group, row.words, row.provider, row.duration, row.on])).toEqual([
      ['ETH_NET_0_1', 'read', 'Ethereum network (read)', 'Helios (this computer)', 'remembered', true],
      ['IPFS_0_1', 'store', 'IPFS (store)', 'No provider yet', 'this-time', true]
    ])
  })

  it('lists nothing for a site that holds nothing, and for an address that is no origin', async () => {
    const { controller } = world()
    expect((await controller.siteInfoFor(SITE)).uses).toEqual([])
    expect(controller.usesFor('about:blank')).toEqual([])
    expect(controller.usesFor('not a url at all')).toEqual([])
    expect((await controller.siteInfoFor('about:blank')).uses).toEqual([])
  })

  it('takes a group back with its switch, and the site is asked again for it', async () => {
    const { broker, controller } = world()
    allow(broker, 'ETH_NET_0_1', 'read')
    allow(broker, 'ETH_NET_0_1', 'broadcast')
    expect(controller.useSwitch(SITE, 'ETH_NET_0_1', 'read', false)).toBe('ok')
    expect(controller.usesFor(SITE).map((row) => row.group)).toEqual(['broadcast'])
    expect(broker.use.plan(SITE, ['ETH_NET_0_1'], ['read']).unasked).toBe(true)
    expect(broker.use.plan(SITE, ['ETH_NET_0_1'], ['broadcast']).unasked).toBe(false)
  })

  it('gives it back for good with the switch: an Only this time row becomes remembered, and no question is asked', () => {
    const { broker, controller } = world()
    allow(broker, 'ETH_NET_0_1', 'read', 'this-time')
    controller.useSwitch(SITE, 'ETH_NET_0_1', 'read', false)
    expect(controller.useSwitch(SITE, 'ETH_NET_0_1', 'read', true)).toBe('ok')
    expect(broker.use.granted(SITE).map((grant) => [grant.code, grant.group, grant.duration])).toEqual([['ETH_NET_0_1', 'read', 'remembered']])
  })

  it('grants only a group the browser describes, to an origin, and leaves everything else as it was', () => {
    const { broker, controller } = world()
    expect(controller.useSwitch(SITE, 'XMR_0_1', 'send', true)).toBe('refused')
    expect(controller.useSwitch(SITE, 'ETH_NET_0_1', 'sign', true)).toBe('refused')
    expect(controller.useSwitch('about:blank', 'ETH_NET_0_1', 'read', true)).toBe('refused')
    expect(controller.useSwitch('about:blank', 'ETH_NET_0_1', 'read', false)).toBe('refused')
    expect(broker.use.granted(SITE)).toEqual([])
  })

  it('refuses every switch when there is no broker', () => {
    const controller = createSiteInfoController({} as unknown as SubsystemContext, NO_TRUST)
    expect(controller.useSwitch(SITE, 'ETH_NET_0_1', 'read', true)).toBe('refused')
    expect(controller.usesFor(SITE)).toEqual([])
  })

  it('still lists a group when the browser holds no standards, so it can be switched off', async () => {
    const broker = createBroker(baseDeps({ standards: createStandardsService().view }))
    allow(broker, 'ETH_NET_0_1', 'read')
    const controller = createSiteInfoController({ broker } as unknown as SubsystemContext, NO_TRUST)
    expect((await controller.siteInfoFor(SITE)).uses.map((row) => row.words)).toEqual(['A standard this browser does not describe'])
  })
})

describe('createSiteInfoController -- what the browser chooses for the site', () => {
  it('names the tunnel, and that it is the browser default when the site has no choice of its own', async () => {
    const followed = world({ routes: routes('nym', true) }).controller
    expect((await followed.siteInfoFor(SITE)).chosen).toEqual([{ id: 'tunnel', label: 'Tunnel', value: 'Nym (browser default)', page: 'tunnels' }])
    const own = world({ routes: routes('socks5', false) }).controller
    expect((await own.siteInfoFor(SITE)).chosen[0]?.value).toBe('Your proxy')
  })

  it('has no tunnel row for a page with no tunnel, and says a private window is held to Nym', async () => {
    expect((await world().controller.siteInfoFor(SITE)).chosen).toEqual([])
    const held = world({ routes: routes('nym', true), privateTunnel: 'nym' }).controller
    expect((await held.siteInfoFor(SITE)).chosen[0]?.value).toBe('Nym (this private window)')
  })

  it('names the tunnel of the tab\'s session when a page opened through an app\'s tunnel goes through that instead', async () => {
    const { controller } = world({ routes: routes('nym', false, () => 'socks5') })
    const session = {}
    const info = controller.inSession(await controller.siteInfoFor(SITE), session)
    expect(info.chosen[0]?.value).toBe('Your proxy (set by the app that opened it)')
  })
})
