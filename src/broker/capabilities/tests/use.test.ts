import { describe, expect, it } from 'vitest'
import { USE_LIMITS } from '../../../contracts/index.js'
import { NO_DEADLINE } from '../../../standards/call-context.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { confirmedModuleJson, keyedModuleJson, moduleJson, streamModuleJson } from '../../../standards/tests/module-fixture.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import { integrationPrincipal } from '../../policy/principal.js'
import type { CodeGrantAnswer } from '../../use-contracts.js'
import { createUseCapability } from '../use.js'

const SITE = 'https://bisq.eth'
const NET = 'BTC_NET_0_1'
const READONLY = 'BTC_NET_0_1_READONLY'
const NAMES = 'NAMES_0_1'

function build (options: { withStandards?: boolean, now?: number } = {}) {
  const ledger = new CodeGrantLedger({ now: () => options.now ?? 1000 })
  const registry = createStandardRegistry([moduleJson() as StandardModule, keyedModuleJson() as StandardModule])
  const use = createUseCapability({
    ledger,
    standards: options.withStandards === false ? undefined : registry,
    now: () => options.now ?? 1000,
    canonical: (origin) => origin
  })
  return { ledger, use, registry }
}

function allow (decision: CodeGrantAnswer['decision'], ...groups: Array<[string, string[]]>): CodeGrantAnswer {
  return { decision, groups: groups.map(([code, ids]) => ({ code, groups: ids })) }
}

describe('use.plan', () => {
  it('describes a known code with its page-visible groups, risk raised to the floor, nothing granted', () => {
    const { use } = build()
    const plan = use.plan(SITE, [NET])
    expect(plan.origin).toBe(SITE)
    expect(plan.unasked).toBe(true)
    expect(plan.codes).toHaveLength(1)
    const [code] = plan.codes
    expect(code).toMatchObject({ code: NET, known: true, declined: false })
    expect(code?.groups.map((group) => group.id)).toEqual(['read', 'broadcast'])
    expect(code?.groups.every((group) => !group.alreadyGranted)).toBe(true)
    expect(code?.groups[0]).toMatchObject({ words: 'Read your Bitcoin balances and history', section: 'read' })
  })

  it('answers a profile with only its groups', () => {
    const { use } = build()
    expect(use.plan(SITE, [READONLY]).codes[0]?.groups.map((group) => group.id)).toEqual(['read'])
  })

  it('leaves a browser-only group out and reads a code with no page-visible group as unknown', () => {
    const { use } = build()
    expect(use.plan(SITE, [NAMES]).codes[0]?.groups.map((group) => group.id)).toEqual(['resolve'])
    const only = moduleJson()
    only.groups = { read: { ...only.groups.read, browserOnly: true } }
    only.functions = { getBlockHeight: only.functions.getBlockHeight }
    only.profiles = {}
    only.behaviour.vectors = []
    const registry = createStandardRegistry([only as StandardModule])
    const ledger = new CodeGrantLedger({ now: () => 1 })
    const plan = createUseCapability({ ledger, standards: registry, now: () => 1, canonical: (o) => o }).plan(SITE, [NET])
    expect(plan.codes[0]).toEqual({ code: NET, known: false, groups: [], declined: false })
  })

  it('shows an unknown code and a malformed one as the same generic row', () => {
    const { use } = build()
    const plan = use.plan(SITE, ['XMR_0_1', 'not a code'])
    expect(plan.codes).toEqual([
      { code: 'XMR_0_1', known: false, groups: [], declined: false },
      { code: 'not a code', known: false, groups: [], declined: false }
    ])
    expect(plan.unasked).toBe(true)
  })

  it('treats every code as unknown when the broker holds no standards', () => {
    const { use } = build({ withStandards: false })
    expect(use.plan(SITE, [NET]).codes[0]).toEqual({ code: NET, known: false, groups: [], declined: false })
  })

  it('narrows to the groups asked, ignoring a name the code does not define, and reads an empty narrowing as unknown', () => {
    const { use } = build()
    expect(use.plan(SITE, [NET], ['read', 'nonsense']).codes[0]?.groups.map((group) => group.id)).toEqual(['read'])
    expect(use.plan(SITE, [NET], ['nonsense']).codes[0]).toMatchObject({ known: false, groups: [] })
  })

  it('lists a repeated code once, in the order first asked', () => {
    const { use } = build()
    expect(use.plan(SITE, [NET, NAMES, NET]).codes.map((code) => code.code)).toEqual([NET, NAMES])
  })

  it('marks groups already granted, and asks about nothing once every group of every code is granted', () => {
    const { use } = build()
    const first = use.plan(SITE, [READONLY])
    use.grant(SITE, first, allow('remembered', [READONLY, ['read']]))
    const second = use.plan(SITE, [READONLY])
    expect(second.codes[0]?.groups[0]?.alreadyGranted).toBe(true)
    expect(second.unasked).toBe(false)
    expect(use.plan(SITE, [NET]).unasked).toBe(true)
  })

  it('marks a declined code and does not count it as unasked', () => {
    const { use } = build()
    use.declineFor(SITE, NET)
    const plan = use.plan(SITE, [NET])
    expect(plan.codes[0]?.declined).toBe(true)
    expect(plan.unasked).toBe(false)
  })

  it('keeps one site apart from another and from its integration', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [NET]), allow('remembered', [NET, ['read']]))
    expect(use.plan('https://other.eth', [NET]).codes[0]?.groups[0]?.alreadyGranted).toBe(false)
  })
})

