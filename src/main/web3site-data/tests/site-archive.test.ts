import { describe, expect, it } from 'vitest'
import { MAX_UNPACK_BYTES } from '../../extensions/unpack-runner.js'
import {
  MAX_EXPORT_BYTES, SITE_EXPORT_FORMAT, buildManifest, checkEntryName, checkWrittenEntry, createBudget, entryKind, keptOfflineOf,
  parseSiteExportManifest, permissionsOf, serializeManifest
} from '../site-archive.js'
import type { ManifestInput } from '../site-archive.js'

const ORIGIN = 'https://site.example'
const KNOWN = (capability: string): boolean => ['fs', 'id', 'https.connect'].includes(capability)

function input (over: Partial<ManifestInput> = {}): ManifestInput {
  return {
    origin: ORIGIN,
    name: 'A site',
    exportedAt: new Date('2026-10-26T10:00:00Z'),
    orivonVersion: '1.2.3',
    files: { count: 2, bytes: 10 },
    storage: { cookies: 1, localStorageItems: 2, databases: 0, records: 0, bytes: 99 },
    permissions: permissionsOf([{ capability: 'fs', patterns: [] }, { capability: 'https.connect', patterns: ['a.example', 'b.example'] }], ['id'], ['magnet']),
    keptOffline: { version: '1.0.0', root: 'cid:bafy', bundleHash: 'abc', pinnedAt: 5 },
    ...over
  }
}

describe('the export cap', () => {
  it('is the cap on an unpacked extension', () => {
    expect(MAX_EXPORT_BYTES).toBe(MAX_UNPACK_BYTES)
  })

  it('refuses a byte past the limit and keeps what it counted', () => {
    const budget = createBudget(10)
    expect(budget.spend(6)).toBe(true)
    expect(budget.spend(5)).toBe(false)
    expect(budget.spent()).toBe(6)
    expect(budget.left()).toBe(4)
  })
})

describe('entry names', () => {
  it.each(['../x', 'files/../x', '/etc/passwd', 'C:/x', 'files//x', 'files/./x', 'files/a\\b', 'files/a\u0000b', '', 'files/x/'])('refuses %j', (name) => {
    expect(checkEntryName(name).ok).toBe(false)
  })

  it('refuses a name longer than a path may be', () => {
    expect(checkEntryName(`files/${'a'.repeat(1100)}`).ok).toBe(false)
  })

  it('tells the parts of an archive apart by the first folder', () => {
    expect(['orivon-export.json', 'files/a', 'storage/cookies.json', 'extra/x', 'orivon-export.jsonx'].map(entryKind)).toEqual(['manifest', 'files', 'storage', 'unknown', 'unknown'])
  })

  it('writes only the manifest, files and the paths of a storage copy', () => {
    for (const name of ['orivon-export.json', 'files/a.txt', 'files/dir/ü.txt', 'storage/cookies.json', 'storage/indexeddb/index.json', 'storage/indexeddb/0/1/2.json']) expect(checkWrittenEntry(name).ok, name).toBe(true)
    for (const name of ['files/', 'storage/other.json', 'storage/indexeddb/01/0/0.json', 'extra/x', 'files/../x']) expect(checkWrittenEntry(name).ok, name).toBe(false)
  })
})

describe('permissionsOf', () => {
  it('merges the grants of one capability and sorts the rest', () => {
    const part = permissionsOf([{ capability: 'https.connect', patterns: ['a'] }, { capability: 'fs', patterns: [] }, { capability: 'https.connect', patterns: ['a', 'b'] }], ['id', 'fs', 'id'], ['web+x', 'magnet', 'magnet'])
    expect(part).toEqual({ capabilities: [{ capability: 'https.connect', patterns: ['a', 'b'] }, { capability: 'fs', patterns: [] }], declined: ['fs', 'id'], linkSchemes: ['magnet', 'web+x'] })
  })

  it('reads a site that declined nothing as an empty list', () => {
    expect(permissionsOf([], undefined, []).declined).toEqual([])
  })
})

