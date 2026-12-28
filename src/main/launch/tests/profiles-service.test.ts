import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProfilesService } from '../profiles-service.js'
import { ProfileStore } from '../profile-store.js'
import { isPrivateDirName, takeAddresses } from '../private-session.js'
import type { Runtime } from '../start-launch.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { ORIGIN, OTHER_ORIGIN, cryptoDeclaration, installed } from '../../integrations/tests/support.js'
import { serializeInstalled } from '../../integrations/entry-codec.js'
import { INSTALLED_FILE, INTEGRATIONS_DIR } from '../../integrations/stored-file.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { NYM_ENTRY } from '../../permissions/tests/tunnel-fixtures.test-helpers.js'

let root: string
let home: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'orivon-profiles-service-'))
  home = join(root, 'home')
  await mkdir(home, { recursive: true })
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

/** Puts in `home` the installed row of the tunnel kept under the key `nym`, which a private session is held to by. */
async function holdNym (): Promise<void> {
  const declaration = { id: 'nym', name: 'Nym mixnet', type: 'tunnel' as const, hosting: 'page' as const, kinds: ['tcp' as const] }
  const row = { ...NYM_ENTRY, name: declaration.name, installedAt: 0, origin: NYM_ENTRY.id.split('#')[0], declaration, declarationHash: declarationHashOf(declaration) }
  await mkdir(join(home, INTEGRATIONS_DIR), { recursive: true })
  await writeFile(join(home, INTEGRATIONS_DIR, INSTALLED_FILE), serializeInstalled([row as never], []))
}

function service (options: { isPrivate?: boolean, tunnel?: 'nym', lentIdentity?: string, profileId?: string, inherit?: string[], alive?: boolean, preferenceFiles?: string[] } = {}): { service: ProfilesService, spawn: ReturnType<typeof vi.fn>, store: ProfileStore, children: EventEmitter[] } {
  const store = new ProfileStore(home, () => 5, () => options.alive === true)
  const runtime: Runtime = {
    launch: options.isPrivate === true ? { kind: 'private', home, dir: null, ...(options.tunnel === undefined ? {} : { tunnel: options.tunnel }), ...(options.lentIdentity === undefined ? {} : { identity: options.lentIdentity }) } : { kind: 'default', home, dir: home },
    dir: home,
    profiles: store,
    source: { execPath: '/x/orivon', appPath: '/x', packaged: true, appImage: undefined, env: {} },
    isPrivate: options.isPrivate ?? false,
    profileId: options.profileId ?? 'default',
    inherit: options.inherit ?? []
  }
  const children: EventEmitter[] = []
  const spawn = vi.fn(() => { const child = new EventEmitter(); children.push(child); return child })
  return { service: new ProfilesService(runtime, spawn as never, false, () => options.preferenceFiles ?? []), spawn, store, children }
}

