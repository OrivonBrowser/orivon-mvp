import { describe, expect, it, vi } from 'vitest'
import type { CodeGrant } from '../../../broker/grants/code-grant-storage.js'
import type { CodeGrantAnswer, CodeGrantCaller, CodeGrantPlan, PlanCode } from '../../../broker/use-contracts.js'
import { manifestWith } from '../../../broker/tests/index.test-helpers.js'
import type { Capabilities, CapabilityKind, Grant, Manifest } from '../../../contracts/index.js'
import type { CodeGrantShow } from '../code-grant-request.js'
import { GivenRecord } from '../given-record.js'
import { createGivenSites } from '../given-sites.js'
import type { GivenSites } from '../given-sites.js'
import type { InstallConsentPrompt } from '../install-consent.js'
import type { ConsentPrompt } from '../request-grant.js'
import type { CapabilityPromptPrompt } from '../update-outcomes.js'

const SITE = 'https://listed.eth'
const OTHER = 'https://other.eth'
const LISTED: Capabilities = { trust: { score: true }, id: { curves: ['P-256'] }, net: { https: { connect: ['api.example.com:443'] } } }
const KINDS: readonly CapabilityKind[] = ['trust.score', 'id', 'https.connect']
const caller: CodeGrantCaller = { window: () => undefined, stillOn: () => true, contents: () => ({ id: 7 }) }
const signal = new AbortController().signal

const code = (name: string, groups: readonly string[], extra: Partial<PlanCode> = {}): PlanCode =>
  ({ code: name, known: true, declined: false, groups: groups.map((id) => ({ id, words: id, risk: 2, section: 'read', alreadyGranted: false })), ...extra }) as PlanCode
const planOf = (origin: string, ...codes: PlanCode[]): CodeGrantPlan => ({ origin, codes, unasked: true })

interface Setup {
  readonly given: GivenSites
  readonly held: Array<{ code: string, group: string }>
  readonly capabilities: Set<string>
  /** What the broker says once `held` has changed. */
  readonly changed: (scope?: 'capability' | 'code') => void
  readonly named: ReturnType<typeof vi.fn<(origin: string, tab: number | undefined) => Promise<boolean>>>
  readonly declines: Set<string>
}

function setup (options: { held?: Array<{ code: string, group: string }>, saved?: readonly string[], manifest?: Manifest } = {}): Setup {
  const held = options.held ?? []
  const listeners: Array<(origin: string, scope?: 'capability' | 'code') => void> = []
  const named = vi.fn<(origin: string, tab: number | undefined) => Promise<boolean>>(async () => true)
  const declines = new Set<string>()
  const capabilities = new Set<string>()
  const given = createGivenSites({
    sites: new Map([[SITE, { capabilities: LISTED, standards: { IPFS_0_3: ['read'], LLM_0_1: ['respond'] } }]]),
    broker: {
      app: {
        manifest: async () => options.manifest ?? manifestWith(LISTED),
        grants: async (origin) => (origin === SITE ? [...capabilities].map((capability) => ({ capability })) : []) as unknown as readonly Grant[],
        persistedAppsSync: () => [{ origin: SITE, appName: undefined, pickedPaths: {}, grants: Object.fromEntries((options.saved ?? []).map((kind) => [kind, { patterns: [], grantedAt: 1 }])) }]
      },
      use: { granted: (origin) => (origin === SITE ? held : []) as unknown as readonly CodeGrant[] },
      onGrantsChanged: (listener) => { listeners.push(listener); return () => {} }
    },
    record: new GivenRecord(),
    named,
    refused: (origin) => declines.has(origin)
  })
  return { given, held, capabilities, changed: (scope = 'code') => { for (const listener of listeners) listener(SITE, scope) }, named, declines }
}

const ALL_ON: CodeGrantAnswer = { decision: 'remembered', groups: [] }

it('says what the list gives a site, held or not', () => {
  const { given } = setup()
  expect([given.gives(SITE, 'trust.score'), given.gives(SITE, 'fs'), given.gives(OTHER, 'trust.score')]).toEqual([true, false, false])
})

