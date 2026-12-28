import AdmZip from 'adm-zip'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readSiteArchive } from '../site-archive-reader.js'
import { MAX_EXPORT_ENTRIES, MAX_EXPORT_FILES, buildManifest, serializeManifest } from '../site-archive.js'

const ORIGIN = 'https://site.example'
const INVENTORY = { cookies: 1, localStorageItems: 1, databases: 0, records: 0, bytes: 40 }

const made: string[] = []
afterEach(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }) })
function tempDir (): string {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-archive-reader-'))
  made.push(dir)
  return dir
}

function manifestJson (over: Record<string, unknown> = {}): string {
  const manifest = buildManifest({
    origin: ORIGIN,
    name: 'A site',
    exportedAt: new Date('2026-10-26T10:00:00Z'),
    orivonVersion: '1.0.0',
    files: { count: 2, bytes: 8 },
    storage: INVENTORY,
    permissions: { capabilities: [{ capability: 'fs', patterns: [] }], declined: ['id'], linkSchemes: ['magnet'] },
    keptOffline: null
  })
  return JSON.stringify({ ...manifest, ...over })
}

interface Part { name: string, data: string, mode?: number }
const GOOD: Part[] = [
  { name: 'files/a.txt', data: 'aaaa' },
  { name: 'files/sub/b.txt', data: 'bbbb' },
  { name: 'storage/indexeddb/index.json', data: '{}' },
  { name: 'storage/cookies.json', data: '[]' },
  { name: 'storage/local-storage.json', data: '[]' }
]

/** Writes a zip whose entry names are put on the entries as given: adm-zip's `addFile` tidies a traversal, an attacker's tool does not. */
function zipOf (parts: readonly Part[], manifest: string | null = manifestJson()): string {
  const zip = new AdmZip()
  const all = [...(manifest === null ? [] : [{ name: 'orivon-export.json', data: manifest }]), ...parts] as Part[]
  // Each entry gets its own placeholder name (adm-zip keys its table by the name an entry was added under) and is renamed in one pass after, so a large archive is not built in quadratic time.
  all.forEach((part, index) => { zip.addFile(`placeholder-${String(index)}`, Buffer.from(part.data)) })
  zip.getEntries().forEach((entry, index) => {
    const part = all[index]
    if (part === undefined) throw new Error('no part')
    entry.entryName = part.name
    if (part.mode !== undefined) entry.header.attr = (part.mode << 16) >>> 0
  })
  const path = join(tempDir(), 'export.orivon-site.zip')
  writeFileSync(path, zip.toBuffer())
  return path
}