describe('the profiles service', () => {
  it('lists the profiles, marks this one and the ones that are running', () => {
    const { service: s, store } = service({ alive: true })
    const made = s.create('Work', 'green')
    if (!made.ok) throw new Error('not created')
    store.markRunning(made.profile.id, process.pid)
    const rows = s.list()
    expect(rows.map((row) => [row.name, row.current, row.running])).toEqual([['Default', true, false], ['Work', false, true]])
  })

  it('shows the profile in the chrome only when there is more than one, and always in a private session', () => {
    const one = service()
    expect(one.service.look()).toEqual({ name: 'Default', color: 'blue', isPrivate: false, shown: false })
    one.service.create('Work', 'green')
    expect(one.service.look().shown).toBe(true)
    expect(service({ isPrivate: true }).service.look()).toEqual({ name: 'Private', color: 'purple', isPrivate: true, shown: true })
  })

  it('says in the chrome which tunnel a private session is held to', async () => {
    await holdNym()
    const held = service({ isPrivate: true, tunnel: 'nym' })
    expect(held.service.look()).toEqual({ name: 'Private with Nym mixnet', color: 'purple', isPrivate: true, tunnel: 'nym', shown: true })
    expect(held.service.tunnel).toBe('nym')
    expect(service({ isPrivate: true }).service.tunnel).toBeNull()
    expect(service().service.tunnel).toBeNull()
  })

  it('tells the shell when the profiles change, and not when a change was refused', () => {
    const { service: s } = service()
    const heard = vi.fn()
    s.onChange(heard)
    s.create('Work', 'green')
    s.create('', 'green')
    expect(heard).toHaveBeenCalledTimes(1)
    const [, work] = s.list()
    s.rename(work?.id ?? '', 'Office')
    s.setColor(work?.id ?? '', 'red')
    s.rename('default', '')
    expect(heard).toHaveBeenCalledTimes(3)
    s.remove(work?.id ?? '')
    expect(heard).toHaveBeenCalledTimes(4)
  })

  it('gives a new profile the light client\'s checkpoint and nothing else of the default\'s', async () => {
    await mkdir(join(home, 'verifier'), { recursive: true })
    await writeFile(join(home, 'verifier', 'checkpoint.json'), '1')
    await writeFile(join(home, 'bookmarks.json'), '[]')
    const { service: s } = service()
    const made = s.create('Work', 'green')
    if (!made.ok) throw new Error('not created')
    expect(existsSync(join(home, 'profiles', made.profile.id, 'verifier', 'checkpoint.json'))).toBe(true)
    expect(existsSync(join(home, 'profiles', made.profile.id, 'bookmarks.json'))).toBe(false)
  })

  it('never deletes the profile it is', () => {
    const made = service()
    const created = made.service.create('Work', 'green')
    if (!created.ok) throw new Error('not created')
    const working = service({ profileId: created.profile.id })
    expect(working.service.remove(created.profile.id)).toEqual({ ok: false, reason: 'running' })
    expect(working.store.read(created.profile.id)).not.toBeNull()
  })

  it('starts another profile with its flag and the launch\'s data directory, and not the one it is', () => {
    const { service: s, spawn } = service({ inherit: ['--user-data-dir=/somewhere'] })
    const made = s.create('Work', 'green')
    if (!made.ok) throw new Error('not created')

    expect(s.open(made.profile.id)).toBe(true)
    expect(spawn).toHaveBeenLastCalledWith(expect.anything(), ['--user-data-dir=/somewhere', `--orivon-profile=${made.profile.id}`])
    expect(s.open('default')).toBe(false)
    expect(s.open('0123456789ab')).toBe(false)
    expect(s.open('../..')).toBe(false)
    expect(spawn).toHaveBeenCalledTimes(1)
  })

  it('can start the default profile from another one', () => {
    const made = service()
    const created = made.service.create('Work', 'green')
    if (!created.ok) throw new Error('not created')
    const { service: inWork, spawn } = service({ profileId: created.profile.id })
    expect(inWork.open('default')).toBe(true)
    expect(spawn).toHaveBeenCalledWith(expect.anything(), [])
  })

  it('starts a private session on a directory made for it, and removes it when the process is over', () => {
    const { service: s, spawn, children } = service()
    s.openPrivate()
    const args = (spawn.mock.calls[0] as [unknown, string[]])[1]
    expect(args[0]).toBe('--orivon-private')
    const dir = String(args[1]).replace('--orivon-private-dir=', '')
    expect(existsSync(dir)).toBe(true)
    children[0]?.emit('exit')
    expect(existsSync(dir)).toBe(false)
  })

  describe('a private session that carries the packages\' preference files', () => {
    const privateDirsLeft = (): number => readdirSync(tmpdir()).filter(isPrivateDirName).length
    const dirOf = (args: string[]): string => String(args[1]).replace('--orivon-private-dir=', '')

    it('starts with the files the listings name, from the opening profile\'s folder, and none that no listing names', async () => {
      await mkdir(join(home, 'package-preferences'), { recursive: true })
      await writeFile(join(home, 'package-preferences', 'listed.json'), '{"values":{"x":false}}')
      await writeFile(join(home, 'package-preferences', 'unlisted.json'), 'not a preference')
      const { service: s, spawn, children } = service({ preferenceFiles: ['listed.json'] })
      expect(s.openPrivate()).toBe(true)
      const dir = dirOf((spawn.mock.calls[0] as [unknown, string[]])[1])
      expect(readFileSync(join(dir, 'package-preferences', 'listed.json'), 'utf8')).toBe('{"values":{"x":false}}')
      expect(existsSync(join(dir, 'package-preferences', 'unlisted.json'))).toBe(false)
      children[0]?.emit('exit')
    })

    it('is not started, and leaves no directory, when a listed file cannot be carried', async () => {
      const complaint = vi.spyOn(console, 'error').mockImplementation(() => {})
      await mkdir(join(home, 'package-preferences'), { recursive: true })
      await writeFile(join(home, 'package-preferences', 'listed.json'), `SECRET-TEXT${'x'.repeat(70 * 1024)}`)
      const before = privateDirsLeft()
      const { service: s, spawn } = service({ preferenceFiles: ['listed.json'] })
      expect(s.openPrivate()).toBe(false)
      expect(spawn).not.toHaveBeenCalled()
      expect(privateDirsLeft()).toBe(before)
      expect(String(complaint.mock.calls[0]?.[0])).toMatch(/listed\.json is over 65536 bytes/)
      expect(String(complaint.mock.calls[0]?.[0])).not.toContain('SECRET-TEXT')
      complaint.mockRestore()
    })
  })

  describe('a private session that carries an extension', () => {
    const ID = 'a'.repeat(32)
    async function allow (): Promise<void> {
      await mkdir(join(home, 'extensions', 'slot', '1.0.0'), { recursive: true })
      await writeFile(join(home, 'extensions', 'slot', '1.0.0', 'manifest.json'), '{}')
      await writeFile(join(home, 'extensions', 'registry.json'), JSON.stringify({ extensions: [{
        id: ID, name: 'X', version: '1.0.0', enabled: true, installedAt: 1, updatedAt: 1, source: { kind: 'unpacked', from: '/x' },
        updater: { kind: 'none', reason: 'x' }, path: join(home, 'extensions', 'slot', '1.0.0'), stripped: { permissions: [], optionalPermissions: [] }
      }] }))
      await writeFile(join(home, 'extensions', 'prefs.json'), JSON.stringify({ version: 1, extensions: { [ID]: { privateWindows: true } } }))
    }
    const settled = async (condition: () => boolean): Promise<void> => {
      for (let n = 0; n < 200 && !condition(); n += 1) await new Promise((resolve) => setTimeout(resolve, 10))
    }

    it('starts once the copy is done, without holding the window that asked, and the copy is there', async () => {
      await allow()
      const { service: s, spawn, children } = service()
      expect(s.openPrivate()).toBe(true)
      expect(spawn).not.toHaveBeenCalled()
      await settled(() => spawn.mock.calls.length > 0)
      expect(spawn).toHaveBeenCalledTimes(1)
      const args = (spawn.mock.calls[0] as [unknown, string[]])[1]
      const dir = String(args[1]).replace('--orivon-private-dir=', '')
      expect(existsSync(join(dir, 'extensions', 'slot', '1.0.0', 'manifest.json'))).toBe(true)
      expect(readFileSync(join(dir, 'extensions', 'registry.json'), 'utf8')).toContain(ID)
      children[0]?.emit('exit')
      expect(existsSync(dir)).toBe(false)
    })

    it('carries the integrations the person allowed, and leaves the profile alone', async () => {
      const declaration = { type: 'crypto' as const, id: 'wallet', name: 'Wallet', codes: ['XMR_0_1'] }
      const profile = createIntegrationsService({ userData: home, privateSession: false, log: () => {} })
      expect(profile.install(installed(declaration, 'XMR_0_1')).ok).toBe(true)
      expect(profile.setPrivateWindows(`${ORIGIN}#wallet`, true).ok).toBe(true)
      expect(profile.install(installed(cryptoDeclaration('other'), 'XMR_0_1', OTHER_ORIGIN)).ok).toBe(true)
      const before = readFileSync(join(home, 'integrations', 'installed.json'), 'utf8')
      const { service: s, spawn, children } = service()
      expect(s.openPrivate()).toBe(true)
      const args = (spawn.mock.calls[0] as [unknown, string[]])[1]
      const dir = String(args[1]).replace('--orivon-private-dir=', '')
      const carried = JSON.parse(readFileSync(join(dir, 'integrations', 'installed.json'), 'utf8')) as { entries: Array<{ id: string }> }
      expect(carried.entries.map((entry) => entry.id)).toEqual([`${ORIGIN}#wallet`])
      expect(readFileSync(join(home, 'integrations', 'installed.json'), 'utf8')).toBe(before)
      children[0]?.emit('exit')
      expect(existsSync(dir)).toBe(false)
    })

    it('removes the directory when the session cannot be started after the copy', async () => {
      await allow()
      const made = service()
      const failing = vi.fn(() => { throw new Error('no such program') })
      const s = new ProfilesService({ launch: { kind: 'default', home, dir: home }, dir: home, profiles: made.store, source: { execPath: '/x', appPath: '/x', packaged: true, appImage: undefined, env: {} }, isPrivate: false, profileId: 'default', inherit: [] }, failing as never, false, () => [])
      const count = (): number => readdirSync(tmpdir()).filter(isPrivateDirName).length
      const before = count()
      const complaint = vi.spyOn(console, 'error').mockImplementation(() => {})
      expect(s.openPrivate()).toBe(true)
      await settled(() => failing.mock.calls.length > 0)
      await settled(() => count() === before)
      complaint.mockRestore()
      expect(failing).toHaveBeenCalledTimes(1)
      expect(count()).toBe(before)
    })
  })

  describe('a private session held to a tunnel', () => {
    beforeEach(holdNym)

    const argsOf = (spawn: ReturnType<typeof vi.fn>, call = 0): string[] => (spawn.mock.calls[call] as [unknown, string[]])[1]
    const dirOf = (args: string[]): string => String(args.find((argument) => argument.startsWith('--orivon-private-dir='))).replace('--orivon-private-dir=', '')

    it('is started with the flag, and a settings copy that holds the tunnel whatever the opening profile has chosen', async () => {
      await writeFile(join(home, 'settings.json'), JSON.stringify({ version: 2, values: { 'network.tunnel.everywhere': false, 'network.route.kind': 'socks5', 'network.route.proxy': '127.0.0.1:9050', 'network.nym.enabled': false, 'appearance.theme': 'dark' } }))
      const { service: s, spawn, children } = service()
      expect(s.openPrivateTunnel('https://a.example/')).toBe(true)
      const args = argsOf(spawn)
      expect(args).toContain('--orivon-private')
      expect(args).toContain('--orivon-private-tunnel=nym')
      expect(takeAddresses(dirOf(args))).toEqual(['https://a.example/'])
      const written = JSON.parse(readFileSync(join(dirOf(args), 'settings.json'), 'utf8')) as { version: number, values: Record<string, unknown> }
      expect(written.version).toBe(2)
      expect(written.values).toMatchObject({ 'network.tunnel.everywhere': true, 'network.route.kind': 'nym', 'appearance.theme': 'dark' })
      expect(JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8')).values['network.tunnel.everywhere'], 'the opening profile\'s own file is untouched').toBe(false)
      for (const child of children) child.emit('exit')
    })

    it('writes the settings even when the opening profile has none, or one that cannot be read', async () => {
      const none = service()
      none.service.openPrivateTunnel()
      expect(JSON.parse(readFileSync(join(dirOf(argsOf(none.spawn)), 'settings.json'), 'utf8')).values).toMatchObject({ 'network.tunnel.everywhere': true })
      await writeFile(join(home, 'settings.json'), '{ not json')
      const broken = service()
      broken.service.openPrivateTunnel()
      expect(JSON.parse(readFileSync(join(dirOf(argsOf(broken.spawn)), 'settings.json'), 'utf8')).values).toMatchObject({ 'network.tunnel.everywhere': true, 'network.route.kind': 'nym' })
      for (const child of [...none.children, ...broken.children]) child.emit('exit')
    })

    it('starts nothing, and leaves no directory, when the settings cannot be set up', async () => {
      await mkdir(join(home, 'settings.json'))
      const { service: s, spawn } = service()
      const before = readdirSync(tmpdir()).filter(isPrivateDirName)
      expect(s.openPrivateTunnel()).toBe(false)
      expect(spawn).not.toHaveBeenCalled()
      expect(readdirSync(tmpdir()).filter(isPrivateDirName)).toEqual(before)
    })

    it('opens nothing, and says which, when the tunnel asked for is not held', () => {
      const said: string[] = []
      const made = new ProfileStore(home, () => 5, () => false)
      const spawn = vi.fn()
      const before = readdirSync(tmpdir()).filter(isPrivateDirName)
      const s = new ProfilesService({ launch: { kind: 'default', home, dir: home }, dir: home, profiles: made, source: { execPath: '/x', appPath: '/x', packaged: true, appImage: undefined, env: {} }, isPrivate: false, profileId: 'default', inherit: [] }, spawn as never, false, () => [], { defaultKind: () => 't-0123456789abcdef', say: (message) => { said.push(message) } })
      expect(s.openPrivateTunnel()).toBe(false)
      expect(said).toEqual([expect.stringContaining('t-0123456789abcdef')])
      expect(spawn).not.toHaveBeenCalled()
      expect(readdirSync(tmpdir()).filter(isPrivateDirName)).toEqual(before)
    })

    it('makes every private window opened from it a held one, and a plain session\'s stay plain', () => {
      const held = service({ isPrivate: true, tunnel: 'nym' })
      held.service.openPrivate()
      expect(argsOf(held.spawn)).toContain('--orivon-private-tunnel=nym')
      const plain = service()
      plain.service.openPrivate()
      expect(argsOf(plain.spawn).join(' ')).not.toContain('tunnel')
      for (const child of [...held.children, ...plain.children]) child.emit('exit')
    })
  })

  it('lends a private session the opening profile\'s identity seed to open its integrations\' sealed bytes with, hands on the one it was itself lent, and lends nothing it does not hold', () => {
    const identityFlag = (args: string[]): string | undefined => args.find((argument) => argument.startsWith('--orivon-private-identity='))
    const normal = service()
    normal.service.openPrivate()
    expect(identityFlag((normal.spawn.mock.calls[0] as [unknown, string[]])[1])).toBe(`--orivon-private-identity=${join(home, 'identity', 'seed.json')}`)
    const lent = join(root, 'other', 'identity', 'seed.json')
    const chained = service({ isPrivate: true, lentIdentity: lent })
    chained.service.openPrivate()
    expect(identityFlag((chained.spawn.mock.calls[0] as [unknown, string[]])[1])).toBe(`--orivon-private-identity=${lent}`)
    const bare = service({ isPrivate: true })
    bare.service.openPrivate()
    expect(identityFlag((bare.spawn.mock.calls[0] as [unknown, string[]])[1])).toBeUndefined()
    for (const child of [...normal.children, ...chained.children, ...bare.children]) child.emit('exit')
  })

  const handedTo = (spawn: ReturnType<typeof vi.fn>, call: number): string[] => {
    const args = (spawn.mock.calls[call] as [unknown, string[]])[1]
    expect(args.filter((argument) => !argument.startsWith('--orivon-private'))).toEqual([])
    return takeAddresses(String(args.find((argument) => argument.startsWith('--orivon-private-dir='))).replace('--orivon-private-dir=', ''))
  }

  it('hands a private session an http or https address off the command line, and drops anything else', () => {
    const { service: s, spawn, children } = service()
    s.openPrivate('https://a.example/x?y=1')
    s.openPrivate('file:///etc/passwd')
    s.openPrivate('--inspect=9229')
    expect(handedTo(spawn, 0)).toEqual(['https://a.example/x?y=1'])
    expect(handedTo(spawn, 1)).toEqual([])
    expect(handedTo(spawn, 2)).toEqual([])
    for (const child of children) child.emit('exit')
  })

  it('hands a private session every address it was given, as a cold start of the same command line would open them', () => {
    const { service: s, spawn, children } = service()
    s.openPrivate(['https://a.example/', 'file:///etc/passwd', 'https://b.example/'])
    expect(handedTo(spawn, 0)).toEqual(['https://a.example/', 'https://b.example/'])
    for (const child of children) child.emit('exit')
  })

  it('reports a profile it could not start instead of raising in the event that asked', () => {
    const made = service()
    const created = made.service.create('Work', 'green')
    if (!created.ok) throw new Error('not created')
    const complaint = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = vi.fn(() => { throw new Error('no such program') })
    const s = new ProfilesService({ launch: { kind: 'default', home, dir: home }, dir: home, profiles: made.store, source: { execPath: '/x', appPath: '/x', packaged: true, appImage: undefined, env: {} }, isPrivate: false, profileId: 'default', inherit: [] }, failing as never, false, () => [])

    expect(s.open(created.profile.id)).toBe(false)
    complaint.mockRestore()
  })

  it('starts no other browser from a kiosk', () => {
    const made = service()
    const s = new ProfilesService({ launch: { kind: 'default', home, dir: home }, dir: home, profiles: made.store, source: { execPath: '/x', appPath: '/x', packaged: true, appImage: undefined, env: {} }, isPrivate: false, profileId: 'default', inherit: [] }, made.spawn as never, true, () => [])
    const created = made.service.create('Work', 'green')
    if (!created.ok) throw new Error('not created')
    expect(s.openPrivate('https://a.example/')).toBe(false)
    expect(s.open(created.profile.id)).toBe(false)
    expect(made.spawn).not.toHaveBeenCalled()
  })

  it('says whether a private session was started', () => {
    const { service: s, children } = service()
    expect(s.openPrivate()).toBe(true)
    children[0]?.emit('exit')
  })

  it('removes the directory of a private session that could not be started', () => {
    const made = service()
    const failing = vi.fn(() => { throw new Error('no such program') })
    const s = new ProfilesService({ launch: { kind: 'default', home, dir: home }, dir: home, profiles: made.store, source: { execPath: '/x', appPath: '/x', packaged: true, appImage: undefined, env: {} }, isPrivate: false, profileId: 'default', inherit: [] }, failing as never, false, () => [])
    const count = (): number => readdirSync(tmpdir()).filter(isPrivateDirName).length
    const before = count()
    const complaint = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(s.openPrivate()).toBe(false)
    complaint.mockRestore()
    expect(failing).toHaveBeenCalledTimes(1)
    expect(count()).toBe(before)
  })

  describe('watching for a change another profile process made', () => {
    it('reaches onChange once startWatching has run, and stops once stopWatching has', async () => {
      const { service: s } = service()
      let calls = 0
      s.onChange(() => { calls += 1 })
      s.startWatching()
      try {
        await mkdir(join(home, 'profiles', 'made-elsewhere'), { recursive: true })
        await writeFile(join(home, 'profiles', 'made-elsewhere', 'profile.json'), JSON.stringify({ name: 'Elsewhere' }))
        const deadline = Date.now() + 2000
        while (calls === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
        expect(calls).toBeGreaterThan(0)
      } finally {
        s.stopWatching()
      }

      const before = calls
      await writeFile(join(home, 'profile.json'), JSON.stringify({ name: 'After stop' }))
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(calls).toBe(before)
    })

    it('does nothing on a second startWatching, and stopWatching before ever starting is harmless', () => {
      const { service: s } = service()
      expect(() => { s.startWatching(); s.startWatching(); s.stopWatching(); s.stopWatching() }).not.toThrow()
    })
  })
})