describe('use.grant', () => {
  it('records the groups the person left on, for the length they chose', () => {
    const { use, ledger } = build()
    const plan = use.plan(SITE, [NET])
    use.grant(SITE, plan, allow('this-time', [NET, ['read']]))
    expect(ledger.granted(SITE).map((row) => [row.code, row.group, row.duration])).toEqual([[NET, 'read', 'this-time']])
  })

  it('records what the context says about where it came from', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, [NET]), allow('remembered', [NET, ['read']]), { askedAtInstall: true, givenUnder: 'checked' })
    expect(ledger.granted(SITE)[0]).toMatchObject({ askedAtInstall: true, givenUnder: 'checked' })
  })

  it('stores nothing for Allow on a code nothing defines, and the page still gets null', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, ['XMR_0_1']), allow('remembered', ['XMR_0_1', ['send']]))
    expect(ledger.granted(SITE)).toEqual([])
    expect(use.handleFor(SITE, 'XMR_0_1', { provided: true })).toBeNull()
  })

  it('does not ask again about an unknown or browser-only code after Allow, until the visit ends', () => {
    const only = moduleJson()
    only.groups = { read: { ...only.groups.read, browserOnly: true } }
    only.functions = { getBlockHeight: only.functions.getBlockHeight }
    only.profiles = {}
    only.behaviour.vectors = []
    const ledger = new CodeGrantLedger({ now: () => 1 })
    const use = createUseCapability({ ledger, standards: createStandardRegistry([only as StandardModule]), now: () => 1, canonical: (o) => o })
    for (const code of [NET, 'XMR_0_1']) {
      use.grant(SITE, use.plan(SITE, [code]), allow('remembered', [code, ['read']]))
      expect(use.plan(SITE, [code]).unasked).toBe(false)
      expect(ledger.granted(SITE)).toEqual([])
    }
    ledger.dropOrigin(SITE)
    expect(use.plan(SITE, [NET, 'XMR_0_1']).unasked).toBe(true)
  })

  describe('a code nothing defined when the answer was given', () => {
    const QUOTE = 'QUOTE_0_1@bisq.eth'
    const quote = (): StandardModule => {
      const { profiles: _profiles, ...rest } = moduleJson()
      return { ...rest, code: QUOTE } as StandardModule
    }

    it('is asked about again once a module defines it, with no end of the visit between', () => {
      const { use, ledger, registry } = build()
      use.grant(SITE, use.plan(SITE, [QUOTE]), allow('remembered', [QUOTE, ['read']]))
      expect(use.plan(SITE, [QUOTE]).unasked, 'nothing defines it, so one answer is enough for the visit').toBe(false)
      expect(registry.install(quote()).ok).toBe(true)
      const plan = use.plan(SITE, [QUOTE])
      expect(plan.unasked).toBe(true)
      expect(plan.codes[0]).toMatchObject({ code: QUOTE, known: true, declined: false })
      expect(plan.codes[0]?.groups.map((group) => [group.id, group.alreadyGranted])).toEqual([['read', false], ['broadcast', false]])
      use.grant(SITE, plan, allow('remembered', [QUOTE, ['read']]))
      expect(ledger.has(SITE, QUOTE, 'read')).toBe(true)
      expect(use.handleFor(SITE, QUOTE, { provided: true })).toEqual({ code: QUOTE, functions: ['getBlockHeight', 'getUTXOs'] })
    })

    it('is declined again when the definition goes away, as before it came', () => {
      const { use, registry } = build()
      use.grant(SITE, use.plan(SITE, [QUOTE]), allow('remembered', [QUOTE, ['read']]))
      registry.install(quote())
      expect(use.plan(SITE, [QUOTE]).unasked).toBe(true)
      registry.uninstall(QUOTE)
      expect(use.plan(SITE, [QUOTE]).unasked).toBe(false)
    })

    it('stays declined after a Not now, which ends all asking for the visit whatever the registry gains', () => {
      const { use, registry } = build()
      use.grant(SITE, use.plan(SITE, [QUOTE]), allow('not-now'))
      registry.install(quote())
      const plan = use.plan(SITE, [QUOTE])
      expect(plan.unasked).toBe(false)
      expect(plan.codes[0]).toMatchObject({ known: true, declined: true })
    })

    it('does not lift what a code that was already defined was declined for', () => {
      const { use } = build()
      use.declineFor(SITE, NET)
      expect(use.plan(SITE, [NET]).unasked).toBe(false)
    })

    it('is a question for the site that was answered and for no other', () => {
      const { use, registry } = build()
      use.grant(SITE, use.plan(SITE, [QUOTE]), allow('remembered', [QUOTE, ['read']]))
      registry.install(quote())
      expect(use.plan('https://other.eth', [QUOTE]).unasked).toBe(true)
      expect(use.plan(SITE, [QUOTE]).unasked).toBe(true)
    })

    it('ends with the visit like any answer', () => {
      const { use, ledger, registry } = build()
      use.grant(SITE, use.plan(SITE, [QUOTE]), allow('remembered', [QUOTE, ['read']]))
      ledger.dropOrigin(SITE)
      expect(use.plan(SITE, [QUOTE]).unasked).toBe(true)
      use.grant(SITE, use.plan(SITE, [QUOTE]), allow('remembered', [QUOTE, ['read']]))
      ledger.forgetOrigin(SITE)
      registry.install(quote())
      expect(use.plan(SITE, [QUOTE]).unasked).toBe(true)
    })
  })

  it('does not decline a known code the answer left nothing on', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, [NET]), allow('remembered', [NET, []]))
    expect(ledger.isDeclined(SITE, NET)).toBe(false)
  })

  it('ignores a group the plan did not offer, a code it did not ask about and a browser-only group', () => {
    const { use, ledger } = build()
    const plan = use.plan(SITE, [READONLY])
    use.grant(SITE, plan, allow('remembered', [READONLY, ['read', 'broadcast']], [NAMES, ['resolve']]))
    expect(ledger.granted(SITE).map((row) => `${row.code}:${row.group}`)).toEqual([`${READONLY}:read`])
    use.grant(SITE, use.plan(SITE, [NAMES]), allow('remembered', [NAMES, ['internal', 'resolve']]))
    expect(ledger.has(SITE, NAMES, 'internal')).toBe(false)
    expect(ledger.has(SITE, NAMES, 'resolve')).toBe(true)
  })

  it('never records a grant of a browser-only group of an official code, for a site or an integration: BTC_0_1 keeps `leaf-spend` and `leg-key` to the browser beside the `addresses` a caller may hold', () => {
    const btc = OFFICIAL_MODULES.find((module) => module.code === 'BTC_0_1') as StandardModule
    expect(btc.groups['leaf-spend']?.browserOnly).toBe(true)
    expect(btc.groups['leg-key']?.browserOnly).toBe(true)
    expect(btc.groups.addresses?.browserOnly).not.toBe(true)
    for (const holder of [SITE, integrationPrincipal('https://storage.example', 'store') ?? '']) {
      const ledger = new CodeGrantLedger({ now: () => 1 })
      const use = createUseCapability({ ledger, standards: createStandardRegistry([btc]), now: () => 1, canonical: (origin) => origin })
      const plan = use.plan(holder, ['BTC_0_1'])
      expect(plan.codes[0]?.groups.map((group) => group.id), holder).not.toContain('leaf-spend')
      expect(plan.codes[0]?.groups.map((group) => group.id), holder).not.toContain('leg-key')
      use.grant(holder, plan, allow('remembered', ['BTC_0_1', ['leaf-spend', 'leg-key', 'addresses']]))
      expect(ledger.granted(holder).map((row) => `${row.code}:${row.group}`), holder).toEqual(['BTC_0_1:addresses'])
    }
  })

  it('offers Sepolia to an integration as any network and to nobody else: a site and an extension read it as a code nothing defines', () => {
    const sepolia = OFFICIAL_MODULES.find((module) => module.code === 'SEPOLIA_NET_0_1') as StandardModule
    expect([sepolia.browserOnly, sepolia.openToIntegrations]).toEqual([true, true])
    const extension = 'extension:abcdefghijklmnopabcdefghijklmnop'
    for (const [holder, groups] of [[SITE, []], [extension, []], [integrationPrincipal('https://wallet.example', 'crypto-eth') ?? '', ['read', 'broadcast']]] as const) {
      const ledger = new CodeGrantLedger({ now: () => 1 })
      const use = createUseCapability({ ledger, standards: createStandardRegistry([sepolia]), now: () => 1, canonical: (origin) => origin })
      const plan = use.plan(holder, ['SEPOLIA_NET_0_1'])
      expect(plan.codes[0]?.groups.map((group) => group.id), holder).toEqual(groups)
      use.grant(holder, plan, allow('remembered', ['SEPOLIA_NET_0_1', ['read', 'broadcast']]))
      expect(ledger.granted(holder).map((row) => row.group), holder).toEqual(groups)
    }
  })

  it('drops a group the module no longer has when the answer arrives', () => {
    const { use, ledger, registry } = build()
    const plan = use.plan(SITE, [NET])
    registry.uninstall(NET)
    use.grant(SITE, plan, allow('remembered', [NET, ['read']]))
    expect(ledger.granted(SITE)).toEqual([])
  })

  it('remembers Not now for every code asked and grants nothing', () => {
    const { use, ledger } = build()
    const plan = use.plan(SITE, [NET, 'XMR_0_1'])
    use.grant(SITE, plan, allow('not-now', [NET, ['read']]))
    expect(ledger.granted(SITE)).toEqual([])
    expect(ledger.isDeclined(SITE, NET)).toBe(true)
    expect(ledger.isDeclined(SITE, 'XMR_0_1')).toBe(true)
  })
})

