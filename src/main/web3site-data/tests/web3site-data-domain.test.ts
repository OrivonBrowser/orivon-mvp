import { describe, expect, it, vi } from 'vitest'
import { choiceOf, web3siteDataDomain } from '../web3site-data-domain.js'
import type { Web3siteDataDeps } from '../web3site-data-domain.js'

const ORIGIN = 'https://site.example'
const caller = { page: 'settings', contents: {} } as never

function deps (): { [K in keyof Web3siteDataDeps]: ReturnType<typeof vi.fn> } {
  return {
    status: vi.fn(async () => ({ busy: null, filesFolder: 'none', private: false })),
    openFolder: vi.fn(async () => ({ ok: true })),
    deleteData: vi.fn(async () => ({ ok: true, failed: [] })),
    exportData: vi.fn(async () => ({ ok: true, fileName: 'a.zip', included: { files: 0, storage: true } })),
    importData: vi.fn(async () => ({ ok: true, kind: 'folder', imported: { files: 2, bytes: 9 }, source: 'folder' })),
    openSite: vi.fn(() => true)
  }
}

describe('the web3siteData domain', () => {
  it('is for the Settings page only', () => {
    expect(web3siteDataDomain(deps() as unknown as Web3siteDataDeps).pages).toEqual(['settings'])
  })

  it('answers each command with what its dependency says', async () => {
    const d = deps()
    const domain = web3siteDataDomain(d as unknown as Web3siteDataDeps)
    expect(await domain.handle({ type: 'status', origin: ORIGIN }, caller)).toEqual({ busy: null, filesFolder: 'none', private: false })
    expect(await domain.handle({ type: 'openFolder', origin: ORIGIN }, caller)).toEqual({ ok: true })
    expect(await domain.handle({ type: 'delete', origin: ORIGIN }, caller)).toEqual({ ok: true, failed: [] })
    expect(await domain.handle({ type: 'export', origin: ORIGIN }, caller)).toEqual({ ok: true, fileName: 'a.zip', included: { files: 0, storage: true } })
    expect(await domain.handle({ type: 'import', origin: ORIGIN }, caller)).toEqual({ ok: true, kind: 'folder', imported: { files: 2, bytes: 9 }, source: 'folder' })
    expect(d.importData).toHaveBeenCalledWith(ORIGIN, caller)
    expect(await domain.handle({ type: 'openSite', origin: ORIGIN }, caller)).toEqual({ ok: true })
    expect(d.openSite).toHaveBeenCalledWith(ORIGIN, caller)
    expect(d.status).toHaveBeenCalledWith(ORIGIN)
    expect(d.deleteData).toHaveBeenCalledWith(ORIGIN, { integrations: [], extensions: [], libraries: [], keptRecords: false })
    expect(d.exportData).toHaveBeenCalledWith(ORIGIN, caller)
  })

  it('hands Delete the ids the page ticked, and only strings: anything else ticks nothing', async () => {
    const d = deps()
    const domain = web3siteDataDomain(d as unknown as Web3siteDataDeps)
    await domain.handle({ type: 'delete', origin: ORIGIN, remove: { integrations: [`${ORIGIN}#score`, 7, null], extensions: ['abcdefghijklmnopabcdefghijklmnop'], libraries: [`${ORIGIN}#adder`, {}] } }, caller)
    expect(d.deleteData).toHaveBeenLastCalledWith(ORIGIN, { integrations: [`${ORIGIN}#score`], extensions: ['abcdefghijklmnopabcdefghijklmnop'], libraries: [`${ORIGIN}#adder`], keptRecords: false })
    for (const remove of ['all', 7, null, [], { integrations: 'all', extensions: { 0: 'x' } }]) {
      await domain.handle({ type: 'delete', origin: ORIGIN, remove }, caller)
      expect(d.deleteData).toHaveBeenLastCalledWith(ORIGIN, { integrations: [], extensions: [], libraries: [], keptRecords: false })
    }
  })

  it('keeps the keys of the Swarm feeds unless the request ticks them with a true, and nothing else counts', () => {
    expect(choiceOf({ feedKeys: true }).feedKeys).toBe(true)
    for (const feedKeys of [false, 'true', 1, null, [], {}]) expect(choiceOf({ feedKeys }).feedKeys).toBeUndefined()
    expect(choiceOf({}).feedKeys).toBeUndefined()
  })

  it('ends the site\'s id unless the request says to keep it with a true, and nothing else keeps it: an unreadable request ends it', () => {
    expect(choiceOf({ keepId: true }).keepId).toBe(true)
    for (const keepId of [false, 'true', 1, null, [], {}]) expect(choiceOf({ keepId }).keepId).toBeUndefined()
    expect(choiceOf({}).keepId).toBeUndefined()
    expect(choiceOf('keep').keepId).toBeUndefined()
    expect(choiceOf(undefined).keepId).toBeUndefined()
    expect(choiceOf({ integrations: [`${ORIGIN}#score`], feedKeys: true }).keepId).toBeUndefined()
  })

  it('bounds the ids a Delete request names', () => {
    const many = Array.from({ length: 1000 }, (_, index) => `${ORIGIN}#item${String(index)}`)
    expect(choiceOf({ integrations: many }).integrations).toHaveLength(256)
    expect(choiceOf({ extensions: ['x'.repeat(5000)] }).extensions).toEqual([])
    expect(choiceOf({ libraries: many }).libraries).toHaveLength(256)
    expect(choiceOf({ libraries: ['x'.repeat(5000)] }).libraries).toEqual([])
  })

  it('sets the records this version cannot read aside only when the page says so with true', () => {
    expect(choiceOf({ keptRecords: true }).keptRecords).toBe(true)
    for (const kept of [false, 'true', 1, null, {}, undefined]) expect(choiceOf({ keptRecords: kept }).keptRecords).toBe(false)
    expect(choiceOf({ integrations: [`${ORIGIN}#score`] }).keptRecords).toBe(false)
    expect(choiceOf('all').keptRecords).toBe(false)
  })

  it('reads the libraries the page showed, and none from a request that names none: they stay', () => {
    expect(choiceOf({ integrations: [`${ORIGIN}#score`] }).libraries).toEqual([])
    expect(choiceOf({ libraries: 'all' }).libraries).toEqual([])
  })

  it.each(['https://Site.example', 'https://site.example/', 'https://site.example/path', 'site.example', '', 42, null, undefined, { origin: ORIGIN }])('refuses %j as an origin, and calls nothing', async (origin) => {
    const d = deps()
    const domain = web3siteDataDomain(d as unknown as Web3siteDataDeps)
    expect(await domain.handle({ type: 'status', origin }, caller)).toBeUndefined()
    expect(await domain.handle({ type: 'openFolder', origin }, caller)).toMatchObject({ ok: false })
    expect(await domain.handle({ type: 'delete', origin }, caller)).toMatchObject({ ok: false })
    expect(await domain.handle({ type: 'export', origin }, caller)).toMatchObject({ ok: false })
    expect(await domain.handle({ type: 'import', origin }, caller)).toMatchObject({ ok: false })
    expect(await domain.handle({ type: 'openSite', origin }, caller)).toEqual({ ok: false })
    expect(d.status).not.toHaveBeenCalled()
    expect(d.openFolder).not.toHaveBeenCalled()
    expect(d.deleteData).not.toHaveBeenCalled()
    expect(d.exportData).not.toHaveBeenCalled()
    expect(d.importData).not.toHaveBeenCalled()
    expect(d.openSite).not.toHaveBeenCalled()
  })

  it.each([undefined, null, 'delete', 7, { type: 'wipe', origin: ORIGIN }, { type: 5 }, {}])('answers nothing to the unknown command %j', async (command) => {
    const d = deps()
    expect(await web3siteDataDomain(d as unknown as Web3siteDataDeps).handle(command, caller)).toBeUndefined()
    expect(d.deleteData).not.toHaveBeenCalled()
  })
})
