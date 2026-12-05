import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodeGrant } from '../../../broker/grants/code-grant-storage.js'
import type { Grant } from '../../../contracts/index.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import type { DialogCaller } from '../../consent/request-grant.js'
import { LoadChoicesStore } from '../load-choices.js'
import { heldCodeGrants } from '../held-code-grants.js'
import { createProtocolCap } from '../protocol-trust.js'

// A grant a site is given while a protocol integration judged Web3 serves its page is recorded as given under a checked load, so the hold asks about
// it, beside the capability grants, once an integration the cap binds serves the page, whether the person switched rows or the row updated.
type Page = EventEmitter & { readonly session: object, readonly id: number, isDestroyed: () => boolean }
const live = new Map<number, Page>()
vi.mock('electron', () => ({ webContents: { fromId: (id: number) => live.get(id) } }))
vi.mock('../../consent/unchecked-source-prompt.js', () => ({ askAboutUncheckedSource: vi.fn() }))
const provenance = vi.fn<(origin: string) => Promise<SiteProvenance | null>>()
let hold: { readonly lowers: (origin: string, row: string) => Promise<boolean | undefined> } | undefined
vi.mock('../verifier-subsystem.js', () => ({ siteProvenance: (origin: string) => provenance(origin), uncheckedSourceNow: () => hold }))

const { loadedUnderOrigin } = await import('../loaded-under-origin.js')
const { askLoadsAbout, documentLoads } = await import('../document-loads-store.js')
const { createUncheckedSource } = await import('../unchecked-source.js')

const PAGE = 'https://shop.web3.orivon'
const OLD_ROW = 'p0123456789ab'
const NEW_ROW = 'p0123456789ac'
const claim = (row: string) => ({ scheme: 'web3', followsNames: false, by: { row, name: 'web3:// on Ethereum' } })
const SIGN = 'CRYPTO_ACCESS_0_1'
const view = { describe: (code: string) => ({ code, title: code, definedBy: code, groups: [{ id: 'sign', words: 'Signs for you', risk: 9 }] }) }

let nextId = 1
const SESSION = {}
function opened (url: string, word: 'checked' | 'unchecked-https'): Page {
  const page = Object.assign(new EventEmitter(), { session: SESSION, id: nextId++, isDestroyed: () => false }) as Page
  live.set(page.id, page)
  documentLoads.received(page as never, url, word)
  page.emit('did-navigate', {}, url)
  return page
}

beforeEach(() => { provenance.mockReset(); hold = undefined; askLoadsAbout(async (origin, row) => await hold?.lowers(origin, row)) })
afterEach(() => {
  for (const page of live.values()) page.emit('destroyed')
  live.clear()
  BUILTIN_ADDRESSES.claimSchemes([])
})

describe('how a grant given on a page a protocol integration served is recorded', () => {
  it('is checked while the integration that served the document is judged Web3, and unchecked-https while its cap binds', async () => {
    BUILTIN_ADDRESSES.claimSchemes([claim(OLD_ROW)])
    const page = opened(`${PAGE}/`, 'unchecked-https')
    const lowers = vi.fn(async (): Promise<boolean> => false)
    hold = { lowers }
    expect(await loadedUnderOrigin(PAGE, page.id)).toBe('checked')
    lowers.mockResolvedValue(true)
    expect(await loadedUnderOrigin(PAGE, page.id)).toBe('unchecked-https')
  })

  it('asks about the integration that served the tab\'s document, not the one the scheme names by now', async () => {
    BUILTIN_ADDRESSES.claimSchemes([claim(OLD_ROW)])
    const page = opened(`${PAGE}/`, 'unchecked-https')
    BUILTIN_ADDRESSES.claimSchemes([claim(NEW_ROW)])
    const lowers = vi.fn(async (_origin: string, row: string) => row === NEW_ROW ? false : true)
    hold = { lowers }
    expect(await loadedUnderOrigin(PAGE, page.id)).toBe('unchecked-https')
    expect(lowers).toHaveBeenCalledWith(PAGE, OLD_ROW)
  })

  it('reads the row from the mount for a tab with no record of its document', async () => {
    provenance.mockResolvedValue({ pointers: [], servedFrom: { source: OLD_ROW, checks: 'unchecked' } } as unknown as SiteProvenance)
    const lowers = vi.fn(async (): Promise<boolean> => false)
    hold = { lowers }
    expect(await loadedUnderOrigin(PAGE)).toBe('checked')
    expect(lowers).toHaveBeenCalledWith(PAGE, OLD_ROW)
  })

  it('leaves a page no claimed scheme serves, and a browser with no hold yet, as the load said', async () => {
    BUILTIN_ADDRESSES.claimSchemes([claim(OLD_ROW)])
    const page = opened(`${PAGE}/`, 'unchecked-https')
    hold = { lowers: async () => undefined }
    expect(await loadedUnderOrigin(PAGE, page.id)).toBe('unchecked-https')
    hold = undefined
    expect(await loadedUnderOrigin(PAGE, page.id)).toBe('unchecked-https')
  })
})