describe('use.grant, answering a question that offered groups', () => {
  const asked = { declineLeftOff: true } as const

  it('declines a group the question offered and the answer left off, so the next ask for the code is not a question again', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, [NET]), allow('remembered', [NET, ['read']]), asked)
    const again = use.plan(SITE, [NET])
    expect(again.unasked).toBe(false)
    expect(again.codes[0]?.groups.map((group) => [group.id, group.alreadyGranted, group.declined === true])).toEqual([['read', true, false], ['broadcast', false, true]])
    expect(ledger.has(SITE, NET, 'broadcast')).toBe(false)
    expect(use.handleFor(SITE, NET, { provided: true })).toMatchObject({ code: NET, functions: expect.not.arrayContaining(['broadcastTransaction']) })
  })

  it('declines every offered group when Only this time leaves them all off', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [NET]), allow('this-time'), asked)
    expect(use.plan(SITE, [NET]).unasked).toBe(false)
  })

  it('declines only what the page was offered, so a group it asks for later is still a question', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [NET], ['read']), allow('remembered'), asked)
    expect(use.plan(SITE, [NET], ['read']).unasked).toBe(false)
    expect(use.plan(SITE, [NET], ['broadcast']).unasked).toBe(true)
    expect(use.plan(SITE, [NET]).unasked).toBe(true)
  })

  it('leaves another code of the same ask, and other sites, alone', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [NET, NAMES]), allow('remembered', [NAMES, ['resolve']]), asked)
    expect(use.plan(SITE, [NAMES]).unasked).toBe(false)
    expect(use.plan(SITE, [NET]).unasked).toBe(false)
    expect(use.plan('https://other.eth', [NET]).unasked).toBe(true)
    expect(use.plan(integrationPrincipal(SITE, 'wallet') ?? '', [NET]).unasked).toBe(true)
  })

  it('asks again once the visit ends', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, [NET]), allow('remembered', [NET, ['read']]), asked)
    ledger.dropOrigin(SITE)
    expect(use.plan(SITE, [NET]).unasked).toBe(true)
  })

  it('asks again for the group when it was allowed another way and then taken back', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [NET]), allow('remembered', [NET, ['read']]), asked)
    use.grant(SITE, use.plan(SITE, [NET]), allow('remembered', [NET, ['broadcast']]))
    expect(use.plan(SITE, [NET]).unasked).toBe(false)
    use.revoke(SITE, NET, 'broadcast')
    expect(use.plan(SITE, [NET]).unasked).toBe(true)
  })

  it('declines nothing for an answer that does not say it answers a question', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, [NET]), allow('remembered', [NET, ['read']]))
    expect(ledger.isGroupDeclined(SITE, NET, 'broadcast')).toBe(false)
    expect(use.plan(SITE, [NET]).unasked).toBe(true)
  })

  it('declines nothing a browser-only group, an already granted group or a Not now stands for', () => {
    const { use, ledger } = build()
    ledger.grant(SITE, NET, ['read'], { duration: 'remembered' })
    use.grant(SITE, use.plan(SITE, [NET]), allow('remembered'), asked)
    expect(ledger.isGroupDeclined(SITE, NET, 'read')).toBe(false)
    expect(ledger.isGroupDeclined(SITE, NET, 'broadcast')).toBe(true)
    const other = build()
    other.use.grant(SITE, other.use.plan(SITE, [NAMES]), allow('not-now'), asked)
    expect(other.ledger.isGroupDeclined(SITE, NAMES, 'resolve')).toBe(false)
    expect(other.ledger.isVisitDeclined(SITE)).toBe(true)
  })
})

