import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { providesOf } from '../../../integrations/dependency-graph.js'
import type { FirstManifestApp } from '../../../loader/index.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { createPageTracker } from '../../children/page-tracker.js'
import type { HostSpec } from '../../integration-host/host-pool.js'
import type { CodeProvider } from '../../standards/standard-router.js'
import { holdsPrincipal } from '../held-principal.js'
import type { IntegrationBundles } from '../integration-bundles.js'
import { createIntegrationsService } from '../integrations-service.js'
import { ForgetOwed } from '../choices-owed.js'
import { createOnTheFlyChoices } from '../on-the-fly-choices.js'
import type { OnTheFlyChoice, OnTheFlyChoices } from '../on-the-fly-choices.js'
import { SCORE_WAIT_MS, createOnTheFly, declarationCheck } from '../on-the-fly.js'
import type { OnTheFlyDeps, OnTheFlyOffer } from '../on-the-fly.js'
import { OTHER_ORIGIN, ORIGIN, profile } from './support.js'

const PRICE: Integration = { type: 'network-node', id: 'price', name: 'Price node', codes: ['BTC_PRICE_0_1'], entry: 'node.html', onTheFly: true }
const PROTO: Integration = { type: 'protocol', id: 'proto', name: 'Fixture protocol', schemes: ['fixproto'], followsNames: true, loadingScreen: { title: 'Reading' }, entry: 'protocol.html', onTheFly: true }
const NOT_FLY: Integration = { type: 'network-node', id: 'plain', name: 'Plain node', codes: ['BTC_NET_0_1'], entry: 'node.html' }
const RESOLVER: Integration = { type: 'name-resolution', id: 'names', name: 'Names', namespaces: ['.sol', '.bonk'], entry: 'names.html', onTheFly: true }
const NODE = integrationPrincipal(ORIGIN, 'price') ?? ''

const readOf = (integrations: readonly Integration[], cid = 'bafyroot'): FirstManifestApp =>
  ({ kind: 'app', canonicalOrigin: ORIGIN, manifest: { integrations } as never, bytes: new Uint8Array([1]), content: { cid, via: 'ipfs', pointersVerified: true } })

interface Rig {
  readonly otf: ReturnType<typeof createOnTheFly>
  readonly pages: ReturnType<typeof createPageTracker>
  readonly choices: ReturnType<typeof createOnTheFlyChoices>
  readonly calls: string[]
  readonly site: { integrations: readonly Integration[], cid: string, served: string | undefined, installed: Set<Principal>, refusals: Array<{ code: string, words: string }> }
  readonly staging: { fail: boolean, hold: Promise<void> | undefined }
}

function rig (over: Partial<OnTheFlyDeps> = {}): Rig {
  const pages = createPageTracker()
  pages.recordPageOpened(ORIGIN)
  const choices = createOnTheFlyChoices(null)
  const calls: string[] = []
  const site: Rig['site'] = { integrations: [PRICE, NOT_FLY, RESOLVER], cid: 'bafyroot', served: 'bafyroot', installed: new Set(), refusals: [] }
  const staging: Rig['staging'] = { fail: false, hold: undefined }
  const bundles: OnTheFlyDeps['bundles'] = {
    stage: vi.fn(async () => {
      calls.push('stage')
      await staging.hold
      return (staging.fail ? { ok: false, reason: 'offline' } : { ok: true, discard: async () => { calls.push('discard') } }) as never
    }),
    hasFetched: vi.fn(() => true),
    pin: vi.fn(async () => ({ ok: true as const, bundleHash: 'f'.repeat(64) })),
    bundleStorageFor: vi.fn(() => ({}) as never),
    release: vi.fn(async (origin: string) => { calls.push(`release ${origin}`) })
  } satisfies Pick<IntegrationBundles, 'stage' | 'hasFetched' | 'pin' | 'bundleStorageFor' | 'release'>
  const otf = createOnTheFly({
    choices,
    servedRoot: async () => site.served,
    read: async () => readOf(site.integrations, site.cid),
    check: () => site.refusals as never,
    isInstalled: (principal) => site.installed.has(principal),
    pages,
    bundles,
    endHost: async (principal) => { calls.push(`end ${principal}`) },
    endVisit: (principal) => { calls.push(`visit ${principal}`) },
    forgetGrants: (principal) => { calls.push(`forget ${principal}`) },
    providerFor: (choice): CodeProvider => ({ id: `integration:${choice.origin}#${choice.declarationId}`, name: choice.name, where: 'here', codes: choice.codes, call: async () => 'answer' }),
    provides: (declaration) => Object.fromEntries(providesOf(declaration).map((code) => [code, ['price']])),
    levelOf: async () => 3,
    ...over
  })
  return { otf, pages, choices, calls, site, staging }
}

const none = (): boolean => false
const SITE = ORIGIN
async function chosen (r: Rig, integration: Integration = PRICE): Promise<void> {
  const [offer] = await r.otf.offersFor(ORIGIN, integration.type === 'name-resolution' ? 'NAMES_0_1' : 'BTC_PRICE_0_1')
  if (offer === undefined) throw new Error('no offer')
  r.otf.choose(ORIGIN, offer)
}