describe('a code grant given while the serving integration was judged Web3', () => {
  type Rating = { level: number, by: string } | undefined
  /** The hold for `PAGE`, with a real cap over a provider whose verdict on the integration the test changes. */
  function holdWith (grants: CodeGrant[]) {
    let settled: Rating = { level: 4, by: 'Attila' }
    const scores = { integrationFor: async () => ({}) as never, integrationKnown: () => settled as never, integrationPending: () => false }
    const cap = createProtocolCap((handle) => handle === OLD_ROW || handle === NEW_ROW ? { identity: { kind: 'builtin', rowId: `builtin:${handle}` } } : undefined, scores)
    const use = {
      granted: () => grants,
      hasGrantsSync: () => grants.length > 0,
      confirmGivenUnder: () => true,
      revoke: () => true
    }
    const source = createUncheckedSource({
      broker: { app: { grants: async () => [] as Grant[], persistedAppsSync: () => [] }, onGrantsChanged: () => () => {}, revokePersisted: async () => true },
      choices: new LoadChoicesStore(null), protocolCap: cap,
      tabsOn: () => [{ reload: () => {} }], callerFor: () => ({ id: 'tab' }) as unknown as DialogCaller,
      heldKinds: [heldCodeGrants({ use: use as never, view: view as never, iconOf: () => 'code-network' })]
    })
    hold = source
    return { source, judge: (next: Rating) => { settled = next } }
  }

  it('is asked about once the integration is no longer judged Web3, which a silent update or another row brings, and not before', async () => {
    BUILTIN_ADDRESSES.claimSchemes([claim(OLD_ROW)])
    const grants: CodeGrant[] = []
    const { source, judge } = holdWith(grants)
    const page = opened(`${PAGE}/`, 'unchecked-https')
    grants.push({ code: SIGN, group: 'sign', grantedAt: 1, givenUnder: await loadedUnderOrigin(PAGE, page.id) } as CodeGrant)
    expect(source.holds(PAGE), 'while it is judged Web3 nothing is held').toEqual([])
    judge(undefined)
    expect(source.holds(PAGE), 'an update the provider has not judged, or a row nobody rates').toEqual(['https', 'http', 'node'])
  })

  it('is not asked about again for a grant given while the integration was already unjudged: the person saw the page capped then', async () => {
    BUILTIN_ADDRESSES.claimSchemes([claim(OLD_ROW)])
    const grants: CodeGrant[] = []
    const { source, judge } = holdWith(grants)
    judge(undefined)
    const page = opened(`${PAGE}/`, 'unchecked-https')
    grants.push({ code: SIGN, group: 'sign', grantedAt: 1, givenUnder: await loadedUnderOrigin(PAGE, page.id) } as CodeGrant)
    expect(source.holds(PAGE), 'seen over https; a weaker transport and a node are still asked about').toEqual(['http', 'node'])
  })

  it('is recorded checked for a grant given after the integration was judged though the page loaded capped, so a later load nobody checked asks about it', async () => {
    BUILTIN_ADDRESSES.claimSchemes([claim(OLD_ROW)])
    const grants: CodeGrant[] = []
    const { source, judge } = holdWith(grants)
    judge(undefined)
    const page = opened(`${PAGE}/`, 'unchecked-https')
    await new Promise((resolve) => setTimeout(resolve, 0)) // the question the load asked is answered, capped, before the verdict comes
    judge({ level: 4, by: 'Attila' })
    const under = await loadedUnderOrigin(PAGE, page.id)
    expect(under, 'capped at the load, uncapped at the grant').toBe('checked')
    grants.push({ code: SIGN, group: 'sign', grantedAt: 1, givenUnder: under } as CodeGrant)
    expect(source.holds(PAGE), 'while it is judged Web3 nothing is held').toEqual([])
    judge(undefined)
    expect(source.holds(PAGE), 'a silent update the provider has not judged serves the page over https').toEqual(['https', 'http', 'node'])
  })
})

