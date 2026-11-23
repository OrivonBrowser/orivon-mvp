import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// afterReady and afterWindow in a private runtime: the extensions of its own registry (the copy it was given) load, the
// Web Store page's APIs are still served (so a store tab never reaches the native ones) with installs
// refused, every install route refuses, and removing or turning off an extension is refused. The ordinary
// runtime is the control.
const loadExtension = vi.fn(async () => ({}))
const removeExtension = vi.fn()
const startWebStore = vi.fn(async () => ({
  installFromStore: vi.fn(), checkForUpdates: vi.fn(), updateFromStore: vi.fn()
}))
const installApis = vi.fn()
let published: any
let startsNew = false
const seedBundledExtensions = vi.fn(async () => {})
const refreshBundledExtensions = vi.fn()

let registryNow: any[] = []
let listNow: { issued: number, entries: { kind: string, value: string, reason: string }[] } = { issued: 0, entries: [] }
vi.mock('electron', () => ({ session: { defaultSession: { extensions: { loadExtension, removeExtension } } } }))
vi.mock('../extension-host.js', () => ({ createExtensionHost: () => ({ getRouter: () => ({}) }), extensionPagesAroundReload: {} }))
vi.mock('../extensions-dnr.js', () => ({ attachExtensionsDnr: vi.fn(), getDnrEngine: vi.fn() }))
vi.mock('../dnr-api.js', () => ({ registerDnrApiHandlers: () => ({ onRuleMatched: vi.fn(), onTabNavigated: vi.fn() }) }))
vi.mock('../dnr-webrequest.js', () => ({ installDnrWebRequestHandlers: vi.fn() }))
vi.mock('../extension-known-permissions.js', () => ({ installExtensionPermissionWarningFilter: vi.fn() }))
vi.mock('../extension-install-prompt.js', () => ({ createExtensionInstallPrompt: () => vi.fn(async () => true) }))
vi.mock('../store-runner.js', () => ({ startWebStore }))
vi.mock('../store-test-hook.js', () => ({ installStoreTestHook: vi.fn() }))
vi.mock('../extensions-install-test-hook.js', () => ({ installExtensionsInstallTestHook: vi.fn() }))
vi.mock('../api/install-apis.js', () => ({ installApis }))
vi.mock('../side-panel-runner.js', () => ({ closeSidePanels: vi.fn(async () => {}) }))
vi.mock('../install-extension-commands.js', () => ({ installExtensionCommands: () => ({ whenReady: async () => {}, getAll: () => [] }) }))
vi.mock('../registry-runner.js', () => ({
  readRegistry: () => registryNow,
  withRegistryLock: async (_path: string, work: (registry: any[]) => Promise<void>) => { await work(registryNow) },
  writeRegistry: (_path: string, next: any[]) => { registryNow = next }
}))
vi.mock('../../integrations/revocation-store.js', () => ({ revocationsInForce: () => listNow }))
vi.mock('../../default-profile/profile-start.js', () => ({ startsFromDefaultProfile: () => startsNew }))
vi.mock('../seed-bundled.js', () => ({ seedBundledExtensions, refreshBundledExtensions }))
vi.mock('../../default-profile/default-profile-dir.js', () => ({ currentDefaultProfileDir: () => '/default-profile' }))
vi.mock('../../registry.js', () => ({ publishExtensions: (_ctx: unknown, api: unknown) => { published = api } }))

const { extensionsSubsystem } = await import('../extensions-subsystem.js')

let profile = '/profile'

const PLAIN = { id: 'a'.repeat(32), name: 'x', enabled: true, path: '/slot/1', source: { kind: 'file', fileName: 'x.crx' } }
const FILE_HASH = 'ab'.repeat(32)
const CARRIED = { id: 'b'.repeat(32), name: 'Carried', enabled: true, path: '/slot/2', source: { kind: 'site', origin: 'https://site.example', declarationId: 'blocker', crxPath: 'blocker.crx', hash: FILE_HASH } }
const NAMES_THE_FILE = { issued: 1, entries: [{ kind: 'hash', value: FILE_HASH, reason: 'It reads every page.' }] }

function ctx (privateSession: boolean): any {
  return { privateSession, app: { getPath: () => profile } }
}

/** The two hooks in the order a start runs them: the registrations, then the tail that loads the extensions and starts the store. */
async function start (privateSession: boolean): Promise<void> {
  const runtime = ctx(privateSession)
  await extensionsSubsystem.afterReady!(runtime)
  await extensionsSubsystem.afterWindow!(runtime)
}

const REFUSED = { installed: false, reason: 'Extensions cannot be added in a private window. Add them in a normal window.' }

beforeEach(() => {
  registryNow = [{ ...PLAIN }]
  listNow = { issued: 0, entries: [] }
  removeExtension.mockClear()
  loadExtension.mockClear()
  startWebStore.mockClear()
  installApis.mockClear()
  seedBundledExtensions.mockClear()
  refreshBundledExtensions.mockClear()
  startsNew = false
  published = undefined
  profile = '/profile'
})

afterEach(() => { if (profile !== '/profile') rmSync(profile, { recursive: true, force: true }) })

