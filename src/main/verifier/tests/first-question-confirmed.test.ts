import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodeGrant } from '../../../broker/grants/code-grant-storage.js'
import type { CapabilityKind, Grant, Pattern } from '../../../contracts/index.js'
import { ADDRESSES } from '../../../protocols/address.js'
import type { LoadedUnder } from '../../../protocols/resolution/loaded-under.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import type { DialogCaller } from '../../consent/request-grant.js'
import type { UncheckedSource } from '../unchecked-source.js'

// A broad grant given in the question a site is first asked, on a page an integration served unchecked, is confirmed for that integration over https and for nothing
// else: every case below that is not exactly that one stays held.
type Page = EventEmitter & { readonly session: object, readonly id: number, isDestroyed: () => boolean }
const live = new Map<number, Page>()
vi.mock('electron', () => ({ webContents: { fromId: (id: number) => live.get(id) } }))
vi.mock('../../consent/unchecked-source-prompt.js', () => ({ askAboutUncheckedSource: vi.fn() }))
const provenance = vi.fn<(origin: string) => Promise<SiteProvenance | null>>()
let hold: UncheckedSource | undefined
vi.mock('../verifier-subsystem.js', () => ({ siteProvenance: (origin: string) => provenance(origin), uncheckedSourceNow: () => hold }))
const readerCounts = vi.fn(async () => false)
vi.mock('../reader-word.js', () => ({ checkerWordCounts: readerCounts }))

const { uncheckedRowShown } = await import('../loaded-under-origin.js')
const { askLoadsAbout, documentLoads } = await import('../document-loads-store.js')
const { createUncheckedSource } = await import('../unchecked-source.js')
const { heldCodeGrants } = await import('../held-code-grants.js')
const { LoadChoicesStore } = await import('../load-choices.js')

const SITE = 'https://somekey.keyed.orivon'
const ROW = 'p0123456789ab'
const OTHER_ROW = 'p0123456789ac'
const SIGN = 'CRYPTO_ACCESS_0_1'
const claim = (row: string) => ({ scheme: 'keyed', followsNames: false, by: { row, name: 'A keyed reader' } })
const ID: { capability: CapabilityKind, patterns: readonly Pattern[] } = { capability: 'id', patterns: [] }
const EVERYWHERE = { capability: 'tcp.connect' as CapabilityKind, patterns: ['*:*'] as readonly Pattern[] }
const NO_CODES = { codes: [] }

let nextId = 1
function opened (word: LoadedUnder): Page {
  const page = Object.assign(new EventEmitter(), { session: {}, id: nextId++, isDestroyed: () => false }) as Page
  live.set(page.id, page)
  documentLoads.received(page as never, `${SITE}/`, word)
  page.emit('did-navigate', {}, `${SITE}/`)
  return page
}

