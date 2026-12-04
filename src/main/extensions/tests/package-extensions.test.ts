import { describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseShippedExtensions, refreshBundledExtensions } from '../package-extensions.js'
import { installBundled } from '../install-runner.js'
import { prepareBundledFolder, readBundledRecord } from '../bundled-folder.js'
import { readRegistry, writeRegistry } from '../registry-runner.js'
import { takePendingInstalled } from '../runtime-installed.js'
import { FIXTURE_MANIFEST, buildCrx, fakeSession, makeRsaKeyPair, withTempDir } from './install-runner-fixtures.js'

const PACKAGE = 'orivon.extensions'
const NEVER_ASKED = async (): Promise<boolean> => { throw new Error('asked') }

/** A default profile folder holding `a.crx`, unpacked as a build leaves it, and its list. */
function defaultProfile (root: string, manifest: Record<string, unknown> = FIXTURE_MANIFEST, developer = makeRsaKeyPair()): string {
  const dir = join(root, 'default-profile')
  mkdirSync(join(dir, 'extensions'), { recursive: true })
  const bytes = buildCrx(manifest, developer)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  writeFileSync(join(dir, 'extensions', 'a.crx'), bytes)
  prepareBundledFolder(join(dir, 'extensions'), 'a.crx', 'a', sha256)
  writeFileSync(join(dir, 'bundled-extensions.json'), JSON.stringify([{ package: PACKAGE, declaration: 'a', file: 'a.crx', name: 'A', sha256 }]))
  return dir
}

describe('the list of extensions the packages carry', () => {
  const entry = { package: PACKAGE, declaration: 'a', file: 'a.crx', name: 'A', version: '1', url: 'https://example.invalid/a.crx', sha256: 'f'.repeat(64) }

  it('names the folder each extension is unpacked into after its file, without checking the disk', () => {
    const report = vi.fn()
    expect(parseShippedExtensions(JSON.stringify([{ ...entry, declaration: 'ublock-origin', file: 'ublock-origin.crx', name: 'uBlock Origin' }]), '/p', report))
      .toEqual([{ package: PACKAGE, declaration: 'ublock-origin', name: 'uBlock Origin', sha256: 'f'.repeat(64), folder: 'ublock-origin', path: join('/p', 'extensions', 'ublock-origin') }])
    expect(report).not.toHaveBeenCalled()
  })

  it('leaves out a file whose folder the registry would refuse, so one bad line cannot make the whole registry unreadable', () => {
    const report = vi.fn()
    const list = ['.x.crx', 'a..crx', '../b.crx', 'c/d.crx', 'ok.v2.crx'].map((file) => ({ ...entry, file, name: file }))
    expect(parseShippedExtensions(JSON.stringify(list), '/p', report).map((extension) => extension.folder)).toEqual(['ok.v2'])
    expect(report).toHaveBeenCalledTimes(4)
  })

  it('leaves out an entry that names no package name, declaration id or file digest the browser accepts', () => {
    const report = vi.fn()
    const list = [{ ...entry, package: undefined }, { ...entry, package: 'Not A Package' }, { ...entry, declaration: 'Has Space' }, { ...entry, declaration: 5 }, { ...entry, sha256: 'F'.repeat(64) }, { ...entry, sha256: undefined }]
    expect(parseShippedExtensions(JSON.stringify(list), '/p', report)).toEqual([])
    expect(report).toHaveBeenCalledTimes(6)
  })

  it('gives nothing for text that is not a list', () => {
    const report = vi.fn()
    expect(parseShippedExtensions('{', '/p', report)).toEqual([])
    expect(parseShippedExtensions('{}', '/p', report)).toEqual([])
    expect(report).toHaveBeenCalledTimes(2)
  })
})

