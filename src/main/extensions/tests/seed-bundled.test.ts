import { describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { restoreBundledExtension, seedBundledExtensions, turnOnBundledExtension } from '../seed-bundled.js'
import { uninstall } from '../install-lifecycle.js'
import { readRegistry } from '../registry-runner.js'
import { FIXTURE_MANIFEST, buildCrx, fakeSession, withTempDir } from './install-runner-fixtures.js'

describe('seedBundledExtensions', () => {
  it('installs each listed extension, and leaves the registry file in place so no later start seeds again', async () => {
    await withTempDir(async (root) => {
      const dir = join(root, 'default-profile')
      mkdirSync(join(dir, 'extensions'), { recursive: true })
      writeFileSync(join(dir, 'extensions', 'a.crx'), buildCrx(FIXTURE_MANIFEST))
      writeFileSync(join(dir, 'bundled-extensions.json'), JSON.stringify([{ file: 'a.crx', name: 'A', pinned: true }]))
      const userDataPath = join(root, 'userData')
      expect(existsSync(join(userDataPath, 'extensions', 'registry.json'))).toBe(false)

      await seedBundledExtensions({ userDataPath, session: fakeSession().session, prompt: async () => { throw new Error('asked') } }, dir)

      expect(readRegistry(userDataPath)).toHaveLength(1)
      expect(existsSync(join(userDataPath, 'extensions', 'registry.json'))).toBe(true)
    })
  })

  it('logs a file that is not an extension and carries on', async () => {
    await withTempDir(async (root) => {
      const dir = join(root, 'default-profile')
      mkdirSync(join(dir, 'extensions'), { recursive: true })
      writeFileSync(join(dir, 'extensions', 'bad.crx'), 'not a crx')
      writeFileSync(join(dir, 'bundled-extensions.json'), JSON.stringify([{ file: 'bad.crx', name: 'Bad', pinned: false }]))
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      await seedBundledExtensions({ userDataPath: join(root, 'userData'), session: fakeSession().session, prompt: async () => true }, dir)
      expect(log).toHaveBeenCalledWith(expect.stringContaining('Bad was not installed'))
      log.mockRestore()
    })
  })
})

describe('restoreBundledExtension', () => {
  /** A default-profile folder shipping one packed extension, and the context a profile of its own installs with. */
  function shipped (root: string, name = 'A'): { dir: string, install: Parameters<typeof seedBundledExtensions>[0] } {
    const dir = join(root, 'default-profile')
    mkdirSync(join(dir, 'extensions'), { recursive: true })
    writeFileSync(join(dir, 'extensions', 'a.crx'), buildCrx(FIXTURE_MANIFEST))
    writeFileSync(join(dir, 'bundled-extensions.json'), JSON.stringify([{ file: 'a.crx', name, pinned: true }]))
    return { dir, install: { userDataPath: join(root, 'userData'), session: fakeSession().session, prompt: async () => { throw new Error('asked') } } }
  }

  it('installs the extension the person removed from the copy a new profile gets, and asks nothing', async () => {
    await withTempDir(async (root) => {
      const { dir, install } = shipped(root)
      await seedBundledExtensions(install, dir)
      const [first] = readRegistry(install.userDataPath)
      expect(first?.enabled).toBe(true)
      await uninstall(install, first?.id ?? '')
      expect(readRegistry(install.userDataPath)).toEqual([])

      const outcome = await restoreBundledExtension(install, dir, first?.id ?? '')
      expect(outcome).toMatchObject({ installed: true, entry: { id: first?.id, enabled: true } })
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

  it('says why when the build\'s copy is missing or not an extension, and never throws', async () => {
    await withTempDir(async (root) => {
      const { dir, install } = shipped(root)
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      writeFileSync(join(dir, 'extensions', 'a.crx'), 'not a crx')
      expect(await restoreBundledExtension(install, dir, 'a'.repeat(32))).toMatchObject({ installed: false })
      writeFileSync(join(dir, 'bundled-extensions.json'), '[]')
      expect(await restoreBundledExtension(install, dir, 'a'.repeat(32))).toMatchObject({ installed: false })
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
