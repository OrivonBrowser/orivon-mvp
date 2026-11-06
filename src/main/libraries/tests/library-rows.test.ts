import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { integrationsDomain } from '../../integrations/integrations-domain.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { profile } from '../../integrations/tests/support.js'
import { SQLITE_LIBRARY, SQLITE_LIBRARY_MARK } from '../builtin-sqlite.js'
import { librariesFacts, libraryRows } from '../library-rows.js'
import { NoRoomToProtect } from '../library-store.js'
import type { LibraryRecord, LibraryStatus, LibraryStore } from '../library-store.js'

const HASH = 'ab'.repeat(32)
const record: LibraryRecord = { id: 'lib.sqlite3', version: '3.46.0', sha256: HASH, bytes: 1_200_000, firstFetchMs: 5, usedBy: ['https://a.example', 'https://b.example'] }
const NONE = { count: 0, bytes: 0 }
const OPEN: LibraryStatus = { blocked: false, full: null, kept: 0, leftInPlace: 0, byDoubt: 0, doubts: [], unlisted: NONE }
const WIRE = { blocked: false, full: null, unlisted: NONE }
const OTHER_HASH = 'cd'.repeat(32)
const caller = { page: 'integrations' as const, contents: {} as WebContents }

function domainWith (store: Partial<LibraryStore> | undefined, privateSession = false): (command: unknown) => Promise<unknown> {
  const service = createIntegrationsService({ userData: profile(), privateSession, log: () => {} })
  const facts = store === undefined ? {} : librariesFacts({ libraries: { status: () => OPEN, isUnusable: () => false, ...store } as LibraryStore })
  const domain = integrationsDomain({ service, modules: [], ...facts })
  return async (command) => await domain.handle(command, caller)
}

describe('the rows of the Libraries list', () => {
  it('name a copy without its prefix and count the sites that use it', () => {
    expect(libraryRows([record])).toEqual([{ name: 'sqlite3', version: '3.46.0', sha256: HASH, bytes: 1_200_000, sites: 2 }])
  })

  it('mark a copy that cannot be used, and only that one', () => {
    const other: LibraryRecord = { ...record, sha256: OTHER_HASH }
    expect(libraryRows([record, other], (sha256) => sha256 === OTHER_HASH).map((row) => row.unusable)).toEqual([undefined, true])
    expect(libraryRows([record, other]).map((row) => 'unusable' in row)).toEqual([false, false])
  })

  it('give the copy this build ships its mark, found by its hash and not by its name', () => {
    const shipped = { ...record, version: SQLITE_LIBRARY.version, sha256: SQLITE_LIBRARY.sha256 }
    expect(libraryRows([shipped, record]).map((row) => row.icon)).toEqual([SQLITE_LIBRARY_MARK, undefined])
  })
})