describe('refreshBundledExtensions', () => {
  async function seeded (root: string, developer = makeRsaKeyPair()): Promise<{ dir: string, userDataPath: string }> {
    const dir = defaultProfile(root, FIXTURE_MANIFEST, developer)
    const userDataPath = join(root, 'userData')
    const record = readBundledRecord(join(dir, 'extensions'), 'a')
    if (record === undefined) throw new Error('the fixture was not unpacked')
    await installBundled({ userDataPath, session: fakeSession().session, prompt: NEVER_ASKED }, { folder: 'a', path: join(dir, 'extensions', 'a'), record, carriedBy: { package: PACKAGE, declaration: 'a', hash: record.sha256 } }, { pinned: true })
    return { dir, userDataPath }
  }

  it('changes nothing when the entry already describes its folder', async () => {
    await withTempDir(async (root) => {
      const { dir, userDataPath } = await seeded(root)
      const before = readRegistry(userDataPath)
      refreshBundledExtensions(userDataPath, dir)
      expect(readRegistry(userDataPath)).toEqual(before)
    })
  })

  it('records the package, declaration and file that carry an extension installed before they were recorded, leaving it on and as it was', async () => {
    await withTempDir(async (root) => {
      const { dir, userDataPath } = await seeded(root)
      const [entry] = readRegistry(userDataPath)
      // What a profile written before the package was recorded holds: the same entry, whose source names the folder alone.
      writeRegistry(userDataPath, [{ ...entry!, enabled: false, source: { kind: 'bundled', folder: 'a' } }])
      refreshBundledExtensions(userDataPath, dir)
      expect(readRegistry(userDataPath)).toEqual([{ ...entry!, enabled: false, source: { kind: 'bundled', folder: 'a', package: PACKAGE, declaration: 'a', hash: readBundledRecord(join(dir, 'extensions'), 'a')?.sha256 } }])
      const recorded = readRegistry(userDataPath)
      refreshBundledExtensions(userDataPath, dir)
      expect(readRegistry(userDataPath)).toEqual(recorded)
    })
  })

  it('moves the entry to the folder where the application is now, as a package that mounts elsewhere at each start needs', async () => {
    await withTempDir(async (root) => {
      const { dir, userDataPath } = await seeded(root)
      const [entry] = readRegistry(userDataPath)
      writeRegistry(userDataPath, [{ ...entry!, path: join(root, 'gone', 'default-profile', 'extensions', 'a') }])
      refreshBundledExtensions(userDataPath, dir)
      expect(readRegistry(userDataPath)[0]?.path).toBe(join(dir, 'extensions', 'a'))
      expect(readRegistry(userDataPath)[0]?.updatedAt).toBe(entry!.updatedAt)
    })
  })

  it('brings the version of a newer Orivon, keeping what the person chose, and tells the extension it was updated', async () => {
    await withTempDir(async (root) => {
      const developer = makeRsaKeyPair()
      const { userDataPath } = await seeded(root, developer)
      const [entry] = readRegistry(userDataPath)
      takePendingInstalled(entry!.id) // what the first install parked, taken by its worker
      writeRegistry(userDataPath, [{ ...entry!, enabled: false }])
      const newer = join(root, 'newer-orivon', 'default-profile')
      mkdirSync(join(newer, 'extensions'), { recursive: true })
      const bytes = buildCrx({ ...FIXTURE_MANIFEST, version: '2.0.0' }, developer)
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      writeFileSync(join(newer, 'extensions', 'a.crx'), bytes)
      prepareBundledFolder(join(newer, 'extensions'), 'a.crx', 'a', sha256)
      writeFileSync(join(newer, 'bundled-extensions.json'), JSON.stringify([{ package: PACKAGE, declaration: 'a', file: 'a.crx', name: 'A', sha256 }]))

      refreshBundledExtensions(userDataPath, newer)
      const [after] = readRegistry(userDataPath)
      expect(after).toMatchObject({ id: entry!.id, version: '2.0.0', path: join(newer, 'extensions', 'a'), enabled: false, installedAt: entry!.installedAt, source: { kind: 'bundled', folder: 'a', package: PACKAGE, declaration: 'a', hash: sha256 } })
      expect(after!.updatedAt).toBeGreaterThanOrEqual(entry!.updatedAt)
      // Switched off, it is not told anything: nothing loads it.
      expect(takePendingInstalled(entry!.id)).toBeUndefined()

      writeRegistry(userDataPath, [{ ...after!, enabled: true, version: '1.0.0' }])
      refreshBundledExtensions(userDataPath, newer)
      expect(takePendingInstalled(entry!.id)).toEqual({ reason: 'update', previousVersion: '1.0.0' })
    })
  })

  it('leaves alone an extension the person installed over the bundled one, and adds nothing to a registry without it', async () => {
    await withTempDir(async (root) => {
      const { dir, userDataPath } = await seeded(root)
      const [entry] = readRegistry(userDataPath)
      const theirs = { ...entry!, version: '9.0.0', path: join(userDataPath, 'extensions', entry!.id, '9.0.0'), source: { kind: 'file' as const, fileName: '/somewhere/a.crx' } }
      writeRegistry(userDataPath, [theirs])
      refreshBundledExtensions(userDataPath, dir)
      expect(readRegistry(userDataPath)).toEqual([theirs])

      writeRegistry(userDataPath, [])
      refreshBundledExtensions(userDataPath, dir)
      expect(readRegistry(userDataPath)).toEqual([])
    })
  })

  it('keeps the folder an entry has when the folder is another extension', async () => {
    await withTempDir(async (root) => {
      const { userDataPath } = await seeded(root)
      const other = defaultProfile(join(root, 'other'), FIXTURE_MANIFEST, makeRsaKeyPair())
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      const before = readRegistry(userDataPath)
      refreshBundledExtensions(userDataPath, other)
      expect(readRegistry(userDataPath)).toEqual(before)
      expect(log).toHaveBeenCalledWith(expect.stringContaining('is not the extension in'))
      log.mockRestore()
    })
  })

  it('never throws, whatever the list holds', async () => {
    await withTempDir(async (root) => {
      const { dir, userDataPath } = await seeded(root)
      writeFileSync(join(dir, 'bundled-extensions.json'), '{ not json')
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      expect(() => { refreshBundledExtensions(userDataPath, dir) }).not.toThrow()
      log.mockRestore()
    })
  })
})