describe('the choice of a site\'s own integration', () => {
  it('says whether the store kept it, since one it refused does not stand and the person must be told', async () => {
    const kept = rig()
    const [offer] = await kept.otf.offersFor(ORIGIN, 'BTC_PRICE_0_1')
    expect(kept.otf.choose(ORIGIN, offer as OnTheFlyOffer)).toBe(true)
    const refused = rig({ choices: { ...createOnTheFlyChoices(null), put: () => false } })
    expect(refused.otf.choose(ORIGIN, offer as OnTheFlyOffer)).toBe(false)
    expect(refused.otf.providersFor('BTC_PRICE_0_1', SITE, none)).toEqual([])
  })
})

describe('the start the person\'s choice begins', () => {
  // The start the app wires: the files are prepared as a call prepares them.
  function starting (over: Partial<OnTheFlyDeps> = {}): { r: Rig, logs: string[], settle: () => Promise<void> } {
    const logs: string[] = []
    const late: { r?: Rig } = {}
    const r = late.r = rig({ start: async (principal) => { await late.r?.otf.prepare(principal) }, log: (message) => { logs.push(message) }, ...over })
    return { r, logs, settle: async () => { for (let turn = 0; turn < 20; turn++) await Promise.resolve() } }
  }

  it('prepares the host of the chosen integration at once, and the call that follows joins it instead of fetching the files again', async () => {
    const { r, logs, settle } = starting()
    await chosen(r)
    expect(r.otf.hostSpecOf(NODE)).toBeNull()
    r.otf.startChosen(ORIGIN, 'price')
    await settle()
    expect(r.otf.hostSpecOf(NODE)).toMatchObject({ principal: NODE, kind: 'on-the-fly' })
    await r.otf.prepare(NODE)
    expect(r.calls.filter((call) => call === 'stage')).toHaveLength(1)
    expect(logs).toEqual([])
  })

  it('logs a start that fails once, never throws, and leaves the next call to start the host as it would have', async () => {
    const { r, logs, settle } = starting()
    await chosen(r)
    r.staging.fail = true
    r.otf.startChosen(ORIGIN, 'price')
    await settle()
    expect(logs).toHaveLength(1)
    expect(logs[0]).toContain(NODE)
    expect(logs[0]).toContain('offline')
    expect(r.otf.hostSpecOf(NODE)).toBeNull()
    r.staging.fail = false
    await r.otf.prepare(NODE)
    expect(r.otf.hostSpecOf(NODE)).not.toBeNull()
    expect(logs).toHaveLength(1)
  })

  it('starts nothing for a declaration no one chose (and says so once), and nothing when no start is wired', async () => {
    const unchosen = starting()
    unchosen.r.otf.startChosen(ORIGIN, 'price')
    await unchosen.settle()
    expect(unchosen.r.otf.hostSpecOf(NODE)).toBeNull()
    expect(unchosen.logs).toHaveLength(1)
    const bare = rig()
    await chosen(bare)
    expect(() => { bare.otf.startChosen(ORIGIN, 'price') }).not.toThrow()
    expect(bare.otf.hostSpecOf(NODE)).toBeNull()
  })
})

