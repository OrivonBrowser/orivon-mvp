import { describe, expect, it } from 'vitest'
import { MAX_UNPACK_BYTES } from '../../extensions/unpack-runner.js'
import {
  MAX_ARCHIVED_CODES, MAX_EXPORT_BYTES, SITE_EXPORT_FORMAT, buildManifest, checkEntryName, checkWrittenEntry, codeGrantsOf, createBudget, entryKind, keptOfflineOf,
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

const SCORE = 'WEB3_SCORE_0_1'
const grantRow = (code: string, group: string, over: { principal?: string, duration?: 'remembered' | 'this-time' } = {}): { principal: string, code: string, group: string, duration: 'remembered' | 'this-time' } =>
  ({ principal: ORIGIN, code, group, duration: 'remembered', ...over })

describe('codeGrantsOf', () => {
  it('lists the remembered groups of the site itself, one entry per code, codes and groups in order', () => {
    const rows = [grantRow('IPFS_0_1', 'pin'), grantRow(SCORE, 'read'), grantRow('IPFS_0_1', 'get'), grantRow(SCORE, 'read')]
    expect(codeGrantsOf(rows)).toEqual([{ code: 'IPFS_0_1', groups: ['get', 'pin'] }, { code: SCORE, groups: ['read'] }])
  })

  it('leaves out Only this time rows and every row of an integration principal or an internal caller', () => {
    const rows = [
      grantRow(SCORE, 'read', { duration: 'this-time' }),
      grantRow(SCORE, 'read', { principal: 'integration:https://site.example#score' }),
      grantRow(SCORE, 'read', { principal: 'internal:browser' }),
      grantRow('IPFS_0_1', 'get')
    ]
    expect(codeGrantsOf(rows)).toEqual([{ code: 'IPFS_0_1', groups: ['get'] }])
  })

  it('is empty for a site that holds none, and keeps to what a reader accepts', () => {
    expect(codeGrantsOf([])).toEqual([])
    const many = Array.from({ length: MAX_ARCHIVED_CODES + 5 }, (_, index) => grantRow(`CODE${String(index)}_0_1`, 'read'))
    expect(codeGrantsOf(many)).toHaveLength(MAX_ARCHIVED_CODES)
  })

  it('goes into the permissions only when there is something to carry', () => {
    expect(permissionsOf([], undefined, [], [])).not.toHaveProperty('codeGrants')
    expect(permissionsOf([], undefined, [], [{ code: SCORE, groups: ['read'] }])).toMatchObject({ codeGrants: [{ code: SCORE, groups: ['read'] }] })
  })
})

describe('keptOfflineOf', () => {
  it('is null for a site not kept offline', () => {
    expect(keptOfflineOf(null)).toBeNull()
  })

  it('names the root of a site fetched through a name, and none for another', () => {
    const pin = { version: '1.0.0', bundleHash: 'h', pinnedAt: 7 }
    expect(keptOfflineOf({ ...pin, content: { identity: 'cid:bafy', type: 'ipfs', via: 'content', pointersVerified: true } })).toEqual({ version: '1.0.0', root: 'cid:bafy', bundleHash: 'h', pinnedAt: 7 })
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
      futureMember: [{ origin: 'https://x.example' }],
      permissions: { ...base.permissions, capabilities: [...base.permissions.capabilities, { capability: 'future.thing', patterns: ['*'] }], declined: [...base.permissions.declined, 'future.declined'], futureList: [{ module: 'm' }] }
    }
    const read = parseSiteExportManifest(JSON.stringify(extended), KNOWN)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.manifest.permissions).toEqual(base.permissions)
    expect([...read.notUnderstood].sort()).toEqual(['futureMember', 'permissions.capabilities.future.thing', 'permissions.declined.future.declined', 'permissions.futureList'])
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

describe('reading the code grants of a manifest', () => {
  const withGrants = (codeGrants: unknown): string => {
    const base = buildManifest(input())
    return JSON.stringify({ ...base, permissions: { ...base.permissions, codeGrants } })
  }

  it('reads what the builder wrote, and understands the list', () => {
    const manifest = buildManifest(input({ permissions: permissionsOf([], [], [], [{ code: SCORE, groups: ['read'] }, { code: 'IPFS_0_1', groups: ['get', 'pin'] }]) }))
    expect(parseSiteExportManifest(serializeManifest(manifest), KNOWN)).toEqual({ ok: true, manifest, notUnderstood: [] })
  })

  it('reads an archive that has no list as one that holds no code grant', () => {
    const read = parseSiteExportManifest(serializeManifest(buildManifest(input())), KNOWN)
    expect(read.ok && read.manifest.permissions.codeGrants).toBeFalsy()
  })

  it('keeps a well-formed code the registry may not know, and ignores a member of an entry it does not know', () => {
    const read = parseSiteExportManifest(withGrants([{ code: 'WIDGET_0_1@widgets.example', groups: ['read'], later: true }]), KNOWN)
    expect(read).toMatchObject({ ok: true, manifest: { permissions: { codeGrants: [{ code: 'WIDGET_0_1@widgets.example', groups: ['read'] }] } }, notUnderstood: [] })
  })

  it.each([
    ['a list that is not a list', {}],
    ['an entry that is not an object', ['WEB3_SCORE_0_1']],
    ['a code that is not a standard code', [{ code: 'not a code', groups: ['read'] }]],
    ['a code that is not text', [{ code: 7, groups: ['read'] }]],
    ['no groups', [{ code: SCORE, groups: [] }]],
    ['groups that are not a list', [{ code: SCORE, groups: 'read' }]],
    ['a group that is not a group name', [{ code: SCORE, groups: ['Read'] }]],
    ['a group name that is not text', [{ code: SCORE, groups: [1] }]],
    ['a group named twice', [{ code: SCORE, groups: ['read', 'read'] }]],
    ['too many groups for one code', [{ code: SCORE, groups: Array.from({ length: 17 }, (_, index) => `g${String(index)}`) }]],
    ['a code named twice', [{ code: SCORE, groups: ['read'] }, { code: SCORE, groups: ['write'] }]],
    ['more codes than a site can hold', Array.from({ length: MAX_ARCHIVED_CODES + 1 }, (_, index) => ({ code: `CODE${String(index)}_0_1`, groups: ['read'] }))]
  ])('refuses %s', (_name, codeGrants) => {
    expect(parseSiteExportManifest(withGrants(codeGrants), KNOWN)).toMatchObject({ ok: false, reason: 'a code grant in the manifest is malformed' })
  })
})