describe('readSiteArchive', () => {
  it('reads a sound archive: manifest, files, storage and nothing left unsaid', async () => {
    const read = await readSiteArchive(zipOf(GOOD), ORIGIN)
    if (!read.ok) throw new Error(read.detail)
    expect(read.archive.manifest).toMatchObject({ origin: ORIGIN, name: 'A site', permissions: { capabilities: [{ capability: 'fs' }], declined: ['id'], linkSchemes: ['magnet'] } })
    expect(read.archive.files).toEqual([{ relative: 'a.txt', size: 4 }, { relative: 'sub/b.txt', size: 4 }])
    expect(read.archive.fileBytes).toBe(8)
    expect(read.archive.storage).toEqual(INVENTORY)
    expect(read.archive.notUnderstood).toEqual([])
    expect(await read.archive.storageSource?.read('storage/cookies.json', 100)).toBe('[]')
    expect(await read.archive.storageSource?.read('storage/other.json', 100)).toBeUndefined()
    const target = tempDir()
    expect(await read.archive.writeFiles(target)).toBe(8)
    expect(readFileSync(join(target, 'sub', 'b.txt'), 'utf8')).toBe('bbbb')
  })

  it('reads an archive that left its storage out, and ignores storage entries it holds anyway', async () => {
    const path = zipOf(GOOD, manifestJson({ storage: { leftOut: 'open' } }))
    const read = await readSiteArchive(path, ORIGIN)
    if (!read.ok) throw new Error(read.detail)
    expect(read.archive.storage).toBeNull()
    expect(read.archive.storageSource).toBeUndefined()
  })

  it.each([
    ['a `../` entry', { name: 'files/../../outside.txt', data: 'x' }],
    ['an entry that climbs out', { name: '../outside.txt', data: 'x' }],
    ['an absolute path', { name: '/etc/passwd', data: 'x' }],
    ['a drive letter', { name: 'C:/windows/x', data: 'x' }],
    ['a backslash', { name: 'files\\evil.txt', data: 'x' }],
    ['a control character', { name: 'files/a\nb', data: 'x' }],
    ['a symlink entry', { name: 'files/link', data: '../../etc/passwd', mode: 0o120777 }]
  ])('refuses %s as damaged and reads nothing', async (_label, part) => {
    const read = await readSiteArchive(zipOf([...GOOD, part], manifestJson({ files: { count: 3, bytes: 8 } })), ORIGIN)
    expect(read).toMatchObject({ ok: false, reason: 'damaged' })
  })

  it('refuses the same entry twice', async () => {
    const read = await readSiteArchive(zipOf([...GOOD, { name: 'files/a.txt', data: 'again' }], manifestJson({ files: { count: 3, bytes: 8 } })), ORIGIN)
    expect(read).toMatchObject({ ok: false, reason: 'damaged', detail: expect.stringContaining('twice') })
  })

  it('refuses more entries than an archive may hold', async () => {
    const many = Array.from({ length: MAX_EXPORT_ENTRIES + 1 }, (_, index) => ({ name: `files/f${String(index)}`, data: '' }))
    const read = await readSiteArchive(zipOf(many, manifestJson({ files: { count: many.length, bytes: 0 }, storage: { leftOut: 'open' } })), ORIGIN)
    expect(read).toMatchObject({ ok: false, reason: 'damaged', detail: expect.stringContaining('entries') })
  }, 60_000)

  it('reads an archive that lists as many files as an export may', async () => {
    const files = Array.from({ length: MAX_EXPORT_FILES }, (_, index) => ({ name: `files/f${String(index)}`, data: 'x' }))
    const read = await readSiteArchive(zipOf([...files, ...GOOD.slice(2)], manifestJson({ files: { count: files.length, bytes: files.length } })), ORIGIN)
    expect(read).toMatchObject({ ok: true })
  }, 120_000)

  it('refuses a compression ratio bomb', async () => {
    const bomb = Array.from({ length: 1 }, () => ({ name: 'files/zeros', data: '\0'.repeat(20 * 1024 * 1024) }))
    const read = await readSiteArchive(zipOf(bomb, manifestJson({ files: { count: 1, bytes: 1 }, storage: { leftOut: 'open' } })), ORIGIN)
    expect(read).toMatchObject({ ok: false, reason: 'damaged' })
  }, 60_000)

  it('names the other site when the archive is from another origin', async () => {
    const read = await readSiteArchive(zipOf(GOOD, manifestJson({ origin: 'https://other.example' })), ORIGIN)
    expect(read).toEqual({ ok: false, reason: 'other-origin', detail: 'https://other.example' })
  })

  it('refuses another major version as newer', async () => {
    const read = await readSiteArchive(zipOf(GOOD, manifestJson({ format: 'orivon-site-export/2' })), ORIGIN)
    expect(read).toMatchObject({ ok: false, reason: 'newer' })
  })

  it.each([
    ['a zip with no manifest', () => zipOf(GOOD, null)],
    ['a manifest of another kind', () => zipOf(GOOD, JSON.stringify({ hello: 1 }))],
    ['a manifest that is not JSON', () => zipOf(GOOD, 'not json')],
    ['a file that is not a zip', () => { const path = join(tempDir(), 'x.zip'); writeFileSync(path, 'plain text'); return path }]
  ])('says %s is not an export', async (_label, make) => {
    expect(await readSiteArchive(make(), ORIGIN)).toMatchObject({ ok: false, reason: 'not-export' })
  })

  it('says a file that is not there cannot be read', async () => {
    expect(await readSiteArchive(join(tempDir(), 'missing.zip'), ORIGIN)).toMatchObject({ ok: false, reason: 'unreadable' })
  })

  it('refuses a manifest over 1 MiB', async () => {
    const big = manifestJson({ name: 'x', padding: randomBytes(1024 * 1024).toString('base64') })
    expect(await readSiteArchive(zipOf(GOOD, big), ORIGIN)).toMatchObject({ ok: false, reason: 'damaged', detail: expect.stringContaining('manifest is too large') })
  })

  it('refuses counts the manifest gets wrong, and storage it lists but does not hold', async () => {
    expect(await readSiteArchive(zipOf(GOOD, manifestJson({ files: { count: 5, bytes: 8 } })), ORIGIN)).toMatchObject({ ok: false, reason: 'damaged' })
    expect(await readSiteArchive(zipOf(GOOD.slice(0, 2)), ORIGIN)).toMatchObject({ ok: false, reason: 'damaged', detail: expect.stringContaining('browser storage') })
  })

  it('refuses a file name this computer cannot keep, naming it', async () => {
    const parts = [{ name: 'files/ok.txt', data: 'a' }, { name: 'files/sub/aux.txt', data: 'a' }]
    const path = zipOf(parts, manifestJson({ files: { count: 2, bytes: 2 }, storage: { leftOut: 'open' } }))
    expect(await readSiteArchive(path, ORIGIN, { platform: 'win32' })).toEqual({ ok: false, reason: 'name', detail: 'sub/aux.txt' })
    expect((await readSiteArchive(path, ORIGIN, { platform: 'linux' })).ok).toBe(true)
  })

  it('refuses a superscript device name as a file name on Windows', async () => {
    const parts = [{ name: 'files/ok.txt', data: 'a' }, { name: 'files/sub/COM\u00b9.txt', data: 'a' }]
    const path = zipOf(parts, manifestJson({ files: { count: 2, bytes: 2 }, storage: { leftOut: 'open' } }))
    expect(await readSiteArchive(path, ORIGIN, { platform: 'win32' })).toEqual({ ok: false, reason: 'name', detail: 'sub/COM\u00b9.txt' })
    expect((await readSiteArchive(path, ORIGIN, { platform: 'linux' })).ok).toBe(true)
  })

  it('ignores what it does not know and reports it: members, permission lists, capabilities and folders', async () => {
    const manifest = JSON.parse(manifestJson()) as Record<string, unknown>
    manifest['future'] = { x: 1 }
    manifest['permissions'] = { capabilities: [{ capability: 'fs', patterns: [] }, { capability: 'teleport', patterns: [] }], declined: [], linkSchemes: [], futureList: [{ any: true }] }
    const read = await readSiteArchive(zipOf([...GOOD, { name: 'extras/readme.txt', data: 'hi' }], JSON.stringify(manifest)), ORIGIN)
    if (!read.ok) throw new Error(read.detail)
    expect([...read.archive.notUnderstood].sort()).toEqual(['folder.extras', 'future', 'permissions.capabilities.teleport', 'permissions.futureList'])
    expect(read.archive.manifest.permissions.capabilities).toEqual([{ capability: 'fs', patterns: [] }])
  })

  it('carries the code grants of the manifest, whether or not this build defines the code', async () => {
    const manifest = JSON.parse(manifestJson()) as Record<string, unknown>
    manifest['permissions'] = { capabilities: [], declined: [], linkSchemes: [], codeGrants: [{ code: 'WEB3_SCORE_0_1', groups: ['read'] }, { code: 'WIDGET_0_1', groups: ['draw', 'save'] }] }
    const read = await readSiteArchive(zipOf(GOOD, JSON.stringify(manifest)), ORIGIN)
    if (!read.ok) throw new Error(read.detail)
    expect(read.archive.manifest.permissions.codeGrants).toEqual([{ code: 'WEB3_SCORE_0_1', groups: ['read'] }, { code: 'WIDGET_0_1', groups: ['draw', 'save'] }])
    expect(read.archive.notUnderstood).toEqual([])
  })

  it.each([
    ['a code that is not a standard code', [{ code: 'web3 score', groups: ['read'] }]],
    ['an entry with no groups', [{ code: 'WEB3_SCORE_0_1', groups: [] }]],
    ['more codes than a site can hold', Array.from({ length: 65 }, (_, index) => ({ code: `CODE${String(index)}_0_1`, groups: ['read'] }))]
  ])('refuses an archive whose manifest has %s as damaged, before anything is asked', async (_name, codeGrants) => {
    const manifest = JSON.parse(manifestJson()) as Record<string, unknown>
    manifest['permissions'] = { capabilities: [], declined: [], linkSchemes: [], codeGrants }
    expect(await readSiteArchive(zipOf(GOOD, JSON.stringify(manifest)), ORIGIN)).toEqual({ ok: false, reason: 'damaged', detail: 'a code grant in the manifest is malformed' })
  })

  it('never overwrites a file already in the folder it writes to', async () => {
    const read = await readSiteArchive(zipOf(GOOD), ORIGIN)
    if (!read.ok) throw new Error(read.detail)
    const target = tempDir()
    await read.archive.writeFiles(target)
    await expect(read.archive.writeFiles(target)).rejects.toThrow()
  })
})

describe('serializeManifest round trip', () => {
  it('reads what the writer wrote', async () => {
    const text = serializeManifest(buildManifest({ origin: ORIGIN, name: 'n', exportedAt: new Date(0), orivonVersion: '1', files: { count: 0, bytes: 0 }, storage: { leftOut: 'open' }, permissions: { capabilities: [], declined: [], linkSchemes: [] }, keptOffline: null }))
    const read = await readSiteArchive(zipOf([], text), ORIGIN)
    expect(read.ok).toBe(true)
  })
})
