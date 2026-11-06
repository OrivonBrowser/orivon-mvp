import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { integrationsDomain } from '../../integrations/integrations-domain.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { profile } from '../../integrations/tests/support.js'
import { SQLITE_LIBRARY, SQLITE_LIBRARY_MARK } from '../builtin-sqlite.js'
import { librariesFacts, libraryRows } from '../library-rows.js'
import type { LibraryRecord, LibraryStatus, LibraryStore } from '../library-store.js'

const HASH = 'ab'.repeat(32)
const record: LibraryRecord = { id: 'lib.sqlite3', version: '3.46.0', sha256: HASH, bytes: 1_200_000, firstFetchMs: 5, usedBy: ['https://a.example', 'https://b.example'] }
const OPEN: LibraryStatus = { blocked: false, full: false, kept: 0, leftInPlace: 0, byDoubt: 0 }
const caller = { page: 'integrations' as const, contents: {} as WebContents }

function domainWith (store: Partial<LibraryStore> | undefined, privateSession = false): (command: unknown) => Promise<unknown> {
  const service = createIntegrationsService({ userData: profile(), privateSession, log: () => {} })
  const facts = store === undefined ? {} : librariesFacts({ libraries: { status: () => OPEN, ...store } as LibraryStore })
  const domain = integrationsDomain({ service, modules: [], ...facts })
  return async (command) => await domain.handle(command, caller)
}

describe('the rows of the Libraries list', () => {
  it('name a copy without its prefix and count the sites that use it', () => {
    expect(libraryRows([record])).toEqual([{ name: 'sqlite3', version: '3.46.0', sha256: HASH, bytes: 1_200_000, sites: 2 }])
  })

  it('give the copy this build ships its mark, found by its hash and not by its name', () => {
    const shipped = { ...record, version: SQLITE_LIBRARY.version, sha256: SQLITE_LIBRARY.sha256 }
    expect(libraryRows([shipped, record]).map((row) => row.icon)).toEqual([SQLITE_LIBRARY_MARK, undefined])
  })
})

describe('what the Integrations page asks of the shared copies', () => {
  it('lists them, and lists none when this process has no store', async () => {
    expect(await domainWith({ list: () => [record] })({ type: 'libraries' })).toEqual({ ok: true, libraries: libraryRows([record]), status: { blocked: false, full: false } })
    expect(await domainWith(undefined)({ type: 'libraries' })).toEqual({ ok: true, libraries: [], status: { blocked: false, full: false } })
  })

  it.each([
    ['cannot read its list', { ...OPEN, blocked: true }, { blocked: true, full: false }],
    ['holds as many copies as it keeps', { ...OPEN, full: true }, { blocked: false, full: true }]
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