describe('what a site offers to run on the fly', () => {
  it('says of a protocol what it serves, so the sheet and the scope it opens can be made from the offer alone', async () => {
    const r = rig()
    r.site.integrations = [PROTO]
    const [offer] = await r.otf.offersFor(ORIGIN, 'PROTOCOL_0_1')
    expect(offer).toMatchObject({ declarationId: 'proto', name: 'Fixture protocol', codes: ['PROTOCOL_0_1'], protocol: { schemes: ['fixproto'], followsNames: true, loadingScreen: { title: 'Reading' } } })
    expect(offer?.keys).toBeUndefined()
  })

  it('says of a protocol that reaches a program on this computer so, from its declaration alone, and says nothing of one that reaches public hosts', async () => {
    const reaching = (capabilities: Integration['capabilities']): Integration => ({ ...PROTO, id: 'reaching', capabilities }) as Integration
    const r = rig()
    r.site.integrations = [reaching({ net: { tcp: { connect: ['localhost:24451'] } } }), { ...reaching({ net: { tcp: { listen: { local: ['24451'] } } } }), id: 'listening' } as Integration, { ...reaching({ net: { https: { connect: ['gateway.example:443'] } } }), id: 'public' } as Integration]
    const offers = await r.otf.offersFor(ORIGIN, 'PROTOCOL_0_1')
    const marked = (id: string) => offers.find((each) => each.declarationId === id)?.protocol
    expect(marked('reaching')).toMatchObject({ reachesNode: true })
    expect(marked('listening')).toMatchObject({ reachesNode: true })
    expect(marked('public')).toBeDefined()
    expect(marked('public')).not.toHaveProperty('reachesNode')
  })

  it('says whether a choice is kept for exactly the declaration the site makes now', async () => {
    const r = rig()
    const [offer] = await r.otf.offersFor(ORIGIN, 'BTC_PRICE_0_1')
    expect(r.otf.chosen(ORIGIN, 'price', declarationHashOf(PRICE))).toBe(false)
    r.otf.choose(ORIGIN, offer as OnTheFlyOffer)
    expect(r.otf.chosen(ORIGIN, 'price', declarationHashOf(PRICE))).toBe(true)
    expect(r.otf.chosen(ORIGIN, 'price', 'another hash')).toBe(false)
    expect(r.otf.chosen(OTHER_ORIGIN, 'price', declarationHashOf(PRICE))).toBe(false)
  })

  it('offers the declarations marked onTheFly that answer the code, with the site\'s score', async () => {
    const r = rig()
    expect(await r.otf.offersFor(ORIGIN, 'BTC_PRICE_0_1')).toEqual([{ declarationId: 'price', declarationHash: declarationHashOf(PRICE), name: 'Price node', codes: ['BTC_PRICE_0_1'], level: 3 }])
  })

  it('offers the integration with no score when the lookup is slow or fails, so the sheet is not held up by it', async () => {
    vi.useFakeTimers()
    try {
      const slow = rig({ levelOf: () => new Promise(() => {}) })
      const waiting = slow.otf.offersFor(ORIGIN, 'BTC_PRICE_0_1')
      await vi.advanceTimersByTimeAsync(SCORE_WAIT_MS)
      expect((await waiting).map((offer) => offer.level)).toEqual([undefined])
    } finally {
      vi.useRealTimers()
    }
    const failing = rig({ levelOf: async () => { throw new Error('offline') } })
    expect((await failing.otf.offersFor(ORIGIN, 'BTC_PRICE_0_1')).map((offer) => offer.level)).toEqual([undefined])
  })

  it('offers a code asked with a profile for its module', async () => {
    const r = rig({ levelOf: async () => null })
    r.site.integrations = [{ ...PRICE, codes: ['BTC_PRICE_0_1'] }]
    expect((await r.otf.offersFor(ORIGIN, 'BTC_PRICE_0_1_READONLY')).map((offer) => offer.level)).toEqual([null])
  })

  it('keeps the keys of a resolver, which the router matches one by one', async () => {
    const r = rig()
    expect((await r.otf.offersFor(ORIGIN, 'NAMES_0_1'))[0]?.keys).toEqual(['.sol', '.bonk'])
  })

  it.each([
    ['a declaration that is not marked onTheFly', (r: Rig) => { r.site.integrations = [NOT_FLY] }, 'BTC_NET_0_1'],
    ['a declaration that is not a page', (r: Rig) => { r.site.integrations = [{ ...PRICE, hosting: 'component', module: 'a.wasm', hash: 'a'.repeat(64) } as Integration] }, 'BTC_PRICE_0_1'],
    ['a code it does not answer', () => undefined, 'ETH_NET_0_1'],
    ['a declaration the checks refuse', (r: Rig) => { r.site.refusals.push({ code: 'not-runnable', words: 'no' }) }, 'BTC_PRICE_0_1'],
    ['an integration the person installed', (r: Rig) => { r.site.installed.add(NODE) }, 'BTC_PRICE_0_1'],
    ['a site with no page open', (r: Rig) => { r.pages.recordPageClosed(ORIGIN) }, 'BTC_PRICE_0_1']
  ])('offers nothing for %s', async (_what, set, code) => {
    const r = rig()
    set(r)
    expect(await r.otf.offersFor(ORIGIN, code)).toEqual([])
  })

  it('offers nothing when the site cannot be read', async () => {
    const r = rig({ read: async () => undefined })
    expect(await r.otf.offersFor(ORIGIN, 'BTC_PRICE_0_1')).toEqual([])
  })
})

describe('who is answered by a choice', () => {
  it('answers the site and its own on-the-fly integration, for a code no browser-wide provider has', async () => {
    const r = rig()
    await chosen(r)
    expect(r.otf.providersFor('BTC_PRICE_0_1', SITE, none).map((provider) => provider.id)).toEqual([NODE])
    expect(r.otf.providersFor('BTC_PRICE_0_1', NODE, none).map((provider) => provider.id)).toEqual([NODE])
  })

  it.each([
    ['another site', OTHER_ORIGIN],
    ['the browser', 'internal:browser'],
    ['the verifier', 'internal:verifier'],
    ['an installed integration of the same site', integrationPrincipal(ORIGIN, 'installed') ?? ''],
    ['an integration of another site with the same id', integrationPrincipal(OTHER_ORIGIN, 'price') ?? ''],
    ['no caller', undefined],
    ['something that only looks like the site', `${ORIGIN}#x`]
  ])('does not answer %s', async (_who, caller) => {
    const r = rig()
    await chosen(r)
    expect(r.otf.providersFor('BTC_PRICE_0_1', caller, none)).toEqual([])
  })

  it('does not answer an installed integration that holds the principal of the choice, and never again once it is installed', async () => {
    const r = rig()
    await chosen(r)
    r.site.installed.add(NODE)
    expect(r.otf.providersFor('BTC_PRICE_0_1', SITE, none)).toEqual([])
    expect(r.otf.providersFor('BTC_PRICE_0_1', NODE, none)).toEqual([])
  })

  it('does not answer for another module code', async () => {
    const r = rig()
    await chosen(r)
    expect(r.otf.providersFor('BTC_NET_0_1', SITE, none)).toEqual([])
  })

  it('leaves a code to the browser-wide provider, in whatever state that provider is in', async () => {
    const r = rig()
    await chosen(r)
    const asked: Array<string | undefined> = []
    expect(r.otf.providersFor('BTC_PRICE_0_1', SITE, (key) => { asked.push(key); return true })).toEqual([])
    expect(asked).toEqual([undefined])
  })

  it('answers a keyed code only for the keys the browser has nobody for', async () => {
    const r = rig()
    await chosen(r, RESOLVER)
    const [only] = r.otf.providersFor('NAMES_0_1', SITE, (key) => key === '.sol')
    expect(only?.keys).toEqual(['.bonk'])
    expect(r.otf.providersFor('NAMES_0_1', SITE, () => true)).toEqual([])
    expect(r.otf.providersFor('NAMES_0_1', SITE, none)[0]?.keys).toEqual(['.sol', '.bonk'])
  })

  it('answers nobody while the site has no page', async () => {
    const r = rig()
    await chosen(r)
    r.pages.recordPageClosed(ORIGIN)
    expect(r.otf.providersFor('BTC_PRICE_0_1', SITE, none)).toEqual([])
  })

  it('is the same to a site that has no choice, whether or not another site has one', async () => {
    const r = rig()
    r.pages.recordPageOpened(OTHER_ORIGIN)
    const before = r.otf.providersFor('BTC_PRICE_0_1', OTHER_ORIGIN, none)
    await chosen(r)
    expect(r.otf.providersFor('BTC_PRICE_0_1', OTHER_ORIGIN, none)).toEqual(before)
    r.pages.recordPageClosed(ORIGIN)
    expect(r.otf.providersFor('BTC_PRICE_0_1', OTHER_ORIGIN, none)).toEqual(before)
  })
})