describe('extensionsSubsystem', () => {
  it('in a private runtime loads its own registry, starts the store with installs refused and refuses every install route', async () => {
    await start(true)
    expect(loadExtension).toHaveBeenCalledTimes(1)
    expect(startWebStore).toHaveBeenCalledTimes(1)
    expect((startWebStore.mock.calls[0] as any[])[0].privateSession).toBe(true)
    await expect(published.installFromFolder('/x')).resolves.toEqual(REFUSED)
    await expect(published.installFromFile('/x.crx')).resolves.toEqual(REFUSED)
    await expect(published.installFromStore('a'.repeat(32))).resolves.toEqual(REFUSED)
    await expect(published.updateFromStore('a'.repeat(32))).resolves.toEqual(REFUSED)
  })

  it('refuses to remove or turn off an extension in a private runtime', async () => {
    await start(true)
    await expect(published.uninstall('a'.repeat(32))).rejects.toThrow('changed in a normal window')
    await expect(published.setEnabled('a'.repeat(32), false)).rejects.toThrow('changed in a normal window')
  })

  it('starts the preferences of a private runtime from the copy it was given, and keeps later changes in memory', async () => {
    profile = mkdtempSync(join(tmpdir(), 'orivon-subsystem-private-'))
    mkdirSync(join(profile, 'extensions'), { recursive: true })
    const file = join(profile, 'extensions', 'prefs.json')
    const before = JSON.stringify({ version: 1, extensions: { x: { pinned: true, privateWindows: true } } })
    writeFileSync(file, before)
    await start(true)
    expect(installApis).toHaveBeenCalledTimes(1)
    const prefs = installApis.mock.calls[0]![0].prefs
    expect(prefs.get('x').pinned).toBe(true)
    prefs.update('x', { pinned: false })
    await prefs.flush()
    expect(prefs.get('x').pinned).toBe(false)
    expect(readFileSync(file, 'utf8')).toBe(before)
  })

  it('in an ordinary runtime loads the enabled extensions and starts the Web Store', async () => {
    await start(false)
    expect(loadExtension).toHaveBeenCalledTimes(1)
    expect(startWebStore).toHaveBeenCalledTimes(1)
    expect(installApis).toHaveBeenCalledTimes(1)
  })

  it('seeds the bundled extensions into an ordinary profile that starts from the default profile, and into no other', async () => {
    startsNew = true
    await start(false)
    expect(seedBundledExtensions).toHaveBeenCalledTimes(1)
    expect(seedBundledExtensions.mock.calls[0]).toEqual([expect.objectContaining({ userDataPath: '/profile' }), '/default-profile'])

    seedBundledExtensions.mockClear()
    startsNew = false
    await start(false)
    expect(seedBundledExtensions).not.toHaveBeenCalled()
  })

  it('seeds nothing in a private runtime', async () => {
    startsNew = true
    await start(true)
    expect(seedBundledExtensions).not.toHaveBeenCalled()
  })

  describe('an extension a Web3site carries that the revocation list names', () => {
    beforeEach(() => {
      registryNow = [{ ...PLAIN }, { ...CARRIED }]
      listNow = NAMES_THE_FILE
    })

    it('is never loaded, and is switched off in the registry so it stays off at the next start', async () => {
      await start(false)
      expect(loadExtension).toHaveBeenCalledTimes(1)
      expect(loadExtension).toHaveBeenCalledWith('/slot/1', { allowFileAccess: false })
      expect(registryNow.map((entry) => [entry.id, entry.enabled])).toEqual([[PLAIN.id, true], [CARRIED.id, false]])
      expect(removeExtension).toHaveBeenCalledWith(CARRIED.id)
    })

    it('is left out in a private runtime as well, from the copy of the list the profile kept', async () => {
      await start(true)
      expect(loadExtension).toHaveBeenCalledTimes(1)
      expect(registryNow.find((entry) => entry.id === CARRIED.id)?.enabled).toBe(false)
    })

    it('cannot be switched on while the list names it, and the page is told why', async () => {
      await start(false)
      await expect(published.setEnabled(CARRIED.id, true)).rejects.toThrow('It reads every page.')
      expect(registryNow.find((entry) => entry.id === CARRIED.id)?.enabled).toBe(false)
      expect(published.revocationOf(CARRIED)).toBe('It reads every page.')
      expect(published.revocationOf(PLAIN)).toBeUndefined()
      await expect(published.setEnabled(PLAIN.id, true)).resolves.toBeUndefined()
    })

    it('is switched off by a list that arrives while the browser runs, as the registry of integrations now answers', async () => {
      listNow = { issued: 0, entries: [] }
      const running = ctx(false)
      await extensionsSubsystem.afterReady!(running)
      await extensionsSubsystem.afterWindow!(running)
      expect(registryNow.map((entry) => entry.enabled)).toEqual([true, true])
      running.integrations = { revocationFor: (subject: { hashes: string[] }) => subject.hashes.includes(FILE_HASH) ? 'It reads every page.' : undefined }
      expect(await published.turnOffRevoked()).toEqual([CARRIED.id])
      expect(registryNow.map((entry) => entry.enabled)).toEqual([true, false])
      await expect(published.setEnabled(CARRIED.id, true)).rejects.toThrow('It reads every page.')
    })
  })

  it('brings the bundled extensions up to date before anything loads, in a private runtime too: a peer of a package that mounts itself anew runs from another folder than the window that copied its registry', async () => {
    await start(false)
    expect(refreshBundledExtensions).toHaveBeenCalledWith('/profile', '/default-profile')

    refreshBundledExtensions.mockClear()
    await start(true)
    expect(refreshBundledExtensions).toHaveBeenCalledWith('/profile', '/default-profile')
  })
})