/** The hold over a broker whose grants the test gives and takes back, with a cap whose answer it changes. */
function setup (path: string | null = null) {
  const grants: Array<{ capability: CapabilityKind, patterns: readonly Pattern[] }> = []
  const codes: CodeGrant[] = []
  const listeners: Array<(origin: string, scope?: 'code') => void> = []
  const state = { capped: true }
  const choices = new LoadChoicesStore(path)
  const source = createUncheckedSource({
    broker: {
      app: { grants: async () => grants.map((grant) => ({ origin: SITE, id: 'g', grantedAt: 0, ...grant }) as unknown as Grant), persistedAppsSync: () => [] },
      onGrantsChanged: (listener) => { listeners.push(listener as never); return () => {} },
      revokePersisted: async () => true
    },
    choices,
    protocolCap: { bindsAt: () => state.capped, settle: async () => {} },
    tabsOn: () => [],
    callerFor: () => ({}) as unknown as DialogCaller,
    heldKinds: [heldCodeGrants({
      use: { granted: () => codes, hasGrantsSync: () => codes.length > 0, revoke: () => true, confirmGivenUnder: () => true } as never,
      view: { describe: (code: string) => ({ code, title: code, definedBy: code, groups: [{ id: 'sign', words: 'Signs for you', risk: 9 }, { id: 'other', words: 'Decrypts for you', risk: 9 }] }) } as never,
      iconOf: () => 'code-network'
    })]
  })
  hold = source
  const tell = async (): Promise<void> => {
    for (const listener of listeners) listener(SITE)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  /** The first question answered in `page`'s tab: what the page is is read, the grants are made, then confirmed. */
  const answerOn = async (page: Page, given: typeof grants): Promise<void> => {
    const row = await uncheckedRowShown(SITE, page.id)
    grants.push(...given)
    for (const listener of listeners) listener(SITE)
    if (row !== undefined) await source.confirmGiven(SITE, row, { capabilities: given.map(({ capability }) => capability), ...NO_CODES })
    await tell()
  }
  return { grants, codes, state, choices, source, tell, answerOn }
}

beforeEach(() => {
  provenance.mockReset().mockResolvedValue({ pointers: [], servedFrom: { source: ROW, checks: 'unchecked' } } as unknown as SiteProvenance)
  readerCounts.mockReset().mockResolvedValue(false)
  ADDRESSES.claimSchemes([claim(ROW)])
  askLoadsAbout(async (origin, row) => await hold?.lowers(origin, row))
})
afterEach(() => {
  for (const page of live.values()) page.emit('destroyed')
  live.clear()
  hold = undefined
  ADDRESSES.claimSchemes([])
})

describe('a broad grant given in the first question, on a page an integration served unchecked', () => {
  it('is not held for the next load by the same integration over https', async () => {
    const { source, answerOn } = setup()
    await answerOn(opened('unchecked-https'), [ID])
    expect(source.holds(SITE)).not.toContain('https')
  })

  it('is still held over plain HTTP and for a node\'s word, which the person did not see', async () => {
    const { source, answerOn } = setup()
    await answerOn(opened('unchecked-https'), [ID])
    expect(source.holds(SITE)).toEqual(['http', 'node'])
  })

  it('is held once another integration serves the scheme, and not when the first does again', async () => {
    const { source, answerOn } = setup()
    await answerOn(opened('unchecked-https'), [ID])
    ADDRESSES.claimSchemes([claim(OTHER_ROW)])
    expect(source.holds(SITE)).toContain('https')
    ADDRESSES.claimSchemes([claim(ROW)])
    expect(source.holds(SITE)).not.toContain('https')
  })

  it('is confirmed for the integration that served the page, not the one the scheme names at the answer', async () => {
    const { source, answerOn } = setup()
    const page = opened('unchecked-https')
    ADDRESSES.claimSchemes([claim(OTHER_ROW)])
    await answerOn(page, [ID])
    expect(source.holds(SITE)).toContain('https')
  })

  it('is held when it is widened later', async () => {
    const { source, grants, answerOn, tell } = setup()
    await answerOn(opened('unchecked-https'), [{ capability: 'tcp.connect', patterns: ['*:443'] }])
    expect(source.holds(SITE)).not.toContain('https')
    grants.splice(0, 1, EVERYWHERE)
    await tell()
    expect(source.holds(SITE)).toContain('https')
  })

  it('is held when it is taken back and given again', async () => {
    const { source, grants, answerOn, tell } = setup()
    await answerOn(opened('unchecked-https'), [ID])
    grants.length = 0
    await tell()
    grants.push(ID)
    await tell()
    expect(source.holds(SITE)).toContain('https')
  })

  it('leaves a broad grant the site held before the question held', async () => {
    const { source, grants, answerOn } = setup()
    grants.push(EVERYWHERE)
    await answerOn(opened('unchecked-https'), [ID])
    expect(source.holds(SITE)).toContain('https')
  })

  it('stays confirmed after a restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-first-question-'))
    try {
      const path = join(dir, 'load-choices.json')
      const first = setup(path)
      await first.answerOn(opened('unchecked-https'), [ID])
      await first.choices.flush()
      const second = setup(path)
      second.grants.push(ID)
      await second.tell()
      expect(second.source.holds(SITE)).toEqual(['http', 'node'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('confirms the groups of a standard code allowed in the same question, and no other group of it', async () => {
    const { source, codes } = setup()
    const row = await uncheckedRowShown(SITE, opened('unchecked-https').id) as string
    codes.push({ code: SIGN, group: 'sign', grantedAt: 1, givenUnder: 'checked' } as CodeGrant)
    await source.confirmGiven(SITE, row, { capabilities: [], codes: [{ code: SIGN, groups: ['sign'] }] })
    expect(source.holds(SITE)).toEqual(['http', 'node'])
    codes.push({ code: SIGN, group: 'other', grantedAt: 1, givenUnder: 'checked' } as CodeGrant)
    expect(source.holds(SITE)).toContain('https')
  })
})

describe('a broad grant given anywhere else stays held', () => {
  it('on a page whose files were checked', async () => {
    const { source, answerOn } = setup()
    await answerOn(opened('checked'), [ID])
    expect(source.holds(SITE)).toEqual(['https', 'http', 'node'])
  })

  it('on a page that ran a file a plain HTTP server sent', async () => {
    const { source, answerOn } = setup()
    const page = opened('unchecked-https')
    documentLoads.tainted(page as never, SITE)
    await answerOn(page, [ID])
    expect(source.holds(SITE)).toEqual(['https', 'http', 'node'])
  })

  it('while the integration was free of its cap at the load, though it is capped at the answer', async () => {
    const { source, state, answerOn } = setup()
    state.capped = false
    const page = opened('unchecked-https')
    await new Promise((resolve) => setTimeout(resolve, 0))
    state.capped = true
    await answerOn(page, [ID])
    expect(source.holds(SITE)).toEqual(['https', 'http', 'node'])
  })

  it('while the integration is free of its cap at the answer, once it is capped again', async () => {
    const { source, state, answerOn } = setup()
    const page = opened('unchecked-https')
    await new Promise((resolve) => setTimeout(resolve, 0))
    state.capped = false
    await answerOn(page, [ID])
    state.capped = true
    expect(source.holds(SITE)).toEqual(['https', 'http', 'node'])
  })

  it('while the reader that checked the page counts at the answer, rated higher than when it loaded', async () => {
    const { source, answerOn } = setup()
    provenance.mockResolvedValue({ pointers: [], servedFrom: { source: ROW, checks: 'verified', checkedBy: { id: 'reader', name: 'A reader' } } } as unknown as SiteProvenance)
    const page = opened('unchecked-https')
    readerCounts.mockResolvedValue(true)
    await answerOn(page, [ID])
    expect(source.holds(SITE)).toEqual(['https', 'http', 'node'])
  })

  it('from Settings, with no page of the site on show', async () => {
    const { source, grants, tell } = setup()
    grants.push(ID)
    await tell()
    expect(source.holds(SITE)).toEqual(['https', 'http', 'node'])
    expect(await uncheckedRowShown(SITE, 9999)).toBeUndefined()
  })

  it('on an unchecked page no integration of a claimed scheme served', async () => {
    ADDRESSES.claimSchemes([])
    const page = opened('unchecked-https')
    expect(await uncheckedRowShown(SITE, page.id)).toBeUndefined()
  })

  it('in a tab that left the page while its answer was read', async () => {
    const page = opened('unchecked-https')
    setup()
    provenance.mockImplementation(async () => { page.emit('did-navigate', {}, 'https://elsewhere.example/'); return null })
    expect(await uncheckedRowShown(SITE, page.id)).toBeUndefined()
  })
})

describe('a confirmation held to an integration\'s row', () => {
  it('counts for that row alone, is read back from the file, and ends with its grant', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-row-confirmation-'))
    try {
      const path = join(dir, 'load-choices.json')
      const store = new LoadChoicesStore(path)
      store.confirmGrants(SITE, ['id:[]'], 'https', ROW)
      store.confirmGrants(SITE, ['secrets:[]'], 'https')
      await store.flush()
      for (const each of [store, new LoadChoicesStore(path)]) {
        expect(each.confirmedGrants(SITE, 'https', ROW)).toEqual(['id:[]', 'secrets:[]'])
        expect(each.confirmedGrants(SITE, 'https', OTHER_ROW)).toEqual(['secrets:[]'])
        expect(each.confirmedGrants(SITE, 'https')).toEqual(['secrets:[]'])
        expect(each.confirmedGrants(SITE, 'http', ROW)).toEqual([])
      }
      store.confirmGrants(SITE, ['fs:[]'], 'https', 'not a row')
      store.retainConfirmedGrants(SITE, ['fs:[]'])
      expect(store.confirmedGrants(SITE, 'https', ROW)).toEqual([])
      await store.flush()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