describe('starting the host', () => {
  it('reads the declaration, checks it again, fetches the files and hands the pool a spec of an on-the-fly host', async () => {
    const r = rig()
    await chosen(r)
    expect(r.otf.hostSpecOf(NODE)).toBeNull()
    await r.otf.prepare(NODE)
    const spec = r.otf.hostSpecOf(NODE) as HostSpec
    expect(spec).toMatchObject({ principal: NODE, origin: ORIGIN, declarationId: 'price', kind: 'on-the-fly', allowedInPrivate: true, background: false, egress: false, tunnel: false, provides: { BTC_PRICE_0_1: ['price'] }, entryUrl: `${ORIGIN}/node.html` })
    expect(spec.source.bundleHash).toBe('f'.repeat(64))
    expect(r.otf.declaredOf(NODE)).toEqual({ provides: ['BTC_PRICE_0_1'], uses: [] })
  })

  it('does not fetch the files again for a host that is prepared', async () => {
    const r = rig()
    await chosen(r)
    await r.otf.prepare(NODE)
    await r.otf.prepare(NODE)
    expect(r.calls.filter((call) => call === 'stage')).toHaveLength(1)
  })

  it('refuses an integration nobody chose, and one that is not an integration', async () => {
    const r = rig()
    await expect(r.otf.prepare(NODE)).rejects.toThrow('was not chosen')
    await expect(r.otf.prepare(ORIGIN)).rejects.toThrow('not an integration')
  })

  it('refuses while the site has no page open, and starts nothing', async () => {
    const r = rig()
    await chosen(r)
    r.pages.recordPageClosed(ORIGIN)
    await expect(r.otf.prepare(NODE)).rejects.toThrow('no page open')
    expect(r.calls).toEqual([])
    expect(r.otf.hostSpecOf(NODE)).toBeNull()
  })

  it('refuses a declaration the checks refuse now, such as one the kill switch turned off', async () => {
    const r = rig()
    await chosen(r)
    r.site.refusals.push({ code: 'revoked', words: 'Orivon turned it off.' })
    await expect(r.otf.prepare(NODE)).rejects.toThrow('Orivon turned it off.')
    expect(r.otf.hostSpecOf(NODE)).toBeNull()
  })

  it('refuses a call to a running host whose declaration the checks refuse now, and ends the host', async () => {
    const r = rig()
    await chosen(r)
    await r.otf.prepare(NODE)
    r.site.refusals.push({ code: 'revoked', words: 'Orivon turned it off.' })
    await expect(r.otf.prepare(NODE)).rejects.toThrow('Orivon turned it off.')
    expect(r.otf.hostSpecOf(NODE)).toBeNull()
    expect(r.calls).toContain(`end ${NODE}`)
    await expect(r.otf.prepare(NODE)).rejects.toThrow('Orivon turned it off.')
    expect(r.calls.filter((call) => call === 'stage')).toHaveLength(1)
  })

  it('forgets the choice of a site that declares the integration differently now, so it is chosen again and never started unasked', async () => {
    const r = rig()
    await chosen(r)
    r.site.integrations = [{ ...PRICE, name: 'Price node 2' }]
    await expect(r.otf.prepare(NODE)).rejects.toThrow('differently')
    expect(r.choices.get(ORIGIN, 'price')).toBeUndefined()
    expect(r.otf.providersFor('BTC_PRICE_0_1', SITE, none)).toEqual([])
    expect(r.calls).toEqual([])
  })

  it('forgets the choice when the declaration is gone, and refuses a site that cannot be read', async () => {
    const r = rig()
    await chosen(r)
    r.site.integrations = []
    await expect(r.otf.prepare(NODE)).rejects.toThrow('differently')
    const unread = rig({ read: async () => undefined })
    unread.choices.put({ origin: ORIGIN, declarationId: 'price', declarationHash: declarationHashOf(PRICE), name: 'x', codes: ['BTC_PRICE_0_1'] })
    await expect(unread.otf.prepare(NODE)).rejects.toThrow('cannot be read')
  })

  it('refuses a declaration that is no longer a page or no longer marked onTheFly', async () => {
    const changed: Integration = { ...PRICE, onTheFly: false }
    const r = rig()
    await chosen(r)
    r.choices.put({ ...r.choices.get(ORIGIN, 'price') as OnTheFlyChoice, declarationHash: declarationHashOf(changed) })
    r.site.integrations = [changed]
    await expect(r.otf.prepare(NODE)).rejects.toThrow('it is not one that runs on the fly')
  })

  it('refuses a failed fetch and starts nothing', async () => {
    const r = rig()
    await chosen(r)
    r.staging.fail = true
    await expect(r.otf.prepare(NODE)).rejects.toThrow('offline')
    expect(r.otf.hostSpecOf(NODE)).toBeNull()
  })

  it('answers while a page is open and not after the last one closes: the host is ended, its grants and files with it', async () => {
    const r = rig()
    await chosen(r)
    await r.otf.prepare(NODE)
    r.pages.recordPageClosed(ORIGIN)
    await vi.waitFor(() => { expect(r.calls).toContain(`release ${ORIGIN}`) })
    expect(r.calls.slice(-3)).toEqual([`end ${NODE}`, `visit ${NODE}`, `release ${ORIGIN}`])
    expect(r.otf.hostSpecOf(NODE)).toBeNull()
    expect(r.otf.providersFor('BTC_PRICE_0_1', SITE, none)).toEqual([])
    expect(r.choices.get(ORIGIN, 'price')).toBeDefined()
  })

  it('ends only when the last of two pages closes', async () => {
    const r = rig()
    r.pages.recordPageOpened(ORIGIN)
    await chosen(r)
    await r.otf.prepare(NODE)
    r.pages.recordPageClosed(ORIGIN)
    await Promise.resolve()
    expect(r.otf.hostSpecOf(NODE)).not.toBeNull()
    r.pages.recordPageClosed(ORIGIN)
    await vi.waitFor(() => { expect(r.otf.hostSpecOf(NODE)).toBeNull() })
  })

  it('does not start a host for a call still in flight when the last page closed', async () => {
    const r = rig()
    await chosen(r)
    let release: () => void = () => {}
    r.staging.hold = new Promise<void>((resolve) => { release = resolve })
    const starting = r.otf.prepare(NODE)
    const refused = expect(starting).rejects.toThrow('no page open')
    await vi.waitFor(() => { expect(r.calls).toContain('stage') })
    r.pages.recordPageClosed(ORIGIN)
    release()
    await refused
    expect(r.otf.hostSpecOf(NODE)).toBeNull()
    expect(r.calls).toContain(`release ${ORIGIN}`)
  })

  it('stops at a reload, which passes through zero, and starts cleanly for the page after it', async () => {
    const r = rig()
    await chosen(r)
    await r.otf.prepare(NODE)
    r.pages.recordPageClosed(ORIGIN)
    r.pages.recordPageOpened(ORIGIN)
    await vi.waitFor(() => { expect(r.calls).toContain(`end ${NODE}`) })
    expect(r.otf.hostSpecOf(NODE)).toBeNull()
    await r.otf.prepare(NODE)
    expect(r.otf.hostSpecOf(NODE)).not.toBeNull()
    expect(r.calls.filter((call) => call === 'stage')).toHaveLength(2)
    // Armed again: the second page ends it too.
    r.pages.recordPageClosed(ORIGIN)
    await vi.waitFor(() => { expect(r.otf.hostSpecOf(NODE)).toBeNull() })
  })

  it('keeps answering the page that loaded its files after the name moves, and refuses a page that loaded the files the name leads to now', async () => {
    const r = rig()
    await chosen(r)
    await r.otf.prepare(NODE)
    await r.otf.prepare(NODE)
    expect(r.calls.filter((call) => call === 'stage')).toHaveLength(1)
    r.site.cid = 'bafynew'
    r.site.served = 'bafynew'
    await expect(r.otf.prepare(NODE)).rejects.toThrow('other files')
    expect(r.calls.filter((call) => call === 'stage')).toHaveLength(1)
  })

  it('does not start a host from files other than the ones the asking page loaded', async () => {
    const r = rig()
    await chosen(r)
    r.site.cid = 'bafynew'
    await expect(r.otf.prepare(NODE)).rejects.toThrow('other files')
    expect(r.calls).toEqual([])
    expect(r.otf.hostSpecOf(NODE)).toBeNull()
  })

  it('takes the files the name leads to once the last page closed and a page of them is open', async () => {
    const r = rig()
    await chosen(r)
    await r.otf.prepare(NODE)
    r.pages.recordPageClosed(ORIGIN)
    await vi.waitFor(() => { expect(r.otf.hostSpecOf(NODE)).toBeNull() })
    r.site.cid = 'bafynew'
    r.site.served = 'bafynew'
    r.pages.recordPageOpened(ORIGIN)
    await r.otf.prepare(NODE)
    expect(r.calls.filter((call) => call === 'stage')).toHaveLength(2)
  })

  it('does not keep a host started for a choice forgotten while its files were fetched', async () => {
    const r = rig()
    await chosen(r)
    let release: () => void = () => {}
    r.staging.hold = new Promise<void>((resolve) => { release = resolve })
    const starting = r.otf.prepare(NODE)
    const refused = expect(starting).rejects.toThrow('not chosen')
    await vi.waitFor(() => { expect(r.calls).toContain('stage') })
    const forgetting = r.otf.forget(ORIGIN)
    release()
    await refused
    await forgetting
    expect(r.otf.hostSpecOf(NODE)).toBeNull()
    expect(r.calls).toContain(`release ${ORIGIN}`)
  })

  it('starts over when the person chose the declaration again after the site changed it', async () => {
    const r = rig()
    await chosen(r)
    await r.otf.prepare(NODE)
    r.site.integrations = [{ ...PRICE, name: 'Price node 2' }]
    await chosen(r)
    await r.otf.prepare(NODE)
    expect(r.calls.filter((call) => call === `end ${NODE}`)).toHaveLength(1)
    expect(r.calls.filter((call) => call === 'stage')).toHaveLength(2)
    expect(r.otf.hostSpecOf(NODE)).not.toBeNull()
  })

  it('keeps the bundle of a site while another of its integrations runs', async () => {
    const r = rig()
    r.site.integrations = [PRICE, { ...PRICE, id: 'price2', codes: ['BTC_PRICE_0_1'] }]
    const [first, second] = await r.otf.offersFor(ORIGIN, 'BTC_PRICE_0_1')
    r.otf.choose(ORIGIN, first as never)
    r.otf.choose(ORIGIN, second as never)
    const other = integrationPrincipal(ORIGIN, 'price2') ?? ''
    await r.otf.prepare(NODE)
    await r.otf.prepare(other)
    await r.otf.forget(ORIGIN)
    expect(r.calls.filter((call) => call.startsWith('release'))).toEqual([`release ${ORIGIN}`])
    expect(r.calls.filter((call) => call.startsWith('end'))).toHaveLength(2)
  })
})