describe('the first question of a site', () => {
  it('is answered yes without being drawn when the list holds all it asks, codes included', async () => {
    const { given, named } = setup()
    const ask = vi.fn<InstallConsentPrompt>()
    const answer = await given.install(ask)(SITE, manifestWith(LISTED), KINDS, caller, planOf(SITE, code('IPFS_0_3', ['read'])))
    expect(answer).toEqual({ capabilities: KINDS, codes: [{ code: 'IPFS_0_3', groups: ['read'] }] })
    expect(ask).not.toHaveBeenCalled()
    expect(named).toHaveBeenCalledWith(SITE, 7)
  })

  it.each<[string, Capabilities, readonly CapabilityKind[]]>([
    ['a capability the list does not name', { ...LISTED, fs: {} }, [...KINDS, 'fs']],
    ['a host past the listed one', { ...LISTED, net: { https: { connect: ['api.example.com:443', 'evil.example:443'] } } }, KINDS],
    ['a curve past the listed one', { ...LISTED, id: { curves: ['P-256', 'secp256k1'] } }, KINDS]
  ])('is drawn whole, and answered by the person, for %s', async (_what, capabilities, kinds) => {
    const { given } = setup()
    const ask = vi.fn<InstallConsentPrompt>(async () => [])
    expect(await given.install(ask)(SITE, manifestWith(capabilities), kinds, caller)).toEqual([])
    expect(ask).toHaveBeenCalledWith(SITE, manifestWith(capabilities), kinds, caller)
  })

  it('is not drawn for the groups of a declared code the list lacks, which are left for the site to ask for', async () => {
    const ask = vi.fn<InstallConsentPrompt>()
    const plan = planOf(SITE, code('IPFS_0_3', ['read', 'publish']), code('ETH_0_1', ['sign']), code('XMR_0_1', [], { known: false }))
    expect(await setup().given.install(ask)(SITE, manifestWith(LISTED), KINDS, caller, plan)).toEqual({ capabilities: KINDS, codes: [{ code: 'IPFS_0_3', groups: ['read'] }] })
    expect(ask).not.toHaveBeenCalled()
  })

  it('is drawn when the page is not the one its name leads to, and for any other site', async () => {
    const { given, named } = setup()
    const ask = vi.fn<InstallConsentPrompt>(async () => [])
    named.mockResolvedValue(false)
    await given.install(ask)(SITE, manifestWith(LISTED), KINDS, caller)
    expect(ask).toHaveBeenCalledTimes(1)
    named.mockResolvedValue(true)
    await given.install(ask)(OTHER, manifestWith(LISTED), KINDS, caller)
    expect(ask).toHaveBeenCalledTimes(2)
  })
})

describe('a refusal of the whole site', () => {
  const none = vi.fn<InstallConsentPrompt>(async () => [])

  it('is the person\'s answer from then on: "Ask again" draws the question, whether they refused it here or before the site was listed', async () => {
    const here = setup()
    here.named.mockResolvedValueOnce(false)
    await here.given.install(none)(SITE, manifestWith(LISTED), KINDS, caller)
    const before = setup()
    before.declines.add(SITE)
    before.given.noteRefusals()
    before.declines.clear()
    for (const { given } of [here, before]) {
      const ask = vi.fn<InstallConsentPrompt>(async () => null)
      await given.install(ask)(SITE, manifestWith(LISTED), KINDS, caller)
      expect(ask).toHaveBeenCalledOnce()
      given.reset(SITE)
      await given.install(ask)(SITE, manifestWith(LISTED), KINDS, caller)
      expect(ask).toHaveBeenCalledOnce()
    }
  })

  it('is not a dismissal, nor an answer that let the site in for less', async () => {
    for (const answer of [null, ['id'] as const]) {
      const { given, named } = setup()
      named.mockResolvedValueOnce(false)
      await given.install(async () => answer)(SITE, manifestWith(LISTED), KINDS, caller)
      const ask = vi.fn<InstallConsentPrompt>()
      await given.install(ask)(SITE, manifestWith(LISTED), KINDS, caller)
      expect(ask).not.toHaveBeenCalled()
    }
  })
})

describe('a capability the site held and holds no more', () => {
  it.each(['held in this run', 'held when the browser started'])('is the person\'s to give, at every question, though nothing recorded a refusal: %s', async (when) => {
    const now = setup(when === 'held in this run' ? {} : { saved: ['id'] })
    if (when === 'held in this run') {
      now.capabilities.add('id')
      now.changed('capability')
      await vi.waitFor(async () => { now.capabilities.clear(); expect(await now.given.request(async () => 'denied')(SITE, 'id', [], caller)).toBe('denied') })
    }
    expect(await now.given.request(async () => 'denied')(SITE, 'id', [], caller)).toBe('denied')
    expect(await now.given.request(async () => 'denied')(SITE, 'trust.score', [], caller)).toBe(true)
    expect(await now.given.update(async () => false)(SITE, manifestWith(LISTED), { id: [] }, caller)).toBe(false)
    const ask = vi.fn<InstallConsentPrompt>(async () => null)
    await now.given.install(ask)(SITE, manifestWith(LISTED), KINDS, caller)
    expect(ask).toHaveBeenCalledOnce()
  })
})

