import { describe, expect, it, vi } from 'vitest'
import type { Integration, Manifest } from '../../../contracts/index.js'
import type { SubsystemContext } from '../../registry.js'
import { createSiteInfoController } from '../site-info-controller.js'
import type { SiteTrustSources } from '../site-info-controller.js'
import { mixedVerdict } from '../../../trust/score-mix.js'

// What a site brings that the browser does not have, on the info of its popover: read from the manifest the broker holds, so a
// popover that is only looked at asks no one, and the add handed to the install with the id of the integration.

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
const SCORE: Integration = { type: 'web3-score', id: 'score', name: 'Site score', address: 'scoreprov.eth' }
const SEARCH: Integration = { type: 'search', id: 'search', name: 'Site search', url: 'https://search.example/?q=%s' }
const PRICE: Integration = { type: 'network-node', id: 'price', name: 'Price node', codes: ['BTC_PRICE_0_1'], entry: 'node.html', onTheFly: true }
const manifest = (integrations?: readonly Integration[]): Manifest => ({ id: 'app.bisq', name: 'Bisq', version: '1.0.0', capabilities: {}, ...(integrations === undefined ? {} : { integrations }) }) as unknown as Manifest

function world (options: { manifest?: Manifest, installed?: readonly string[], privateSession?: boolean, registered?: boolean, install?: unknown, extensions?: readonly unknown[], kept?: { principals: readonly string[], unnamed?: boolean, records?: number } } = {}) {
  const broker = {
    app: {
      isRegisteredSync: () => options.registered ?? true,
      manifest: vi.fn(async () => options.manifest ?? manifest([SCORE, SEARCH])),
      grants: async () => [],
      pickedPaths: async () => []
    },
    use: { hasGrantsSync: () => false }
  }
  const integrations = {
    privateSession: options.privateSession ?? false,
    unreadPrincipalsOf: () => ({ principals: options.kept?.principals ?? [], unnamed: options.kept?.unnamed ?? false }),
    keptHoldOf: () => ({ records: options.kept === undefined ? 0 : options.kept.records ?? 1, rows: 0, stays: false, bundle: false }),
    holdsUnreadableId: (id: string) => options.kept?.principals.includes(`integration:${id}`) ?? false,
    entries: () => [
      { id: 'builtin:search', builtIn: true },
      ...(options.installed ?? []).map((id) => ({ id, builtIn: false, origin: SITE }))
    ]
  }
  const ctx = { broker, integrations, integrationInstall: options.install, ...(options.extensions === undefined ? {} : { extensions: { list: () => options.extensions } }) } as unknown as SubsystemContext
  return { broker, controller: createSiteInfoController(ctx, NO_TRUST) }
}

describe('createSiteInfoController -- what the site brings', () => {
  it('lists the declarations of the site\'s manifest, the ones that are not installed addable in a normal window and the installed ones marked added', async () => {
    const { controller } = world({ installed: [`${SITE}#score`] })
    const info = await controller.siteInfoFor(SITE)
    expect(info.brings).toEqual([
      { id: 'score', name: 'Site score', typeWords: 'Web3 Score', addable: false, added: true },
      { id: 'search', name: 'Site search', typeWords: 'search', addable: true }
    ])
  })

  it('says on the row of an integration the site runs on the fly that a record this version cannot read holds it, and on no other row', async () => {
    const both = manifest([SCORE, SEARCH, PRICE])
    const named = await world({ manifest: both, kept: { principals: [`integration:${SITE}#price`] } }).controller.siteInfoFor(SITE)
    expect(named.brings?.map((row) => [row.id, row.held !== undefined])).toEqual([['score', false], ['search', false], ['price', true]])
    expect(named.brings?.[2]?.held).toContain('Health in the Integrations page')
    const unnamed = await world({ manifest: both, kept: { principals: [], unnamed: true } }).controller.siteInfoFor(SITE)
    expect(unnamed.brings?.map((row) => row.held !== undefined)).toEqual([false, false, true])
    expect((await world({ manifest: both }).controller.siteInfoFor(SITE)).brings?.some((row) => row.held !== undefined)).toBe(false)
  })

  it('promises no way out on the row when only a record that names no site holds it: no card of the Health view is there to set aside', async () => {
    const info = await world({ manifest: manifest([SCORE, SEARCH, PRICE]), kept: { principals: [], unnamed: true, records: 0 } }).controller.siteInfoFor(SITE)
    const held = info.brings?.find((row) => row.id === 'price')?.held
    expect(held).toContain('The record stays until a version of Orivon that can read it changes it.')
    expect(held).not.toContain('Health')
  })

  it('says nothing of a record on the rows a person adds to the browser: the add says what holds them', async () => {
    const info = await world({ kept: { principals: [`integration:${SITE}#score`] } }).controller.siteInfoFor(SITE)
    expect(info.brings?.some((row) => row.held !== undefined)).toBe(false)
    const unnamed = await world({ kept: { principals: [], unnamed: true } }).controller.siteInfoFor(SITE)
    expect(unnamed.brings?.some((row) => row.held !== undefined)).toBe(false)
  })

  it('lists them as not addable in a private window', async () => {
    const info = await world({ privateSession: true }).controller.siteInfoFor(SITE)
    expect(info.brings?.map((row) => row.addable)).toEqual([false, false])
  })

  it('has no brings for a manifest that declares nothing or for a site that is not registered, and lists everything as added when everything is installed', async () => {
    expect((await world({ manifest: manifest() }).controller.siteInfoFor(SITE)).brings).toBeUndefined()
    expect((await world({ registered: false }).controller.siteInfoFor(SITE)).brings).toBeUndefined()
    const all = await world({ installed: [`${SITE}#score`, `${SITE}#search`] }).controller.siteInfoFor(SITE)
    expect(all.brings?.map((row) => [row.id, row.added])).toEqual([['score', true], ['search', true]])
  })

  it('names the card of an added integration by its registry id, and the details of the extension a carried declaration became', () => {
    const extension = { id: 'abcdefghijklmnopabcdefghijklmnop', source: { kind: 'site', origin: SITE, declarationId: 'blocker', crxPath: 'blocker.crx', hash: 'a'.repeat(64) } }
    const { controller } = world({ extensions: [extension] })
    expect(controller.integrationPathFor(SITE, 'score')).toBe(`/integrations/entry/${encodeURIComponent(`${SITE}#score`)}`)
    expect(controller.integrationPathFor(SITE, 'blocker')).toBe(`/integrations/type/extension/details?id=${extension.id}`)
    expect(controller.integrationPathFor('https://other.example', 'blocker')).toBe(`/integrations/entry/${encodeURIComponent('https://other.example#blocker')}`)
  })

  it('reads the manifest the broker holds and nothing else', async () => {
    const { broker, controller } = world()
    await controller.siteInfoFor(SITE)
    expect(broker.app.manifest).toHaveBeenCalledTimes(1)
  })

  it('hands an add to the install with the origin and the id, and says so when the install is not there', async () => {
    const addOne = vi.fn(async () => ({ outcome: 'installed' as const }))
    const { controller } = world({ install: { addOne } })
    const caller = {} as never
    expect(await controller.addIntegration(SITE, 'score', caller)).toEqual({ outcome: 'installed' })
    expect(addOne).toHaveBeenCalledWith(SITE, 'score', caller)
    expect(await world().controller.addIntegration(SITE, 'score')).toMatchObject({ outcome: 'refused' })
  })
})