describe('use.plan after a Not now', () => {
  function declined () {
    const world = build()
    world.use.grant(SITE, world.use.plan(SITE, [NET]), allow('not-now'))
    return world
  }

  it('asks nothing more of the visit under an alias, a profile, an unknown code or a lower minor', () => {
    const { use } = declined()
    const asked = [READONLY, 'ZZZ_0_1', 'ZZZ_0_2', 'XMR_1_3', NAMES, 'BTC_NET_0_0']
    const plan = use.plan(SITE, asked)
    expect(plan.unasked).toBe(false)
    expect(plan.codes.every((row) => row.declined)).toBe(true)
    for (const code of asked) expect(use.plan(SITE, [code]).unasked).toBe(false)
  })

  it('marks a known code and an unknown one alike, so the plan does not say what this browser supports', () => {
    const { use } = declined()
    const known = use.plan(SITE, [READONLY]).codes[0]
    const unknown = use.plan(SITE, ['ZZZ_0_1']).codes[0]
    expect(known).toMatchObject({ known: true, declined: true })
    expect(unknown).toEqual({ code: 'ZZZ_0_1', known: false, groups: [], declined: true })
  })

  it('leaves a row alone that is granted in full, and still reports one granted in part as declined', () => {
    const { use, ledger } = build()
    ledger.grant(SITE, NAMES, ['resolve'], { duration: 'remembered' })
    ledger.grant(SITE, NET, ['read'], { duration: 'remembered' })
    use.grant(SITE, use.plan(SITE, ['ZZZ_0_1']), allow('not-now'))
    const [names, net] = use.plan(SITE, [NAMES, NET]).codes
    expect(names).toMatchObject({ declined: false })
    expect(names?.groups.every((group) => group.alreadyGranted)).toBe(true)
    expect(net).toMatchObject({ declined: true })
    expect(use.plan(SITE, [NAMES, NET]).unasked).toBe(false)
  })

  it('answers a code granted before the Not now with its handle and a new one with null', () => {
    const { use, ledger } = build()
    ledger.grant(SITE, NAMES, ['resolve'], { duration: 'remembered' })
    use.grant(SITE, use.plan(SITE, [NET]), allow('not-now'))
    expect(use.handleFor(SITE, NAMES, { provided: true })).not.toBeNull()
    expect(use.handleFor(SITE, READONLY, { provided: true })).toBeNull()
  })

  it('is the visit of one site only, not of another site or of its integration', () => {
    const { use } = declined()
    expect(use.plan('https://other.example', [READONLY]).unasked).toBe(true)
    expect(use.plan(integrationPrincipal(SITE, 'wallet') ?? '', [READONLY]).unasked).toBe(true)
  })

  it('asks again once the visit ends', () => {
    const { use, ledger } = declined()
    ledger.dropOrigin(SITE)
    expect(use.plan(SITE, [READONLY, 'ZZZ_0_1']).unasked).toBe(true)
    expect(use.plan(SITE, [READONLY]).codes[0]?.declined).toBe(false)
  })

  it('is not set by an Allow, nor by an Allow that leaves an unknown code declined', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, ['XMR_0_1']), allow('remembered', ['XMR_0_1', ['send']]))
    expect(ledger.isVisitDeclined(SITE)).toBe(false)
    expect(use.plan(SITE, [NET]).unasked).toBe(true)
  })
})

