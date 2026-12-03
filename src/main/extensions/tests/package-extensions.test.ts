import { describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { addDefaultExtensions, parseShippedExtensions, refreshBundledExtensions, restoreBundledExtension, shippedExtensions, turnOnBundledExtension } from '../package-extensions.js'
import { uninstall } from '../install-lifecycle.js'
import { prepareBundledFolder } from '../bundled-folder.js'
import { readRegistry, writeRegistry } from '../registry-runner.js'
import { takePendingInstalled } from '../runtime-installed.js'
import { FIXTURE_MANIFEST, buildCrx, fakeSession, makeRsaKeyPair, withTempDir } from './install-runner-fixtures.js'

const PACKAGE = 'orivon.extensions'
/** What the default profile lists: the declaration `a` of the package, pinned to the toolbar. */
const LISTED = JSON.stringify([{ package: PACKAGE, declaration: 'a', pinned: true }])

/** A default profile folder holding `a.crx`, unpacked as a build leaves it, and its list. */
function defaultProfile (root: string, manifest: Record<string, unknown> = FIXTURE_MANIFEST, developer = makeRsaKeyPair()): string {
  const dir = join(root, 'default-profile')
  mkdirSync(join(dir, 'extensions'), { recursive: true })
  const bytes = buildCrx(manifest, developer)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  writeFileSync(join(dir, 'extensions', 'a.crx'), bytes)
  prepareBundledFolder(join(dir, 'extensions'), 'a.crx', 'a', sha256)
  writeFileSync(join(dir, 'bundled-extensions.json'), JSON.stringify([{ package: PACKAGE, declaration: 'a', file: 'a.crx', name: 'A', sha256 }]))
  writeFileSync(join(dir, 'default-extensions.json'), LISTED)
  return dir
}

describe('the list of extensions the packages carry', () => {
  const entry = { package: PACKAGE, declaration: 'a', file: 'a.crx', name: 'A', version: '1', url: 'https://example.invalid/a.crx', sha256: 'f'.repeat(64) }

  it('names the folder each extension is unpacked into after its file, without checking the disk', () => {
    const report = vi.fn()
    expect(parseShippedExtensions(JSON.stringify([{ ...entry, declaration: 'ublock-origin', file: 'ublock-origin.crx', name: 'uBlock Origin' }]), '/p', report))
      .toEqual([{ package: PACKAGE, declaration: 'ublock-origin', name: 'uBlock Origin', folder: 'ublock-origin', path: join('/p', 'extensions', 'ublock-origin') }])
    expect(report).not.toHaveBeenCalled()
  })

  it('leaves out a file whose folder the registry would refuse, so one bad line cannot make the whole registry unreadable', () => {
    const report = vi.fn()
    const list = ['.x.crx', 'a..crx', '../b.crx', 'c/d.crx', 'ok.v2.crx'].map((file) => ({ ...entry, file, name: file }))
    expect(parseShippedExtensions(JSON.stringify(list), '/p', report).map((extension) => extension.folder)).toEqual(['ok.v2'])
    expect(report).toHaveBeenCalledTimes(4)
  })

  it('leaves out an entry that names no package name or declaration id the browser accepts', () => {
    const report = vi.fn()
    const list = [{ ...entry, package: undefined }, { ...entry, package: 'Not A Package' }, { ...entry, declaration: 'Has Space' }, { ...entry, declaration: 5 }]
    expect(parseShippedExtensions(JSON.stringify(list), '/p', report)).toEqual([])
    expect(report).toHaveBeenCalledTimes(4)
  })

  it('gives nothing for text that is not a list', () => {
    const report = vi.fn()
    expect(parseShippedExtensions('{', '/p', report)).toEqual([])
    expect(parseShippedExtensions('{}', '/p', report)).toEqual([])
    expect(report).toHaveBeenCalledTimes(2)
  })

  it('lists an entry whose unpacked folder is present, and reports and skips one whose folder is missing or whose list cannot be read', async () => {
    await withTempDir(async (root) => {
      mkdirSync(join(root, 'extensions', 'a'), { recursive: true })
      writeFileSync(join(root, 'extensions', 'a', 'manifest.json'), '{}')
      const report = vi.fn()
      expect(await shippedExtensions(root, report)).toEqual([])
      expect(report).toHaveBeenCalledTimes(1)
      writeFileSync(join(root, 'bundled-extensions.json'), JSON.stringify([entry, { ...entry, file: 'b.crx', name: 'B' }]))
      expect(await shippedExtensions(root, report)).toEqual([{ package: PACKAGE, declaration: 'a', name: 'A', folder: 'a', path: join(root, 'extensions', 'a') }])
      expect(report).toHaveBeenCalledTimes(2)
      expect(report.mock.calls[1]![0]).toContain('B')
    })
  })
})

describe('addDefaultExtensions', () => {
  it('installs each listed extension, and leaves the registry file in place so no later start seeds again', async () => {
    await withTempDir(async (root) => {
      const dir = defaultProfile(root)
      const userDataPath = join(root, 'userData')
      expect(existsSync(join(userDataPath, 'extensions', 'registry.json'))).toBe(false)

      await addDefaultExtensions({ userDataPath, session: fakeSession().session, prompt: async () => { throw new Error('asked') } }, dir)

      expect(readRegistry(userDataPath)).toHaveLength(1)
      expect(readRegistry(userDataPath)[0]?.path).toBe(join(dir, 'extensions', 'a'))
      expect(existsSync(join(userDataPath, 'extensions', 'registry.json'))).toBe(true)
    })
  })

  it('records each extension as carried by the package and declaration the list names, pinned as the list says', async () => {
    await withTempDir(async (root) => {
      const dir = defaultProfile(root)
      const userDataPath = join(root, 'userData')
      await addDefaultExtensions({ userDataPath, session: fakeSession().session, prompt: async () => { throw new Error('asked') } }, dir)
      expect(readRegistry(userDataPath)[0]?.source).toEqual({ kind: 'bundled', folder: 'a', package: PACKAGE, declaration: 'a' })
    })
  })

  it('adds nothing for a declaration no package of the build carries, and says so', async () => {
    await withTempDir(async (root) => {
      const dir = defaultProfile(root)
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      writeFileSync(join(dir, 'default-extensions.json'), JSON.stringify([{ package: PACKAGE, declaration: 'other', pinned: false }, { package: 'orivon.search', declaration: 'a', pinned: false }]))
      await addDefaultExtensions({ userDataPath: join(root, 'userData'), session: fakeSession().session, prompt: async () => true }, dir)
      expect(readRegistry(join(root, 'userData'))).toEqual([])
      expect(log).toHaveBeenCalledWith(expect.stringContaining('other of orivon.extensions was not installed'))
      expect(log).toHaveBeenCalledWith(expect.stringContaining('a of orivon.search was not installed'))
      log.mockRestore()
    })
  })

  it('logs an extension that is not unpacked and carries on', async () => {
    await withTempDir(async (root) => {
      const dir = join(root, 'default-profile')
      mkdirSync(join(dir, 'extensions'), { recursive: true })
      writeFileSync(join(dir, 'extensions', 'bad.crx'), 'not a crx')
      writeFileSync(join(dir, 'bundled-extensions.json'), JSON.stringify([{ package: PACKAGE, declaration: 'a', file: 'bad.crx', name: 'Bad' }]))
      writeFileSync(join(dir, 'default-extensions.json'), LISTED)
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      await addDefaultExtensions({ userDataPath: join(root, 'userData'), session: fakeSession().session, prompt: async () => true }, dir)
      expect(log).toHaveBeenCalledWith(expect.stringContaining('Bad is not installed'))
      log.mockRestore()
    })
  })

  it('logs a folder whose record is missing and carries on', async () => {
    await withTempDir(async (root) => {
      const dir = defaultProfile(root)
      rmSync(join(dir, 'extensions', 'a.bundled.json'))
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      await addDefaultExtensions({ userDataPath: join(root, 'userData'), session: fakeSession().session, prompt: async () => true }, dir)
      expect(log).toHaveBeenCalledWith(expect.stringContaining('A was not installed'))
      expect(readRegistry(join(root, 'userData'))).toEqual([])
      log.mockRestore()
    })
  })
})

describe('refreshBundledExtensions', () => {
  async function seeded (root: string, developer = makeRsaKeyPair()): Promise<{ dir: string, userDataPath: string }> {
    const dir = defaultProfile(root, FIXTURE_MANIFEST, developer)
    const userDataPath = join(root, 'userData')
    await addDefaultExtensions({ userDataPath, session: fakeSession().session, prompt: async () => { throw new Error('asked') } }, dir)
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

  it('records the package and declaration that carry an extension installed before they were recorded, leaving it on and as it was', async () => {
    await withTempDir(async (root) => {
      const { dir, userDataPath } = await seeded(root)
      const [entry] = readRegistry(userDataPath)
      // What a profile written before the package was recorded holds: the same entry, whose source names the folder alone.
      writeRegistry(userDataPath, [{ ...entry!, enabled: false, source: { kind: 'bundled', folder: 'a' } }])
      refreshBundledExtensions(userDataPath, dir)
      expect(readRegistry(userDataPath)).toEqual([{ ...entry!, enabled: false, source: { kind: 'bundled', folder: 'a', package: PACKAGE, declaration: 'a' } }])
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
      writeFileSync(join(newer, 'extensions', 'a.crx'), bytes)
      prepareBundledFolder(join(newer, 'extensions'), 'a.crx', 'a', createHash('sha256').update(bytes).digest('hex'))
      writeFileSync(join(newer, 'bundled-extensions.json'), JSON.stringify([{ package: PACKAGE, declaration: 'a', file: 'a.crx', name: 'A' }]))

      refreshBundledExtensions(userDataPath, newer)
      const [after] = readRegistry(userDataPath)
      expect(after).toMatchObject({ id: entry!.id, version: '2.0.0', path: join(newer, 'extensions', 'a'), enabled: false, installedAt: entry!.installedAt, source: { kind: 'bundled', folder: 'a' } })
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
      const other = defaultProfile(join(root, 'other'))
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

describe('restoreBundledExtension', () => {
  /** A default profile folder shipping one unpacked extension, and the context a profile of its own installs with. */
  function shipped (root: string): { dir: string, install: Parameters<typeof addDefaultExtensions>[0] } {
    return { dir: defaultProfile(root), install: { userDataPath: join(root, 'userData'), session: fakeSession().session, prompt: async () => { throw new Error('asked') } } }
  }

  it('installs the extension the person removed from the folder a new profile gets, and asks nothing', async () => {
    await withTempDir(async (root) => {
      const { dir, install } = shipped(root)
      await addDefaultExtensions(install, dir)
      const [first] = readRegistry(install.userDataPath)
      expect(first?.enabled).toBe(true)
      await uninstall(install, first?.id ?? '')
      expect(readRegistry(install.userDataPath)).toEqual([])
      // Removing it only forgets it: the folder is the application's.
      expect(existsSync(join(dir, 'extensions', 'a', 'manifest.json'))).toBe(true)

      const outcome = await restoreBundledExtension(install, dir, first?.id ?? '')
      expect(outcome).toMatchObject({ installed: true, entry: { id: first?.id, enabled: true, path: join(dir, 'extensions', 'a'), source: { kind: 'bundled', folder: 'a' } } })
      expect(readRegistry(install.userDataPath).map((entry) => entry.id)).toEqual([first?.id])
    })
  })

  it('installs nothing for an extension the build does not ship', async () => {
    await withTempDir(async (root) => {
      const { dir, install } = shipped(root)
      const outcome = await restoreBundledExtension(install, dir, 'a'.repeat(32))
      expect(outcome).toEqual({ installed: false, reason: 'the build does not ship that extension' })
      expect(readRegistry(install.userDataPath)).toEqual([])
    })
  })

  it('says why when the build\'s folder is not the one its record gives, or its record is gone, and never throws', async () => {
    await withTempDir(async (root) => {
      const { dir, install } = shipped(root)
      await addDefaultExtensions(install, dir)
      const id = readRegistry(install.userDataPath)[0]?.id ?? ''
      await uninstall(install, id)
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      writeFileSync(join(dir, 'extensions', 'a', 'manifest.json'), '{"name":"changed"}')
      expect(await restoreBundledExtension(install, dir, id)).toMatchObject({ installed: false, reason: expect.stringContaining('is not the one its record gives') })
      rmSync(join(dir, 'extensions', 'a.bundled.json'))
      expect(await restoreBundledExtension(install, dir, id)).toEqual({ installed: false, reason: 'the build does not ship that extension' })
      writeFileSync(join(dir, 'bundled-extensions.json'), '[]')
      expect(await restoreBundledExtension(install, dir, id)).toMatchObject({ installed: false })
      expect(readRegistry(install.userDataPath)).toEqual([])
      log.mockRestore()
    })
  })
})

describe('turnOnBundledExtension', () => {
  const control = (installed: string[], restored: boolean) => {
    const calls: string[] = []
    return {
      calls,
      control: {
        list: () => installed.map((id) => ({ id })),
        setEnabled: async (id: string, enabled: boolean) => { calls.push(`${enabled ? 'on' : 'off'} ${id}`) },
        restoreBundled: async (id: string) => { calls.push(`restore ${id}`); return restored ? { installed: true as const, entry: {} as never } : { installed: false as const, reason: 'no' } }
      }
    }
  }

  it('loads an extension that is installed and off, and installs one the person removed', async () => {
    const present = control(['x'], true)
    expect(await turnOnBundledExtension(present.control, 'x')).toBe(true)
    expect(present.calls).toEqual(['on x'])
    const gone = control([], true)
    expect(await turnOnBundledExtension(gone.control, 'x')).toBe(true)
    expect(gone.calls).toEqual(['restore x'])
  })

  it('lets a second press join the first, so one install runs at a time', async () => {
    const gone = control([], true)
    const [first, second] = await Promise.all([turnOnBundledExtension(gone.control, 'x'), turnOnBundledExtension(gone.control, 'x')])
    expect([first, second]).toEqual([true, true])
    expect(gone.calls).toEqual(['restore x'])
  })

  it('answers false when the extension could not be installed again', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await turnOnBundledExtension(control([], false).control, 'x')).toBe(false)
    expect(error).toHaveBeenCalledWith('[extensions] bundled: x was not installed again: no')
    error.mockRestore()
  })
})
