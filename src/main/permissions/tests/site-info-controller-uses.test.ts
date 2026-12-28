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
import type { StandardModule } from '../../../standards/module-format.js'
import { meteredModuleJson } from '../../../standards/tests/module-fixture.js'
import { NYM_ENTRY } from './tunnel-fixtures.test-helpers.js'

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
  const ctx = { broker, standards, privateTunnel: null, ...extra } as unknown as SubsystemContext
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
    targetOf: () => ({ host: '127.0.0.1', port: 9050 }),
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

  it('draws the versions of a group that say the same as one row, while the rows it reads for the wallet and the limits stay one per group', async () => {
    const { broker, standards, controller } = world()
    standards.providers.add(provider('ipfs', ['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3'], 'Orivon node'))
    for (const code of ['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3']) allow(broker, code, 'read')
    allow(broker, 'ETH_NET_0_1', 'read')
    const info = await controller.siteInfoFor(SITE)
    expect(info.uses.map((row) => [row.code, row.tag, (row.also ?? []).map((pair) => pair.code)])).toEqual([['ETH_NET_0_1', 'ETH_NET_0_1', []], ['IPFS_0_1', 'IPFS_0_1 +2', ['IPFS_0_2', 'IPFS_0_3']]])
    expect(controller.usesFor(SITE).map((row) => row.code)).toEqual(['ETH_NET_0_1', 'IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3'])
    // Taking each group back, as the popup's switch of the folded row does, leaves the site asked again for every one of them.
    for (const code of ['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3']) expect(controller.useSwitch(SITE, code, 'read', false)).toBe('ok')
    expect(broker.use.granted(SITE).map((grant) => grant.code)).toEqual(['ETH_NET_0_1'])
    expect((await controller.siteInfoFor(SITE)).uses.map((row) => row.code)).toEqual(['ETH_NET_0_1'])
  })

  it('marks the rows of a standard the person switched off in Settings, reading the switch each time, and none while the registry that holds it cannot be read', () => {
    let state: 'on' | 'off' = 'off'
    const entries = () => [{ id: 'builtin:std-ETH_NET_0_1', type: 'standard', builtIn: true, state }, { id: 'builtin:std-IPFS_0_1', type: 'standard', builtIn: true, state: 'on' }]
    const { broker, controller } = world({ integrations: { entries } as unknown as SubsystemContext['integrations'] })
    allow(broker, 'ETH_NET_0_1', 'read')
    allow(broker, 'IPFS_0_1', 'store')
    expect(controller.usesFor(SITE).map((row) => [row.code, row.on, row.standardOff])).toEqual([['ETH_NET_0_1', true, true], ['IPFS_0_1', true, undefined]])
    state = 'on'
    expect(controller.usesFor(SITE).map((row) => row.standardOff)).toEqual([undefined, undefined])
    const unread = world()
    allow(unread.broker, 'ETH_NET_0_1', 'read')
    expect(unread.controller.usesFor(SITE).map((row) => row.standardOff)).toEqual([undefined])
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

const LLM = 'LLM_0_1'
const ask = { code: LLM, group: 'respond', dailyBudget: 50_000 }
const dailyBudgetOf = (broker: Broker): unknown => broker.use.granted(SITE).find((row) => row.code === LLM && row.group === 'respond')?.dailyBudget

describe('createSiteInfoController -- the day\'s use of a metered group', () => {
  it('gives the row of a metered group the day\'s use against its budget, in the words the settings rows use', async () => {
    const { broker, controller } = world()
    allow(broker, LLM, 'respond')
    broker.use.budgets.open(SITE, LLM, 'respond').count(31_250)
    const info = await controller.siteInfoFor(SITE)
    expect(info.uses.map((row) => [row.code, row.group, row.budget?.usage, row.budget?.budget, row.budget?.after])).toEqual([[LLM, 'respond', '31,250 of 200,000 tokens used today', 200_000, 'tokens a day']])
    expect(info.uses[0]?.budget).toMatchObject({ code: LLM, group: 'respond', words: 'AI model (respond)', used: 31_250, refused: 0 })
    expect(info.uses[0]?.budget).not.toHaveProperty('emptyWords')
  })

  it('says the calls refused for the limit, as the settings rows do', async () => {
    const { broker, controller } = world()
    allow(broker, LLM, 'respond')
    expect(controller.useBudget(SITE, { ...ask, dailyBudget: 10 })).toBe('ok')
    broker.use.budgets.open(SITE, LLM, 'respond').count(10)
    expect(() => broker.use.budgets.open(SITE, LLM, 'respond')).toThrow()
    expect((await controller.siteInfoFor(SITE)).uses[0]?.budget).toMatchObject({ usage: '10 of 10 tokens used today', refusedWords: '1 call refused today for the limit' })
  })

  it('gives no budget to a row of a group that is not metered', async () => {
    const { broker, controller } = world()
    allow(broker, 'ETH_NET_0_1', 'read')
    allow(broker, LLM, 'respond')
    const uses = (await controller.siteInfoFor(SITE)).uses
    expect(uses.map((row) => [row.code, 'budget' in row])).toEqual([['ETH_NET_0_1', false], [LLM, true]])
  })

  it('reads the budget of the popup\'s own site: another site\'s use is not drawn on it', async () => {
    const { broker, controller } = world()
    allow(broker, LLM, 'respond')
    broker.use.grant('https://other.eth', broker.use.plan('https://other.eth', [LLM], ['respond']), { decision: 'remembered', groups: [{ code: LLM, groups: ['respond'] }] })
    broker.use.budgets.open('https://other.eth', LLM, 'respond').count(90_000)
    expect((await controller.siteInfoFor(SITE)).uses[0]?.budget?.used).toBe(0)
  })

  it('names the module\'s code on the budget of a row held under a profile of it, and a change names that code too', async () => {
    const { broker, standards, controller } = world()
    const metered = meteredModuleJson()
    metered.profiles = { LIGHT: ['spend'] }
    const installer = { official: false, host: 'https://tokens.eth' }
    expect(standards.registry.install(metered as StandardModule, installer).ok).toBe(true)
    allow(broker, 'TOKENS_0_1_LIGHT@tokens.eth', 'spend')
    const row = (await controller.siteInfoFor(SITE)).uses[0]
    expect(row).toMatchObject({ code: 'TOKENS_0_1_LIGHT@tokens.eth', group: 'spend', budget: { code: 'TOKENS_0_1@tokens.eth', words: 'Tokens (spend)' } })
    expect(controller.useBudget(SITE, { code: 'TOKENS_0_1@tokens.eth', group: 'spend', dailyBudget: 7 })).toBe('ok')
    expect((await controller.siteInfoFor(SITE)).uses[0]?.budget?.budget).toBe(7)
    expect(controller.useBudget(SITE, { code: 'TOKENS_0_1_LIGHT@tokens.eth', group: 'spend', dailyBudget: 9 }), 'the change names the module\'s code, not the profile the site holds').toBe('refused')
    standards.registry.uninstall('TOKENS_0_1@tokens.eth', installer)
  })

  it('has no budget on a row of a code the browser holds no standards for, and still lists the row', async () => {
    const broker = createBroker(baseDeps({ standards: createStandardsService().view }))
    allow(broker, LLM, 'respond')
    const controller = createSiteInfoController({ broker } as unknown as SubsystemContext, NO_TRUST)
    expect((await controller.siteInfoFor(SITE)).uses.map((row) => 'budget' in row)).toEqual([false])
  })
})

describe('createSiteInfoController -- the budget set from the Uses page', () => {
  it('keeps the limit the person set when the switch goes off and back on', async () => {
    const { broker, controller } = world()
    allow(broker, LLM, 'respond')
    expect(controller.useBudget(SITE, ask)).toBe('ok')
    const figures = controller.useFigures(SITE, LLM, 'respond')
    expect(controller.useSwitch(SITE, LLM, 'respond', false)).toBe('ok')
    expect(controller.useSwitch(SITE, LLM, 'respond', true, figures)).toBe('ok')
    expect(dailyBudgetOf(broker)).toBe(50_000)
  })

  it('sets the budget of the group the site holds for good, through the broker, and the next row says it', async () => {
    const { broker, controller } = world()
    allow(broker, LLM, 'respond')
    expect(controller.useBudget(SITE, ask)).toBe('ok')
    expect(dailyBudgetOf(broker)).toBe(50_000)
    expect((await controller.siteInfoFor(SITE)).uses[0]?.budget).toMatchObject({ budget: 50_000, usage: '0 of 50,000 tokens used today' })
  })

  it('applies from the next call: a call refused for the old budget is answered under a higher one', () => {
    const { broker, controller } = world()
    allow(broker, LLM, 'respond')
    controller.useBudget(SITE, { ...ask, dailyBudget: 100 })
    broker.use.budgets.open(SITE, LLM, 'respond').count(100)
    expect(() => broker.use.budgets.open(SITE, LLM, 'respond')).toThrow()
    expect(controller.useBudget(SITE, { ...ask, dailyBudget: 1000 })).toBe('ok')
    expect(() => broker.use.budgets.open(SITE, LLM, 'respond')).not.toThrow()
  })

  it.each([
    ['no limit, which only the browser\'s own agent has', null],
    ['zero', 0],
    ['a number past the ceiling', 1_000_000_001],
    ['a fraction', 12.5],
    ['text', '50000'],
    ['the words no limit', 'no limit'],
    ['nothing', undefined]
  ])('refuses %s and leaves the budget as it was', (_name, dailyBudget) => {
    const { broker, controller } = world()
    allow(broker, LLM, 'respond')
    expect(controller.useBudget(SITE, { code: LLM, group: 'respond', dailyBudget })).toBe('refused')
    expect(dailyBudgetOf(broker)).toBe(200_000)
  })

  it.each([
    ['a code that is none', { code: 'not a code', group: 'respond' }],
    ['a group that is none', { code: LLM, group: 'Not A Group' }],
    ['a group of the module the site does not hold', { code: LLM, group: 'models' }],
    ['a metered code the site holds nothing of', { code: 'TOKENS_0_1@tokens.eth', group: 'spend' }],
    ['no code', { group: 'respond' }]
  ])('refuses %s', (_name, named) => {
    const { broker, controller } = world()
    allow(broker, LLM, 'respond')
    expect(controller.useBudget(SITE, { ...named, dailyBudget: 50_000 })).toBe('refused')
    expect(dailyBudgetOf(broker)).toBe(200_000)
  })

  it('refuses a group the site was let use only this time, since nothing is kept', () => {
    const { broker, controller } = world()
    allow(broker, LLM, 'respond', 'this-time')
    expect(controller.useBudget(SITE, ask)).toBe('refused')
    expect(dailyBudgetOf(broker)).toBe(200_000)
  })

  it('refuses a group of a site that holds nothing, and an address that is no origin, and sets nothing without a broker', () => {
    const { broker, controller } = world()
    expect(controller.useBudget(SITE, ask)).toBe('refused')
    expect(controller.useBudget('about:blank', ask)).toBe('refused')
    expect(broker.use.granted(SITE)).toEqual([])
    expect(createSiteInfoController({} as unknown as SubsystemContext, NO_TRUST).useBudget(SITE, ask)).toBe('refused')
  })

  it('sets only the site it is given: another site\'s budget stays', () => {
    const { broker, controller } = world()
    allow(broker, LLM, 'respond')
    broker.use.grant('https://other.eth', broker.use.plan('https://other.eth', [LLM], ['respond']), { decision: 'remembered', groups: [{ code: LLM, groups: ['respond'] }] })
    expect(controller.useBudget(SITE, ask)).toBe('ok')
    expect(broker.use.granted('https://other.eth')[0]?.dailyBudget).toBe(200_000)
  })

  it('counts the change in the report\'s tally of budgets the person set, as a change in Settings does', () => {
    const { broker, controller } = world()
    allow(broker, LLM, 'respond')
    controller.useBudget(SITE, ask)
    expect(broker.use.budgets.changes().find((entry) => entry.kind === 'site')?.changes).toBe(1)
  })
})

describe('createSiteInfoController -- what the browser chooses for the site', () => {
  const integrations = { entries: () => [NYM_ENTRY] } as unknown as SubsystemContext['integrations'] // the installed tunnel `nym`, whose row names it
  it('names the tunnel, and that it is the browser default when the site has no choice of its own', async () => {
    const followed = world({ routes: routes('nym', true), integrations }).controller
    expect((await followed.siteInfoFor(SITE)).chosen).toEqual([{ id: 'tunnel', label: 'Tunnel', value: 'Nym (browser default)', page: 'tunnels' }])
    const own = world({ routes: routes('socks5', false) }).controller
    expect((await own.siteInfoFor(SITE)).chosen[0]?.value).toBe('Your proxy')
  })

  it('has no tunnel row for a page with no tunnel, and says a private window is held to Nym', async () => {
    expect((await world().controller.siteInfoFor(SITE)).chosen).toEqual([])
    const held = world({ routes: routes('nym', true), privateTunnel: 'nym', integrations }).controller
    expect((await held.siteInfoFor(SITE)).chosen[0]?.value).toBe('Nym (this private window)')
  })

  it('names the tunnel of the tab\'s session when a page opened through an app\'s tunnel goes through that instead', async () => {
    const { controller } = world({ routes: routes('nym', false, () => 'socks5') })
    const session = {}
    const info = controller.inSession(await controller.siteInfoFor(SITE), session)
    expect(info.chosen[0]?.value).toBe('Your proxy (set by the app that opened it)')
  })
})