describe('forgetting', () => {
  it('forget takes a site\'s choices, ends its hosts and waits for them', async () => {
    const r = rig()
    await chosen(r)
    await r.otf.prepare(NODE)
    await r.otf.forget(ORIGIN)
    expect(r.choices.ofSite(ORIGIN)).toEqual([])
    expect(r.calls).toContain(`end ${NODE}`)
    expect(r.calls).toContain(`forget ${NODE}`)
    expect(r.otf.hostSpecOf(NODE)).toBeNull()
    expect(r.otf.providersFor('BTC_PRICE_0_1', SITE, none)).toEqual([])
  })

  describe('when the store wrote its forget down and another part failed', () => {
    const owedForget = (): OnTheFlyChoices => ({ ...createOnTheFlyChoices(null), forget: () => { throw new ForgetOwed('written down') }, forgetAll: () => { throw new ForgetOwed('written down') } })
    const broken = (): never => { throw new Error('the broker is gone') }

    it('reports the failure that was not written down ahead of the one that was, so a clear is not told written down for grants it did not take back', async () => {
      const r = rig({ choices: owedForget(), forgetGrants: broken })
      await chosen(r)
      await expect(r.otf.forget(ORIGIN)).rejects.toThrow('the broker is gone')
      await expect(r.otf.forgetAll()).rejects.toThrow('the broker is gone')
    })

    it('still reports it as written down when nothing else failed', async () => {
      const r = rig({ choices: owedForget() })
      await chosen(r)
      await expect(r.otf.forget(ORIGIN)).rejects.toMatchObject({ owed: true })
      await expect(r.otf.forgetAll()).rejects.toMatchObject({ owed: true })
    })
  })

  it('forget takes back the grants of a chosen integration that never ran, and leaves an installed one\'s alone', async () => {
    const r = rig()
    await chosen(r)
    r.site.installed.add(NODE)
    await r.otf.forget(ORIGIN)
    expect(r.calls.filter((call) => call.startsWith('forget'))).toEqual([])
    r.site.installed.delete(NODE)
    await chosen(r)
    await r.otf.forget(ORIGIN)
    expect(r.calls.filter((call) => call.startsWith('forget'))).toEqual([`forget ${NODE}`])
  })

  it('forget leaves the grants of a chosen integration that a record this build cannot read holds, and the site no longer runs it', async () => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'grants.json'), `{"version":1,"grants":[{ "principal": "${NODE}", "origin": "${ORIGIN}", "declarationId": "price", "type": "teleport", "big": 12345678901234567890 }]}`)
    const service = createIntegrationsService({ userData, privateSession: false, log: () => {} })
    let held = false
    const r = rig({ isInstalled: (principal) => held && holdsPrincipal(service, principal) })
    await chosen(r)
    held = true
    expect(r.otf.providersFor('BTC_PRICE_0_1', SITE, none)).toEqual([])
    expect(r.otf.providersFor('BTC_PRICE_0_1', NODE, none)).toEqual([])
    await r.otf.forget(ORIGIN)
    expect(r.calls.filter((call) => call.startsWith('forget'))).toEqual([])
  })

  describe('when the file of the choices is left as it is', () => {
    /** The store as it answers then: it knows no choice, and refuses a forget. */
    function stuck (): { readonly choices: OnTheFlyChoices, readonly block: () => void } {
      const real = createOnTheFlyChoices(null)
      let blocked = false
      const refuse = (): never => { throw new Error('the file is left as it is') }
      return {
        block: () => { blocked = true },
        choices: {
          ...real,
          ofSite: (origin) => blocked ? [] : real.ofSite(origin),
          sites: () => blocked ? [] : real.sites(),
          forget: (origin, declarationId) => { if (blocked) refuse(); real.forget(origin, declarationId) },
          forgetAll: () => { if (blocked) refuse(); real.forgetAll() }
        }
      }
    }

    it('forget still ends the hosts that run and takes back their grants, and reports the forget of the choices unfinished', async () => {
      const { choices, block } = stuck()
      const r = rig({ choices })
      await chosen(r)
      await r.otf.prepare(NODE)
      block()
      await expect(r.otf.forget(ORIGIN)).rejects.toThrow('left as it is')
      expect(r.calls).toContain(`end ${NODE}`)
      expect(r.calls).toContain(`forget ${NODE}`)
    })

    it('forgetAll ends the hosts that run, takes back their grants, and reports the forget unfinished', async () => {
      const { choices, block } = stuck()
      const r = rig({ choices })
      await chosen(r)
      await r.otf.prepare(NODE)
      block()
      await expect(r.otf.forgetAll()).rejects.toThrow('left as it is')
      expect(r.calls).toContain(`end ${NODE}`)
      expect(r.calls).toContain(`forget ${NODE}`)
    })
  })

  it('forget and forgetAll leave the choice of an integration that a record this build cannot read holds, as they leave its grants, and take the others', async () => {
    const kept = new Set<string>([NODE])
    const r = rig({ isKept: (principal) => kept.has(principal), isKeptByName: (principal) => kept.has(principal) })
    const other = integrationPrincipal(ORIGIN, 'price2') ?? ''
    r.site.integrations = [PRICE, { ...PRICE, id: 'price2' }]
    for (const offer of await r.otf.offersFor(ORIGIN, 'BTC_PRICE_0_1')) r.otf.choose(ORIGIN, offer)
    r.site.installed.add(NODE)
    await r.otf.forget(ORIGIN)
    expect(r.choices.ofSite(ORIGIN).map((choice) => choice.declarationId)).toEqual(['price'])
    expect(r.calls.filter((call) => call.startsWith('forget'))).toEqual([`forget ${other}`])
    await r.otf.forgetAll()
    expect(r.choices.ofSite(ORIGIN).map((choice) => choice.declarationId)).toEqual(['price'])
    kept.clear()
    r.site.installed.delete(NODE)
    await r.otf.forgetAll()
    expect(r.choices.ofSite(ORIGIN)).toEqual([])
  })

  it.each(['forget', 'forgetAll'] as const)('%s leaves what a record holds when the caller says only that a record holds it, since which record cannot be told', async (which) => {
    const r = rig({ isKept: () => true })
    await chosen(r)
    r.site.installed.add(NODE)
    await (which === 'forget' ? r.otf.forget(ORIGIN) : r.otf.forgetAll())
    expect(r.choices.ofSite(ORIGIN).map((choice) => choice.declarationId)).toEqual(['price'])
    expect(r.calls).not.toContain(`forget ${NODE}`)
  })

  it.each(['forget', 'forgetAll'] as const)('%s takes the choice and the grants of an integration that only a record naming no site holds: it keeps the integration from running, and is no site\'s to wait on', async (which) => {
    const r = rig({ isKept: () => true, isKeptByName: () => false })
    await chosen(r)
    r.site.installed.add(NODE)
    await (which === 'forget' ? r.otf.forget(ORIGIN) : r.otf.forgetAll())
    expect(r.choices.ofSite(ORIGIN)).toEqual([])
    expect(r.calls).toContain(`forget ${NODE}`)
  })

  it('forgetAll takes every site\'s choices and endAll keeps them', async () => {
    const r = rig()
    await chosen(r)
    await r.otf.prepare(NODE)
    await r.otf.endAll()
    expect(r.calls).toContain(`end ${NODE}`)
    expect(r.choices.ofSite(ORIGIN)).toHaveLength(1)
    r.choices.put({ origin: OTHER_ORIGIN, declarationId: 'x', declarationHash: 'a'.repeat(64), name: 'x', codes: ['BTC_PRICE_0_1'] })
    await r.otf.forgetAll()
    expect(r.choices.sites()).toEqual([])
  })

  it('a failure to end a host is reported, after the others were tried', async () => {
    let first = true
    const r = rig({ endHost: async () => { if (first) { first = false; throw new Error('did not exit') } } })
    r.site.integrations = [PRICE, { ...PRICE, id: 'price2' }]
    const offers = await r.otf.offersFor(ORIGIN, 'BTC_PRICE_0_1')
    for (const offer of offers) r.otf.choose(ORIGIN, offer)
    await r.otf.prepare(NODE)
    await r.otf.prepare(integrationPrincipal(ORIGIN, 'price2') ?? '')
    await expect(r.otf.forget(ORIGIN)).rejects.toThrow('did not exit')
    expect(r.choices.ofSite(ORIGIN)).toEqual([])
  })

  it('an integration that is installed after its choice leaves the choice and ends the host', async () => {
    const r = rig()
    await chosen(r)
    await r.otf.prepare(NODE)
    r.site.installed.add(NODE)
    await r.otf.reconcile()
    expect(r.choices.get(ORIGIN, 'price')).toBeUndefined()
    expect(r.otf.hostSpecOf(NODE)).toBeNull()
    expect(r.calls).toContain(`end ${NODE}`)
  })

  it('an integration installed while its host is not running still loses the Account use its site gave it', async () => {
    const dropped: string[] = []
    const r = rig({ accountUseOf: () => [NODE, 'integration:other.example#x' as never], dropAccountUse: (principal) => { dropped.push(principal) } })
    r.site.installed.add(NODE)
    await r.otf.reconcile()
    expect(dropped).toEqual([NODE])
  })
})

