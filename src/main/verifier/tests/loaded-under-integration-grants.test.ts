import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodeGrant } from '../../../broker/grants/code-grant-storage.js'
import type { Grant } from '../../../contracts/index.js'
import { ADDRESSES } from '../../../protocols/address.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import type { DialogCaller } from '../../consent/request-grant.js'
import { LoadChoicesStore } from '../load-choices.js'
import { heldCodeGrants } from '../held-code-grants.js'

// A page an installed integration served is never held back, so a grant given on it over https is recorded as given under a checked load: a later load of the same site
// from its own web server asks about it. No rating of the integration is asked for on the way.
type Page = EventEmitter & { readonly session: object, readonly id: number, isDestroyed: () => boolean }
const live = new Map<number, Page>()
vi.mock('electron', () => ({ webContents: { fromId: (id: number) => live.get(id) } }))
vi.mock('../../consent/unchecked-source-prompt.js', () => ({ askAboutUncheckedSource: vi.fn() }))
const provenance = vi.fn<(origin: string) => Promise<SiteProvenance | null>>()
vi.mock('../verifier-subsystem.js', () => ({ siteProvenance: (origin: string) => provenance(origin) }))

const { loadedUnderOrigin } = await import('../loaded-under-origin.js')
const { documentLoads } = await import('../document-loads-store.js')
const { createUncheckedSource } = await import('../unchecked-source.js')

const PAGE = 'https://shop.web3.orivon'
const ROW = 'p0123456789ab'
const claim = { scheme: 'web3', followsNames: false, by: { row: ROW, name: 'web3:// on Ethereum' } }
const SIGN = 'CRYPTO_ACCESS_0_1'
const view = { describe: (code: string) => ({ code, title: code, definedBy: code, groups: [{ id: 'sign', words: 'Signs for you', risk: 9 }] }) }
const served = (source: string, checks = 'unchecked'): SiteProvenance => ({ pointers: [], servedFrom: { source, checks } }) as unknown as SiteProvenance

let nextId = 1
function opened (word: 'checked' | 'unchecked-https' | 'unchecked-http'): Page {
  const page = Object.assign(new EventEmitter(), { session: {}, id: nextId++, isDestroyed: () => false }) as Page
  live.set(page.id, page)
  documentLoads.received(page as never, `${PAGE}/`, word)
  page.emit('did-navigate', {}, `${PAGE}/`)
  return page
}

beforeEach(() => { provenance.mockReset().mockResolvedValue(served('https')) })
afterEach(() => {
  for (const page of live.values()) page.emit('destroyed')
  live.clear()
  ADDRESSES.claimSchemes([])
})

describe('how a grant given on a page an integration served is recorded', () => {
  it('is checked for a page of a claimed scheme, and for one served by the row of an installed reader', async () => {
    ADDRESSES.claimSchemes([claim])
    expect(await loadedUnderOrigin(PAGE, opened('unchecked-https').id)).toBe('checked')
    ADDRESSES.claimSchemes([])
    provenance.mockResolvedValue(served('https://reader.example#ipfs@ipfs'))
    expect(await loadedUnderOrigin(PAGE, opened('unchecked-https').id)).toBe('checked')
    expect(await loadedUnderOrigin(PAGE), 'no tab: the mount says who served it').toBe('checked')
  })

  it('is as the load said for a page its own web server sent, and for a file a plain HTTP server sent', async () => {
    expect(await loadedUnderOrigin(PAGE, opened('unchecked-https').id)).toBe('unchecked-https')
    expect(await loadedUnderOrigin(PAGE)).toBe('unchecked-https')
    ADDRESSES.claimSchemes([claim])
    expect(await loadedUnderOrigin(PAGE, opened('unchecked-http').id)).toBe('unchecked-http')
  })

  it('is asked about again when the site is then loaded from a web server, as any grant given under a checked load is', async () => {
    ADDRESSES.claimSchemes([claim])
    const grants: CodeGrant[] = []
    const use = { granted: () => grants, hasGrantsSync: () => grants.length > 0, confirmGivenUnder: () => true, revoke: () => true }
    const source = createUncheckedSource({
      broker: { app: { grants: async () => [] as Grant[], persistedAppsSync: () => [] }, onGrantsChanged: () => () => {}, revokePersisted: async () => true },
      choices: new LoadChoicesStore(null),
      tabsOn: () => [{ reload: () => {} }], callerFor: () => ({ id: 'tab' }) as unknown as DialogCaller,
      heldKinds: [heldCodeGrants({ use: use as never, view: view as never, iconOf: () => 'code-network' })]
    })
    grants.push({ code: SIGN, group: 'sign', grantedAt: 1, givenUnder: await loadedUnderOrigin(PAGE, opened('unchecked-https').id) } as CodeGrant)
    expect(source.holds(PAGE)).toEqual(['https', 'http', 'node'])
  })
})