describe('use.handleFor', () => {
  it('builds the handle from the functions of the granted groups only', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [NET]), allow('remembered', [NET, ['read']]))
    expect(use.handleFor(SITE, NET, { provided: true })).toEqual({ code: NET, functions: ['getBlockHeight', 'getUTXOs'] })
  })

  it('names the functions that stream their result, among those of the granted groups, and only those', () => {
    const ledger = new CodeGrantLedger({ now: () => 1000 })
    const registry = createStandardRegistry([streamModuleJson() as StandardModule])
    const use = createUseCapability({ ledger, standards: registry, now: () => 1000, canonical: (origin) => origin })
    use.grant(SITE, use.plan(SITE, [NET]), allow('remembered', [NET, ['read']]))
    expect(use.handleFor(SITE, NET, { provided: true })).toEqual({ code: NET, functions: ['getBlockHeight', 'getUTXOs', 'watchBlocks'], streams: ['watchBlocks'] })
    use.grant(SITE, use.plan(SITE, [NET]), allow('remembered', [NET, ['broadcast']]))
    expect(use.handleFor(SITE, NET, { provided: true, groups: ['broadcast'] })).toEqual({ code: NET, functions: ['broadcastTransaction'] })
  })

  it('names the functions that have no deadline, among those of the granted groups, and only those: the page sets no clock of its own for them', () => {
    const built = build()
    const account = moduleJson()
    account.functions.getBlockHeight.effect = 'account'
    delete account.functions.getBlockHeight.deadlineMs
    built.registry.install(account as StandardModule)
    built.use.grant(SITE, built.use.plan(SITE, [NET]), allow('remembered', [NET, ['read']]))
    expect(built.use.handleFor(SITE, NET, { provided: true })).toEqual({ code: NET, functions: ['getBlockHeight', 'getUTXOs'], noDeadline: ['getBlockHeight'] })
    built.use.grant(SITE, built.use.plan(SITE, [NET]), allow('remembered', [NET, ['broadcast']]))
    expect(built.use.handleFor(SITE, NET, { provided: true, groups: ['broadcast'] })).toEqual({ code: NET, functions: ['broadcastTransaction'] })
  })

  it('names the functions that ask the person before each call, and gives a call of one no deadline: its time starts at their yes', () => {
    const PUBLISH = 'FIXTURE_PUBLISH_0_1'
    const built = build()
    built.registry.install(confirmedModuleJson() as StandardModule)
    built.use.grant(SITE, built.use.plan(SITE, [PUBLISH]), allow('remembered', [PUBLISH, ['publish']]))
    expect(built.use.handleFor(SITE, PUBLISH, { provided: true })).toMatchObject({ noDeadline: ['announce'] })
    expect(built.use.authorize(SITE, PUBLISH, 'announce', ['bafy-one']).deadlineAt).toBe(Infinity)
    expect(built.use.authorize(SITE, PUBLISH, 'listed', []).deadlineAt).not.toBe(Infinity)
  })

  it('narrows to the groups the page asked for', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [NET]), allow('remembered', [NET, ['read', 'broadcast']]))
    expect(use.handleFor(SITE, NET, { provided: true, groups: ['broadcast'] })?.functions).toEqual(['broadcastTransaction'])
  })

  it('is null when no group is granted, when nothing provides the code, and when the broker holds no standards', () => {
    const { use } = build()
    expect(use.handleFor(SITE, NET, { provided: true })).toBeNull()
    use.grant(SITE, use.plan(SITE, [NET]), allow('remembered', [NET, ['read']]))
    expect(use.handleFor(SITE, NET, { provided: false })).toBeNull()
    expect(build({ withStandards: false }).use.handleFor(SITE, NET, { provided: true })).toBeNull()
  })

  it('is null for a group the page narrowed away entirely', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [NET]), allow('remembered', [NET, ['read']]))
    expect(use.handleFor(SITE, NET, { provided: true, groups: ['broadcast'] })).toBeNull()
  })

  it('does not hold a revoked group', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [NET]), allow('remembered', [NET, ['read']]))
    expect(use.revoke(SITE, NET, 'read')).toBe(true)
    expect(use.handleFor(SITE, NET, { provided: true })).toBeNull()
  })
})

