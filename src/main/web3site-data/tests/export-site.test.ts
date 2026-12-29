import AdmZip from 'adm-zip'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createExporter, defaultExportName } from '../export-site.js'
import { readSiteArchive } from '../site-archive-reader.js'
import type { ExportDeps } from '../export-site.js'
import { parseSiteExportManifest } from '../site-archive.js'
import { readSiteFiles, writeArchive } from '../site-archive-runner.js'
import type { SiteBusy } from '../site-busy.js'

const ORIGIN = 'https://site.example'
const INVENTORY = { cookies: 1, localStorageItems: 1, databases: 0, records: 0, bytes: 40 }

const made: string[] = []
function tempDir (): string {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-export-site-'))
  made.push(dir)
  return dir
}
afterEach(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }) })

interface Rig { deps: ExportDeps<null>, target: string, filesDir: string, busy: SiteBusy[], pickSave: ReturnType<typeof vi.fn>, exportStorage: ReturnType<typeof vi.fn> }

function rig (over: Partial<ExportDeps<null>> = {}): Rig {
  const dir = tempDir()
  const filesDir = join(dir, 'files')
  mkdirSync(filesDir)
  writeFileSync(join(filesDir, 'kept.txt'), 'hello')
  const target = join(dir, 'out.orivon-site.zip')
  const busy: SiteBusy[] = [null]
  const pickSave = vi.fn(async () => target)
  const exportStorage = vi.fn(async (_origin: string, sink: { write: (path: string, data: string) => Promise<void> }) => {
    await sink.write('storage/local-storage.json', '[["k","v"]]')
    await sink.write('storage/cookies.json', '[]')
    return { ok: true as const, inventory: INVENTORY, skippedValues: 0 }
  })
  const deps: ExportDeps<null> = {
    isPrivate: false,
    pickSave,
    busy: async () => busy.length > 1 ? busy.shift() ?? null : busy[0] ?? null,
    readFiles: async (_origin, maxBytes, exclude) => await readSiteFiles(filesDir, maxBytes, exclude),
    exportStorage,
    writeArchive,
    grants: async () => [{ capability: 'fs', patterns: [] }],
    codeGrants: () => [],
    declined: async () => ['id'],
    linkSchemes: () => ['magnet'],
    pin: async () => ({ version: '1.0.0', bundleHash: 'h', pinnedAt: 1 }),
    siteName: async () => 'A site',
    display: () => 'https://site.example',
    now: () => new Date('2026-10-26T10:00:00Z'),
    orivonVersion: '9.9.9',
    ...over
  }
  return { deps, target, filesDir, busy, pickSave, exportStorage }
}

const names = (target: string): string[] => new AdmZip(target).getEntries().map((entry) => entry.entryName).sort()
const manifestOf = (target: string) => {
  const read = parseSiteExportManifest(new AdmZip(target).readAsText('orivon-export.json'), () => true)
  if (!read.ok) throw new Error(read.reason)
  return read.manifest
}

describe('defaultExportName', () => {
  it('is the domain and the day', () => {
    expect(defaultExportName('https://site.example', new Date('2026-10-26T23:59:00Z'))).toBe('site.example-2026-10-26.orivon-site.zip')
  })

  it('holds nothing a file name cannot', () => {
    expect(defaultExportName('ipfs://bafy/x?y', new Date('2026-01-02T00:00:00Z'))).toBe('ipfs-bafy-x-y-2026-01-02.orivon-site.zip')
    expect(defaultExportName('///', new Date('2026-01-02T00:00:00Z'))).toBe('site-2026-01-02.orivon-site.zip')
  })
})