describe('the question of an update, and of requestGrant', () => {
  const requested = { 'trust.score': [], id: [], 'https.connect': ['api.example.com:443'] }

  it('are answered yes for what the list holds', async () => {
    const { given } = setup()
    const update = vi.fn<CapabilityPromptPrompt>()
    const request = vi.fn<ConsentPrompt>()
    expect(await given.update(update)(SITE, manifestWith(LISTED), requested, caller)).toBe(true)
    expect(await given.request(request)(SITE, 'trust.score', [], caller)).toBe(true)
    expect(update).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()
  })

  it('are drawn for more than the list holds, for a page that is not the one the name leads to and for any other site', async () => {
    const update = vi.fn<CapabilityPromptPrompt>(async () => false)
    const request = vi.fn<ConsentPrompt>(async () => 'denied')
    const wider = { ...LISTED, fs: {} }
    const { given, named } = setup({ manifest: manifestWith(wider) })
    expect(await given.update(update)(SITE, manifestWith(wider), { ...requested, fs: [] }, caller)).toBe(false)
    expect(await given.request(request)(SITE, 'fs', [], caller)).toBe('denied')
    expect(await given.update(update)(OTHER, manifestWith(LISTED), requested, caller)).toBe(false)
    expect(await given.request(request)(OTHER, 'trust.score', [], caller)).toBe('denied')
    named.mockResolvedValue(false)
    expect(await given.update(update)(SITE, manifestWith(LISTED), requested, caller)).toBe(false)
    expect(await given.request(request)(SITE, 'trust.score', [], caller)).toBe('denied')
  })
})

describe('the question of orivon.use', () => {
  const asks = (given: GivenSites, show: CodeGrantShow, plan = planOf(SITE, code('LLM_0_1', ['respond']))): Promise<CodeGrantAnswer> => given.use(show)(SITE, plan, caller, signal)

  it('is answered yes, for good, for what the list holds, declared by the manifest or not', async () => {
    const show = vi.fn<CodeGrantShow>()
    expect(await asks(setup().given, show)).toEqual({ decision: 'remembered', groups: [{ code: 'LLM_0_1', groups: ['respond'] }] })
    expect(show).not.toHaveBeenCalled()
  })

  it('is the person\'s again once the group was held and is gone, whoever gave it: they switched it off', async () => {
    const show = vi.fn<CodeGrantShow>(async () => ALL_ON)
    const now = setup()
    now.held.push({ code: 'LLM_0_1', group: 'respond' })
    now.changed()
    now.held.length = 0
    now.changed()
    await asks(now.given, show)
    expect(show).toHaveBeenCalledTimes(1)

    const before = setup({ held: [{ code: 'LLM_0_1', group: 'respond' }] })
    before.held.length = 0
    before.changed()
    await asks(before.given, show)
    expect(show).toHaveBeenCalledTimes(2)
  })

  it('stays the person\'s after they answered it once, and is the list\'s again after a reset of the site or of all', async () => {
    const { given, named } = setup()
    const show = vi.fn<CodeGrantShow>(async () => ({ decision: 'not-now', groups: [] }))
    named.mockResolvedValueOnce(false)
    await asks(given, show)
    await asks(given, show)
    expect(show).toHaveBeenCalledTimes(2)

    given.reset(SITE)
    expect((await asks(given, show)).decision).toBe('remembered')
    named.mockResolvedValueOnce(false)
    await asks(given, show)
    given.reset()
    expect((await asks(given, show)).decision).toBe('remembered')
    expect(show).toHaveBeenCalledTimes(3)
  })

  it('is drawn whole for a group, a code or a standard the list does not name', async () => {
    for (const plan of [planOf(SITE, code('IPFS_0_3', ['read', 'publish'])), planOf(SITE, code('LLM_0_1', ['respond']), code('ETH_0_1', ['sign'])), planOf(SITE, code('LLM_0_1', ['respond']), code('XMR_0_1', [], { known: false }))]) {
      const show = vi.fn<CodeGrantShow>(async () => ALL_ON)
      await asks(setup().given, show, plan)
      expect(show).toHaveBeenCalledWith(SITE, plan, caller, signal)
    }
  })

  it('is drawn for a site whose first question the person closed with every switch off', async () => {
    const { given, declines } = setup()
    declines.add(SITE)
    const show = vi.fn<CodeGrantShow>(async () => ALL_ON)
    await asks(given, show)
    expect(show).toHaveBeenCalledOnce()
  })

  it('gives nothing for a group switched off this visit, and asks about the rest', async () => {
    const plan = planOf(SITE, code('IPFS_0_3', ['read']), code('LLM_0_1', ['respond'], { declined: true }))
    expect((await asks(setup().given, vi.fn<CodeGrantShow>(), plan)).groups).toEqual([{ code: 'IPFS_0_3', groups: ['read'] }])
  })
})