describe('keptOfflineOf', () => {
  it('is null for a site not kept offline', () => {
    expect(keptOfflineOf(null)).toBeNull()
  })

  it('names the root of a site fetched through a name, and none for another', () => {
    const pin = { version: '1.0.0', bundleHash: 'h', pinnedAt: 7 }
    expect(keptOfflineOf({ ...pin, content: { cid: 'bafy', via: 'ipfs', pointersVerified: true } })).toEqual({ version: '1.0.0', root: 'cid:bafy', bundleHash: 'h', pinnedAt: 7 })
    expect(keptOfflineOf(pin)).toEqual({ version: '1.0.0', root: null, bundleHash: 'h', pinnedAt: 7 })
  })
})

describe('buildManifest', () => {
  it('writes the format, the time as ISO and a name without control characters', () => {
    const manifest = buildManifest(input({ name: 'Bad\nname\u0000' }))
    expect(manifest.format).toBe(SITE_EXPORT_FORMAT)
    expect(manifest.exportedAt).toBe('2026-10-26T10:00:00.000Z')
    expect(manifest.name).toBe('Bad name')
  })

  it('bounds a name the site chose', () => {
    expect(buildManifest(input({ name: 'x'.repeat(1000) })).name).toHaveLength(200)
  })

  it.each(['open', 'background', 'too-large', 'shared-storage'] as const)('says why storage is left out: %s', (leftOut) => {
    const manifest = buildManifest(input({ storage: { leftOut } }))
    const read = parseSiteExportManifest(serializeManifest(manifest), KNOWN)
    expect(read).toMatchObject({ ok: true, manifest: { storage: { leftOut } } })
  })
})

describe('reading a manifest as a reader of this version', () => {
  it('reads what the builder wrote, whole', () => {
    const manifest = buildManifest(input())
    const read = parseSiteExportManifest(serializeManifest(manifest), KNOWN)
    expect(read).toEqual({ ok: true, manifest, notUnderstood: [] })
  })

  it('refuses another major version and names it', () => {
    const text = JSON.stringify({ ...buildManifest(input()), format: 'orivon-site-export/2' })
    expect(parseSiteExportManifest(text, KNOWN)).toMatchObject({ ok: false, reason: expect.stringContaining('orivon-site-export/2') })
  })

  it.each(['not json', '[]', '{}', '{"format":"zip/1"}', '{"format":"orivon-site-export/1"}'])('refuses %s', (text) => {
    expect(parseSiteExportManifest(text, KNOWN).ok).toBe(false)
  })

  it('ignores a member, a permissions list and a capability it does not know, and grants nothing from them', () => {
    const base = buildManifest(input())
    const extended = {
      ...base,
      codeGrants: [{ origin: 'https://x.example' }],
      permissions: { ...base.permissions, capabilities: [...base.permissions.capabilities, { capability: 'future.thing', patterns: ['*'] }], declined: [...base.permissions.declined, 'future.declined'], codeGrants: [{ module: 'm' }] }
    }
    const read = parseSiteExportManifest(JSON.stringify(extended), KNOWN)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.manifest.permissions).toEqual(base.permissions)
    expect([...read.notUnderstood].sort()).toEqual(['codeGrants', 'permissions.capabilities.future.thing', 'permissions.codeGrants', 'permissions.declined.future.declined'])
  })

  it('refuses a manifest that names a site that is not an origin', () => {
    expect(parseSiteExportManifest(JSON.stringify({ ...buildManifest(input()), origin: 'https://site.example/path' }), KNOWN).ok).toBe(false)
  })

  it('refuses a malformed permission', () => {
    const base = buildManifest(input())
    const text = JSON.stringify({ ...base, permissions: { ...base.permissions, capabilities: [{ capability: 'fs', patterns: 'all' }] } })
    expect(parseSiteExportManifest(text, KNOWN).ok).toBe(false)
  })
})