describe('a running host whose declaration the checks refuse after it started', () => {
  it('is ended by the recheck, with its site still open, and the next call answers unavailable', async () => {
    const r = rig()
    await chosen(r)
    await r.otf.prepare(NODE)
    r.site.refusals.push({ code: 'revoked', words: 'Orivon turned it off.' })
    await r.otf.recheck()
    expect(r.otf.hostSpecOf(NODE)).toBeNull()
    expect(r.calls).toEqual(expect.arrayContaining([`end ${NODE}`, `visit ${NODE}`, `release ${ORIGIN}`]))
    await expect(r.otf.prepare(NODE)).rejects.toThrow('Orivon turned it off.')
    expect(r.calls.filter((call) => call === 'stage')).toHaveLength(1)
  })

  it('leaves a host the checks still pass, and a choice that was never started', async () => {
    const r = rig()
    await chosen(r)
    await r.otf.recheck()
    await r.otf.prepare(NODE)
    await r.otf.recheck()
    expect(r.otf.hostSpecOf(NODE)).not.toBeNull()
    expect(r.calls.filter((call) => call.startsWith('end '))).toEqual([])
  })

  it('ends only the hosts that are refused', async () => {
    const refused = new Set<string>()
    const r = rig({ check: (declaration) => refused.has(declaration.id) ? [{ code: 'revoked', words: 'Orivon turned it off.' }] as never : [] })
    r.site.integrations = [PRICE, { ...PRICE, id: 'price2' }]
    for (const offer of await r.otf.offersFor(ORIGIN, 'BTC_PRICE_0_1')) r.otf.choose(ORIGIN, offer)
    const other = integrationPrincipal(ORIGIN, 'price2') ?? ''
    await r.otf.prepare(NODE)
    await r.otf.prepare(other)
    refused.add('price')
    await r.otf.recheck()
    expect(r.otf.hostSpecOf(NODE)).toBeNull()
    expect(r.otf.hostSpecOf(other)).not.toBeNull()
  })
})