describe('exporting a site', () => {
  it('writes files, storage, permissions and the offline reference with no tab open', async () => {
    const { deps, target, pickSave } = rig()
    const reply = await createExporter(deps)(ORIGIN, null)
    expect(reply).toEqual({ ok: true, fileName: 'out.orivon-site.zip', included: { files: 1, storage: true } })
    expect(pickSave).toHaveBeenCalledWith('site.example-2026-10-26.orivon-site.zip', null)
    expect(names(target)).toEqual(['files/kept.txt', 'orivon-export.json', 'storage/cookies.json', 'storage/local-storage.json'])
    expect(manifestOf(target)).toMatchObject({
      origin: ORIGIN, name: 'A site', orivonVersion: '9.9.9', files: { count: 1, bytes: 5 }, storage: INVENTORY,
      permissions: { capabilities: [{ capability: 'fs', patterns: [] }], declined: ['id'], linkSchemes: ['magnet'] },
      keptOffline: { version: '1.0.0', root: null, bundleHash: 'h', pinnedAt: 1 }
    })
  })

  it.each(['open', 'background'] as const)('leaves storage out while the site is %s, and still exports the rest', async (busy) => {
    const { deps, target, exportStorage } = rig({ busy: async () => busy })
    expect(await createExporter(deps)(ORIGIN, null)).toEqual({ ok: true, fileName: 'out.orivon-site.zip', included: { files: 1, storage: false }, leftOut: busy })
    expect(exportStorage).not.toHaveBeenCalled()
    expect(names(target)).toEqual(['files/kept.txt', 'orivon-export.json'])
    expect(manifestOf(target).storage).toEqual({ leftOut: busy })
  })

  it('leaves storage out when the site shares the browser\'s storage', async () => {
    const { deps, exportStorage } = rig({ sharesStorage: () => true })
    expect(await createExporter(deps)(ORIGIN, null)).toMatchObject({ ok: true, leftOut: 'shared-storage' })
    expect(exportStorage).not.toHaveBeenCalled()
  })

  it('drops the copy when a tab opened while it ran', async () => {
    const { deps, target, busy } = rig()
    busy.push('open')
    expect(await createExporter(deps)(ORIGIN, null)).toMatchObject({ ok: true, included: { storage: false }, leftOut: 'open' })
    expect(names(target)).toEqual(['files/kept.txt', 'orivon-export.json'])
  })

  it('leaves storage out when it is too large, and still exports the rest', async () => {
    const { deps } = rig({ exportStorage: async () => ({ ok: false, reason: 'too-large' }) })
    expect(await createExporter(deps)(ORIGIN, null)).toMatchObject({ ok: true, leftOut: 'too-large' })
  })

  it('is not an export at all when the storage copy fails for another reason', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { deps, target } = rig({ exportStorage: async () => ({ ok: false, reason: 'blocked' }) })
    expect(await createExporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'failed' })
    error.mockRestore()
    expect(readdirSync(join(target, '..')).filter((name) => name.includes('out'))).toEqual([])
  })

  it('refuses in a private window before asking for a file', async () => {
    const { deps, pickSave } = rig({ isPrivate: true })
    expect(await createExporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'private' })
    expect(pickSave).not.toHaveBeenCalled()
  })

  it('does nothing when the person cancels', async () => {
    const { deps, exportStorage } = rig({ pickSave: async () => undefined })
    expect(await createExporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'cancelled' })
    expect(exportStorage).not.toHaveBeenCalled()
  })

  it('refuses a site whose files pass the cap, and writes nothing', async () => {
    const { deps, target } = rig({ readFiles: async () => ({ ok: false, reason: 'too-large' }) })
    expect(await createExporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'too-large' })
    expect(readdirSync(join(target, '..')).filter((name) => name.endsWith('.zip'))).toEqual([])
  })

  it('gives the storage copy only the room the files left', async () => {
    const { deps, exportStorage } = rig({ readFiles: async () => ({ ok: true, entries: [], bytes: 1024 * 1024 * 1024 - 2 * 1024 * 1024 - 10, skipped: 0 }) })
    await createExporter(deps)(ORIGIN, null)
    expect(exportStorage.mock.calls[0]?.[2]).toEqual({ maxBytes: 1024 * 1024 + 10 })
  })

  it('names the archive after the domain when the site gave itself no name', async () => {
    const { deps, target } = rig({ siteName: async () => undefined })
    await createExporter(deps)(ORIGIN, null)
    expect(manifestOf(target).name).toBe('https://site.example')
  })

  it('exports one site once at a time', async () => {
    let release: () => void = () => {}
    const { deps } = rig({ pickSave: async () => await new Promise<string>((resolve) => { release = () => { resolve(join(tempDir(), 'a.zip')) } }) })
    const exporter = createExporter(deps)
    const first = exporter(ORIGIN, null)
    expect(await exporter(ORIGIN, null)).toEqual({ ok: false, reason: 'failed' })
    release()
    expect((await first).ok).toBe(true)
  })

  it('lists the offline copy of a site fetched through a name by its root', async () => {
    const { deps, target } = rig({ pin: async () => ({ version: '2.0.0', bundleHash: 'h', pinnedAt: 3, content: { identity: 'cid:bafyroot', type: 'ipfs', via: 'content', pointersVerified: true } }) })
    await createExporter(deps)(ORIGIN, null)
    expect(manifestOf(target).keptOffline).toEqual({ version: '2.0.0', root: 'cid:bafyroot', bundleHash: 'h', pinnedAt: 3 })
  })

  it('carries the remembered code grants of the site itself, and none of an integration it offers or of a visit', async () => {
    const ledger = new CodeGrantLedger({ now: () => 1 })
    const integration = integrationPrincipal(ORIGIN, 'score')
    if (integration === null) throw new Error('no principal')
    ledger.grant(ORIGIN, 'WEB3_SCORE_0_1', ['read'], { duration: 'remembered' })
    ledger.grant(ORIGIN, 'IPFS_0_1', ['get', 'pin'], { duration: 'remembered' })
    ledger.grant(ORIGIN, 'BTC_NET_0_1', ['read'], { duration: 'this-time' })
    ledger.grant(integration, 'ETH_NET_0_1', ['read'], { duration: 'remembered' })
    const use = createUseCapability({ ledger, standards: undefined, now: () => 1, canonical: (origin) => origin })
    const { deps, target } = rig({ codeGrants: (origin) => use.granted(origin) })
    await createExporter(deps)(ORIGIN, null)
    expect(manifestOf(target).permissions.codeGrants).toEqual([{ code: 'IPFS_0_1', groups: ['get', 'pin'] }, { code: 'WEB3_SCORE_0_1', groups: ['read'] }])
    expect(new AdmZip(target).readAsText('orivon-export.json')).not.toContain('ETH_NET_0_1')
  })

  it('is read back by the importer\'s reader with the same code grants', async () => {
    const { deps, target } = rig({ busy: async () => 'open', codeGrants: () => [{ principal: ORIGIN, code: 'WEB3_SCORE_0_1', group: 'read', duration: 'remembered' }] })
    await createExporter(deps)(ORIGIN, null)
    const read = await readSiteArchive(target, ORIGIN)
    if (!read.ok) throw new Error(read.detail)
    expect(read.archive.manifest.permissions.codeGrants).toEqual([{ code: 'WEB3_SCORE_0_1', groups: ['read'] }])
    expect(read.archive.notUnderstood).toEqual([])
  })

  it('writes no list for a site that holds no code grant', async () => {
    const { deps, target } = rig()
    await createExporter(deps)(ORIGIN, null)
    expect(manifestOf(target).permissions).not.toHaveProperty('codeGrants')
  })
})