// A document is recorded checked when its integration was uncapped when the document loaded or is at the grant: checked is the record a later load nobody checked asks about again, so a rating that moves is never read toward the waiver.
describe('a claimed scheme\'s page keeps what its load recorded when the rating moves', () => {
  /** A hold whose answer for the row is `capped` now, and the `capped` the test changes. */
  function rated (capped: boolean) {
    const state = { capped }
    const lowers = vi.fn(async (): Promise<boolean> => state.capped)
    hold = { lowers }
    return { state, lowers }
  }

  it('is unchecked-https while the integration is capped at the load and at the grant, and checked once the rating has risen by the grant, as a load after the rise is', async () => {
    BUILTIN_ADDRESSES.claimSchemes([claim(OLD_ROW)])
    const { state } = rated(true)
    const page = opened(`${PAGE}/`, 'unchecked-https')
    expect(await loadedUnderOrigin(PAGE, page.id), 'capped at the load and still capped at the grant').toBe('unchecked-https')
    state.capped = false
    expect(await loadedUnderOrigin(PAGE, page.id), 'the same document, after the rating rose').toBe('checked')

    documentLoads.received(page as never, `${PAGE}/other`, 'unchecked-https')
    page.emit('did-navigate', {}, `${PAGE}/other`)
    expect(await loadedUnderOrigin(PAGE, page.id), 'a load that started after the rise').toBe('checked')
  })

  it('stays checked when the rating falls after the document loaded: the record is never moved toward the waiver', async () => {
    BUILTIN_ADDRESSES.claimSchemes([claim(OLD_ROW)])
    const { state } = rated(false)
    const page = opened(`${PAGE}/`, 'unchecked-https')
    state.capped = true
    expect(await loadedUnderOrigin(PAGE, page.id)).toBe('checked')
  })

  it('asks the integration that served the document once, when the document loads, and not again for a grant given while it was uncapped then', async () => {
    BUILTIN_ADDRESSES.claimSchemes([claim(OLD_ROW)])
    const { lowers } = rated(false)
    const page = opened(`${PAGE}/`, 'unchecked-https')
    BUILTIN_ADDRESSES.claimSchemes([claim(NEW_ROW)])
    await loadedUnderOrigin(PAGE, page.id)
    await loadedUnderOrigin(PAGE, page.id)
    expect(lowers.mock.calls).toEqual([[PAGE, OLD_ROW]])
  })

  it('lifts nothing for a document no claimed scheme served, and for one a checked reader or a plain HTTP server answered', async () => {
    const { lowers } = rated(false)
    const checked = opened(`${PAGE}/`, 'checked')
    expect(await loadedUnderOrigin(PAGE, checked.id)).toBe('checked')
    BUILTIN_ADDRESSES.claimSchemes([claim(OLD_ROW)])
    const plain = Object.assign(new EventEmitter(), { session: SESSION, id: nextId++, isDestroyed: () => false }) as Page
    live.set(plain.id, plain)
    documentLoads.received(plain as never, `${PAGE}/`, 'unchecked-http' as never)
    plain.emit('did-navigate', {}, `${PAGE}/`)
    expect(await loadedUnderOrigin(PAGE, plain.id)).toBe('unchecked-http')
    expect(lowers).not.toHaveBeenCalled()
  })
})