describe('an integration a record this build cannot read holds', () => {
  const heldRig = (): { r: Rig, held: Array<[string, string]> } => {
    const held: Array<[string, string]> = []
    const r = rig({ isKept: () => true, held: (origin, principal) => { held.push([origin, principal]) } })
    r.site.installed.add(NODE)
    return { r, held }
  }

  it('is not offered, and the hook that logs and notes it is told which site and which integration', async () => {
    const { r, held } = heldRig()
    expect(await r.otf.offersFor(ORIGIN, 'BTC_PRICE_0_1')).toEqual([])
    expect(held).toEqual([[ORIGIN, NODE]])
  })

  it('does not start for a choice made before, and says a record holds it instead of that it was not chosen', async () => {
    const { r, held } = heldRig()
    r.site.installed.delete(NODE)
    await chosen(r)
    r.site.installed.add(NODE)
    await expect(r.otf.prepare(NODE)).rejects.toThrow('a record this version of Orivon cannot read holds it')
    expect(held).toEqual([[ORIGIN, NODE]])
    expect(r.calls).not.toContain('stage')
  })

  it('answers nobody with a choice made before: the provider is not handed out and the hook is told', async () => {
    const { r, held } = heldRig()
    r.site.installed.delete(NODE)
    await chosen(r)
    r.site.installed.add(NODE)
    expect(r.otf.providersFor('BTC_PRICE_0_1', SITE, none)).toEqual([])
    expect(held).toEqual([[ORIGIN, NODE]])
  })

  it('is not reported as held when an installed row is what holds it', async () => {
    const held: Array<[string, string]> = []
    const r = rig({ isKept: () => false, held: (origin, principal) => { held.push([origin, principal]) } })
    r.site.installed.add(NODE)
    expect(await r.otf.offersFor(ORIGIN, 'BTC_PRICE_0_1')).toEqual([])
    expect(held).toEqual([])
  })
})