describe('use.revoke and use.granted', () => {
  it('lists what a site holds, and revokes one group or the whole code', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [NET]), allow('remembered', [NET, ['read', 'broadcast']]))
    expect(use.granted(SITE).map((row) => row.group)).toEqual(['read', 'broadcast'])
    expect(use.revoke(SITE, NET, 'read')).toBe(true)
    expect(use.revoke(SITE, NET)).toBe(true)
    expect(use.revoke(SITE, NET)).toBe(false)
    expect(use.granted(SITE)).toEqual([])
  })
})

describe('use.authorize', () => {
  function granted () {
    const built = build({ now: 5000 })
    built.use.grant(SITE, built.use.plan(SITE, [NET]), allow('remembered', [NET, ['read']]))
    return built
  }

  it('lets a granted call through with a deadline the module set, from the broker clock', () => {
    const { use } = granted()
    const auth = use.authorize(SITE, NET, 'getUTXOs', [new Uint8Array(2)])
    expect(auth).toMatchObject({ caller: SITE, code: NET, fn: 'getUTXOs', deadlineAt: 5000 + 20000 })
    auth.release()
  })

  it('caps the deadline at the longest a call may take', () => {
    const built = build({ now: 0 })
    const long = moduleJson()
    long.functions.getBlockHeight.deadlineMs = USE_LIMITS.maxCallMs
    built.registry.install(long as StandardModule)
    built.use.grant(SITE, built.use.plan(SITE, [NET]), allow('remembered', [NET, ['read']]))
    expect(built.use.authorize(SITE, NET, 'getBlockHeight', []).deadlineAt).toBeLessThanOrEqual(USE_LIMITS.maxCallMs)
  })

  it('gives no deadline to a function of an Account whose module declares none, and the deadline it declared to every other', () => {
    const built = build({ now: 5000 })
    const account = moduleJson()
    account.functions.getBlockHeight.effect = 'account'
    delete account.functions.getBlockHeight.deadlineMs
    built.registry.install(account as StandardModule)
    built.use.grant(SITE, built.use.plan(SITE, [NET]), allow('remembered', [NET, ['read']]))
    const open = built.use.authorize(SITE, NET, 'getBlockHeight', [])
    expect(open.deadlineAt).toBe(NO_DEADLINE)
    open.release()
    const bounded = built.use.authorize(SITE, NET, 'getUTXOs', [new Uint8Array(2)])
    expect(bounded.deadlineAt).toBe(5000 + 20000)
    bounded.release()
  })

  it('says denied for an ungranted group, an unknown function, an unknown code and a browser-only group, all alike', () => {
    const { use, ledger } = granted()
    ledger.grant(SITE, NAMES, ['internal'], { duration: 'remembered' })
    const messages = new Set<string>()
    for (const [code, fn] of [[NET, 'broadcastTransaction'], [NET, 'nope'], ['XMR_0_1', 'send'], [NAMES, 'reorder']] as const) {
      try {
        use.authorize(SITE, code, fn, [])
        expect.unreachable()
      } catch (error) {
        expect(error).toMatchObject({ code: 'denied' })
        messages.add((error as Error).message)
      }
    }
    expect(messages.size).toBe(1)
  })

  it('says denied to a site that holds nothing and to another site that was not asked', () => {
    const { use } = granted()
    expect(() => use.authorize('https://other.eth', NET, 'getUTXOs', [new Uint8Array(1)])).toThrow(expect.objectContaining({ code: 'denied' }))
  })

  it('never lets a grant of the offering site be used by its integration, nor the other way', () => {
    const { use, ledger } = granted()
    const integration = integrationPrincipal(SITE, 'node') ?? ''
    ledger.grant(integration, NET, ['broadcast'], { duration: 'remembered' })
    expect(() => use.authorize(integration, NET, 'getUTXOs', [new Uint8Array(1)])).toThrow(expect.objectContaining({ code: 'denied' }))
    expect(() => use.authorize(SITE, NET, 'broadcastTransaction', [new Uint8Array(1)])).toThrow(expect.objectContaining({ code: 'denied' }))
  })

  it('says invalid when the arguments break the declared shape', () => {
    const { use } = granted()
    expect(() => use.authorize(SITE, NET, 'getUTXOs', ['not hex'])).toThrow(expect.objectContaining({ code: 'invalid' }))
    expect(() => use.authorize(SITE, NET, 'getUTXOs', [])).toThrow(expect.objectContaining({ code: 'invalid' }))
  })

  it('says unavailable when the browser holds no standards', () => {
    const { use, ledger } = build({ withStandards: false })
    ledger.grant(SITE, NET, ['read'], { duration: 'remembered' })
    expect(() => use.authorize(SITE, NET, 'getUTXOs', [new Uint8Array(1)])).toThrow(expect.objectContaining({ code: 'unavailable' }))
  })

  it('stops a revoked grant for a later call, and tells an earlier one through stillGranted', () => {
    const { use } = granted()
    const auth = use.authorize(SITE, NET, 'getUTXOs', [new Uint8Array(1)])
    expect(auth.stillGranted()).toBe(true)
    use.revoke(SITE, NET, 'read')
    expect(auth.stillGranted()).toBe(false)
    expect(() => use.authorize(SITE, NET, 'getUTXOs', [new Uint8Array(1)])).toThrow(expect.objectContaining({ code: 'denied' }))
  })

  describe('the signal of an authorization', () => {
    it('aborts when its group is revoked, and not when another group of the code is', () => {
      const { use } = granted()
      use.grant(SITE, use.plan(SITE, [NET]), allow('remembered', [NET, ['broadcast']]))
      const auth = use.authorize(SITE, NET, 'getUTXOs', [new Uint8Array(1)])
      expect(auth.signal.aborted).toBe(false)
      use.revoke(SITE, NET, 'broadcast')
      expect(auth.signal.aborted).toBe(false)
      use.revoke(SITE, NET, 'read')
      expect(auth.signal.aborted).toBe(true)
    })

    it('aborts when the whole code is revoked, and only the calls of that code', () => {
      const { use } = granted()
      use.grant(SITE, use.plan(SITE, [NAMES]), allow('remembered', [NAMES, ['resolve']]))
      const net = use.authorize(SITE, NET, 'getBlockHeight', [])
      const names = use.authorize(SITE, NAMES, 'resolve', ['ens', 'a.eth'])
      use.revoke(SITE, NET)
      expect(net.signal.aborted).toBe(true)
      expect(names.signal.aborted).toBe(false)
    })

    it('aborts when the visit ends on an Only this time row, and when the site is forgotten, but not on a remembered row at the visit end', () => {
      const { use, ledger } = build()
      use.grant(SITE, use.plan(SITE, [NET]), allow('this-time', [NET, ['read']]))
      const onceCall = use.authorize(SITE, NET, 'getBlockHeight', [])
      ledger.dropOrigin(SITE)
      expect(onceCall.signal.aborted).toBe(true)

      use.grant(SITE, use.plan(SITE, [NET]), allow('remembered', [NET, ['read']]))
      const kept = use.authorize(SITE, NET, 'getBlockHeight', [])
      ledger.dropOrigin(SITE)
      expect(kept.signal.aborted).toBe(false)
      ledger.forgetOrigin(SITE)
      expect(kept.signal.aborted).toBe(true)
    })

    it('is left alone by a revoke once the call has released its slot', () => {
      const { use } = granted()
      const auth = use.authorize(SITE, NET, 'getBlockHeight', [])
      auth.release()
      use.revoke(SITE, NET, 'read')
      expect(auth.signal.aborted).toBe(false)
    })

    it('does not abort a call of another principal that holds the same code', () => {
      const { use } = granted()
      use.grant('https://other.eth', use.plan('https://other.eth', [NET]), allow('remembered', [NET, ['read']]))
      const other = use.authorize('https://other.eth', NET, 'getBlockHeight', [])
      use.revoke(SITE, NET, 'read')
      expect(other.signal.aborted).toBe(false)
    })
  })

  it('allows 16 calls in flight on one code, then limit, and frees a slot on release', () => {
    const { use } = granted()
    const held = Array.from({ length: USE_LIMITS.inFlightPerCode }, () => use.authorize(SITE, NET, 'getBlockHeight', []))
    expect(() => use.authorize(SITE, NET, 'getBlockHeight', [])).toThrow(expect.objectContaining({ code: 'limit' }))
    held[0]?.release()
    held[0]?.release()
    const again = use.authorize(SITE, NET, 'getBlockHeight', [])
    expect(() => use.authorize(SITE, NET, 'getBlockHeight', [])).toThrow(expect.objectContaining({ code: 'limit' }))
    again.release()
  })

  it('counts in flight per code and per principal, not across them', () => {
    const { use } = granted()
    use.grant(SITE, use.plan(SITE, [NAMES]), allow('remembered', [NAMES, ['resolve']]))
    use.grant('https://other.eth', use.plan('https://other.eth', [NET]), allow('remembered', [NET, ['read']]))
    for (let index = 0; index < USE_LIMITS.inFlightPerCode; index += 1) use.authorize(SITE, NET, 'getBlockHeight', [])
    expect(() => use.authorize(SITE, NAMES, 'resolve', ['ens', 'a.eth'])).not.toThrow()
    expect(() => use.authorize('https://other.eth', NET, 'getBlockHeight', [])).not.toThrow()
  })

  it('does not take a slot for a call it refuses', () => {
    const { use } = granted()
    for (let index = 0; index < USE_LIMITS.inFlightPerCode + 4; index += 1) {
      expect(() => use.authorize(SITE, NET, 'getUTXOs', ['not hex'])).toThrow(expect.objectContaining({ code: 'invalid' }))
    }
    expect(() => use.authorize(SITE, NET, 'getBlockHeight', [])).not.toThrow()
  })
})

describe('use.checkResult', () => {
  it('accepts a result of the declared shape and refuses any other', () => {
    const { use } = build()
    expect(use.checkResult(NET, 'getBlockHeight', 800000)).toBe(true)
    expect(use.checkResult(NET, 'getBlockHeight', 'x')).toBe(false)
    expect(use.checkResult(NET, 'nope', 1)).toBe(false)
    expect(build({ withStandards: false }).use.checkResult(NET, 'getBlockHeight', 1)).toBe(false)
  })
})