describe('what the Integrations page asks of the shared copies', () => {
  it('lists them, and lists none when this process has no store', async () => {
    expect(await domainWith({ list: () => [record] })({ type: 'libraries' })).toEqual({ ok: true, libraries: libraryRows([record]), status: WIRE })
    expect(await domainWith(undefined)({ type: 'libraries' })).toEqual({ ok: true, libraries: [], status: WIRE })
  })

  it.each([
    ['cannot read its list', { ...OPEN, blocked: true }, { ...WIRE, blocked: true }],
    ['holds as many copies as it keeps', { ...OPEN, full: 'count' as const }, { ...WIRE, full: 'count' }],
    ['has a list as large as it may be', { ...OPEN, full: 'size' as const }, { ...WIRE, full: 'size' }],
    ['holds copies the list does not show', { ...OPEN, unlisted: { count: 3, bytes: 2500 }, leftInPlace: 3, byDoubt: 3 }, { ...WIRE, unlisted: { count: 3, bytes: 2500 } }]
  ])('says when the store %s, so that the page does not say there is nothing here', async (_name, status, sent) => {
    expect(await domainWith({ list: () => [], status: () => status })({ type: 'libraries' })).toEqual({ ok: true, libraries: [], status: sent })
  })

  it('removes the copy with the hash it is given, and says when none is held', async () => {
    const remove = vi.fn(async (sha256: string) => sha256 === HASH)
    const ask = domainWith({ list: () => [record], remove })
    expect(await ask({ type: 'removeLibrary', sha256: HASH })).toEqual({ ok: true })
    expect(remove).toHaveBeenCalledWith(HASH)
    expect(await ask({ type: 'removeLibrary', sha256: 'cd'.repeat(32) })).toEqual({ ok: false, reason: 'unknown-entry' })
  })

  it('removes the copies the list does not show when the person asks, says how many went and how many stayed, and says when the list cannot be read or written', async () => {
    const removeUnlisted = vi.fn(async () => ({ ok: true, removed: 3, failed: 1 }) as const)
    expect(await domainWith({ list: () => [], removeUnlisted })({ type: 'removeUnlistedLibraries' })).toEqual({ ok: true, removed: 3, failed: 1 })
    expect(removeUnlisted).toHaveBeenCalledOnce()
    expect(await domainWith({ list: () => [], removeUnlisted: async () => ({ ok: false, reason: 'blocked' }) })({ type: 'removeUnlistedLibraries' })).toEqual({ ok: false, reason: 'wrong-state' })
    expect(await domainWith({ list: () => [], removeUnlisted: async () => ({ ok: false, reason: 'not-written' }) })({ type: 'removeUnlistedLibraries' })).toEqual({ ok: false, reason: 'not-saved' })
  })

  it('removes no unlisted copy in a private window, or without a store', async () => {
    const removeUnlisted = vi.fn(async () => ({ ok: true, removed: 1, failed: 0 }) as const)
    expect(await domainWith({ list: () => [], removeUnlisted }, true)({ type: 'removeUnlistedLibraries' })).toEqual({ ok: false, reason: 'private-session' })
    expect(removeUnlisted).not.toHaveBeenCalled()
    expect(await domainWith(undefined)({ type: 'removeUnlistedLibraries' })).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('lists a copy the store cannot use as one that cannot be used', async () => {
    const other: LibraryRecord = { ...record, sha256: OTHER_HASH }
    const answer = await domainWith({ list: () => [record, other], isUnusable: (sha256) => sha256 === OTHER_HASH })({ type: 'libraries' }) as { libraries: Array<{ sha256: string, unusable?: true }> }
    expect(answer.libraries.map((row) => [row.sha256, row.unusable])).toEqual([[HASH, undefined], [OTHER_HASH, true]])
  })

  it('says a removal could not be saved when the list cannot be written, and that it has no room when it cannot keep the copies beside it safe', async () => {
    const failed = vi.fn(async () => { throw new Error('the disk would not take it') })
    expect(await domainWith({ list: () => [], remove: failed })({ type: 'removeLibrary', sha256: HASH })).toEqual({ ok: false, reason: 'not-saved' })
    const noRoom = vi.fn(async () => { throw new NoRoomToProtect('the list has no room') })
    expect(await domainWith({ list: () => [], remove: noRoom })({ type: 'removeLibrary', sha256: HASH })).toEqual({ ok: false, reason: 'no-room' })
  })

  it.each([[undefined], ['short'], [HASH.toUpperCase()], [`${HASH}0`], [7], [null]])('refuses a removal named by %j', async (sha256) => {
    const remove = vi.fn(async () => true)
    expect(await domainWith({ list: () => [], remove })({ type: 'removeLibrary', sha256 })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(remove).not.toHaveBeenCalled()
  })

  it('removes nothing in a private window, and nothing without a store', async () => {
    const remove = vi.fn(async () => true)
    expect(await domainWith({ list: () => [], remove }, true)({ type: 'removeLibrary', sha256: HASH })).toEqual({ ok: false, reason: 'private-session' })
    expect(remove).not.toHaveBeenCalled()
    expect(await domainWith(undefined)({ type: 'removeLibrary', sha256: HASH })).toEqual({ ok: false, reason: 'unavailable' })
  })
})