describe('the declaration check as the browser wires it', () => {
  const COMMUNITY = 'PRICE_0_1@pricesite.eth'
  const base = OFFICIAL_MODULES.find((module) => module.code === 'BTC_PRICE_0_1') as StandardModule
  const view = createStandardRegistry([...OFFICIAL_MODULES, { ...base, code: COMMUNITY } as StandardModule]).asView()
  const declaration: Integration = { type: 'network-node', id: 'price', name: 'Price node', codes: [COMMUNITY], entry: 'node.html', onTheFly: true }
  const SITE_ORIGIN = 'https://pricesite.eth'
  const wired = (origin: string): ReturnType<typeof rig> => {
    const r = rig({
      check: declarationCheck(() => ({ entries: [], standards: { view }, revocationFor: () => undefined, skipRunnableGate: true })),
      read: async () => ({ ...readOf([declaration]), canonicalOrigin: origin })
    })
    r.pages.recordPageOpened(origin)
    return r
  }

  it('offers a community code to its definer', async () => {
    const r = wired(SITE_ORIGIN)
    expect((await r.otf.offersFor(SITE_ORIGIN, COMMUNITY)).map((offer) => offer.declarationId)).toEqual(['price'])
  })

  it('applies the definer rule with the origin it is given: its own site passes, any other is refused in the governance words', () => {
    const check = declarationCheck(() => ({ entries: [], standards: { view }, revocationFor: () => undefined, skipRunnableGate: true }))
    const defining: Integration = { type: 'standard', id: 'std', name: 'Std', code: COMMUNITY, module: 'std.json', hash: 'a'.repeat(64) }
    expect(check(defining, SITE_ORIGIN)).toEqual([])
    expect(check(defining, 'https://other.eth').map((refusal) => refusal.words)).toEqual(['PRICE_0_1@pricesite.eth can be defined only by pricesite.eth, and this site is other.eth.'])
    expect(check(defining, `${SITE_ORIGIN}/`).map((refusal) => refusal.code)).toEqual(['unsafe-origin'])
  })
})
