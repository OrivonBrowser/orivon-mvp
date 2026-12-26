import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import { deleteExtensionData } from '../extension-data.js'
import type { InstallContext } from '../install-runner.js'

const ID = 'a'.repeat(32)
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function session (name: string, holds: boolean, root: string | null = null): Session & { cleared: string[] } {
  const cleared: string[] = []
  return {
    cleared,
    extensions: { getExtension: () => holds ? { id: ID } : null },
    clearStorageData: async (options: { origin: string }) => { cleared.push(`${name} ${options.origin}`) },
    getStoragePath: () => root
  } as unknown as Session & { cleared: string[] }
}

describe('what an uninstall empties', () => {
  it('empties the extension in the default session and each profile that holds it, and its settings folders in one that does not', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orivon-extension-data-'))
    dirs.push(root)
    for (const folder of ['Local Extension Settings', 'Sync Extension Settings']) {
      mkdirSync(join(root, folder, ID), { recursive: true })
      writeFileSync(join(root, folder, ID, 'CURRENT'), 'x')
      mkdirSync(join(root, folder, 'b'.repeat(32)), { recursive: true })
    }
    const normal = session('default', true)
    const loaded = session('loaded', true)
    const idle = session('idle', false, root)
    const cleared = vi.fn(async () => {})
    const ctx = { session: normal, clearExtensionStorage: cleared, profileSessions: () => [loaded, idle] } as unknown as InstallContext

    await deleteExtensionData(ctx, ID)

    expect(cleared.mock.calls.map((call) => (call as unknown[])[1])).toEqual([normal, loaded])
    expect(normal.cleared.concat(loaded.cleared, idle.cleared)).toEqual([`default chrome-extension://${ID}`, `loaded chrome-extension://${ID}`, `idle chrome-extension://${ID}`])
    expect(existsSync(join(root, 'Local Extension Settings', ID))).toBe(false)
    expect(existsSync(join(root, 'Sync Extension Settings', ID))).toBe(false)
    expect(existsSync(join(root, 'Local Extension Settings', 'b'.repeat(32))), 'another extension\'s settings stay').toBe(true)
  })

  it('empties a switched-off extension through a stand-in that holds none of its code', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orivon-extension-data-'))
    dirs.push(root)
    const installed = join(root, 'installed')
    mkdirSync(installed)
    writeFileSync(join(installed, 'manifest.json'), JSON.stringify({ key: 'the-key', background: { service_worker: 'own.js' } }))
    mkdirSync(join(root, 'Local Extension Settings', ID), { recursive: true })
    let held = false
    const manifests: unknown[] = []
    const emptied: string[] = []
    const off = {
      extensions: {
        getExtension: () => held ? { id: ID } : null,
        loadExtension: async (dir: string) => { held = true; manifests.push(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))); return { id: ID } },
        removeExtension: () => { held = false }
      },
      clearStorageData: async () => {},
      getStoragePath: () => root
    } as unknown as Session
    const ctx = { session: off, clearExtensionStorage: async () => { emptied.push(held ? 'loaded' : 'not loaded') } } as unknown as InstallContext

    await deleteExtensionData(ctx, ID, installed)

    expect(manifests).toEqual([expect.objectContaining({ key: 'the-key', permissions: ['storage'] })])
    expect(manifests[0]).not.toHaveProperty('background')
    expect(emptied).toEqual(['loaded'])
    expect(held).toBe(false)
  })

  it('removes the settings folders of a switched-off extension when no stand-in can be loaded', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orivon-extension-data-'))
    dirs.push(root)
    mkdirSync(join(root, 'Local Extension Settings', ID), { recursive: true })
    const off = session('default', false, root)
    const cleared = vi.fn(async () => {})

    await deleteExtensionData({ session: off, clearExtensionStorage: cleared } as unknown as InstallContext, ID)

    expect(cleared).not.toHaveBeenCalled()
    expect(existsSync(join(root, 'Local Extension Settings', ID))).toBe(false)
  })

  it('refuses an id that is not an extension id, so no path is built from it', async () => {
    const normal = session('default', true)
    await deleteExtensionData({ session: normal, profileSessions: () => [] } as unknown as InstallContext, '../x')
    expect(normal.cleared).toEqual([])
  })
})
