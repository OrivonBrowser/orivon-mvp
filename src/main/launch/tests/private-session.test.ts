import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { everywhereBeforeReady, readSettingBeforeReady, settingsFileProblem } from '../../settings/settings-file.js'
import { MAX_PREFERENCE_BYTES, PACKAGE_PREFERENCES_DIR } from '../package-preferences.js'
import { GRACE_MS, createPrivateDir, isPrivateDirName, markPrivate, privateDirAt, privateDirToRemove, removeAfterExit, removePrivateDir, sweepPrivateDirs } from '../private-session.js'

let root: string
let tmp: string
let home: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'orivon-private-test-'))
  tmp = join(root, 'tmp')
  home = join(root, 'home')
  await mkdir(tmp, { recursive: true })
  await mkdir(home, { recursive: true })
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('a private session\'s directory', () => {
  it('is new, named as a private directory is, and closed to other users', async () => {
    const dir = createPrivateDir(home, home, tmp)
    expect(dir.startsWith(tmp)).toBe(true)
    expect(isPrivateDirName(dir.slice(tmp.length + 1))).toBe(true)
    if (process.platform !== 'win32') expect((await stat(dir)).mode & 0o777).toBe(0o700)
    expect(createPrivateDir(home, home, tmp)).not.toBe(dir)
  })

  it('is told by its place and its name together: a name shaped like one, or a place that is the temp folder, is not enough', async () => {
    const dir = createPrivateDir(home, home, tmp)
    expect(privateDirAt(dir, tmp)).toBe(dir)
    // Each is a real directory, so only the check the line names can refuse it.
    const elsewhere = join(home, dir.slice(tmp.length + 1))
    const named = join(dir, 'orivon-private-nested')
    await mkdir(elsewhere)
    await mkdir(join(tmp, 'Downloads'))
    await mkdir(named)
    expect(privateDirAt(elsewhere, tmp), 'a name shaped like a private directory, elsewhere').toBeUndefined()
    expect(privateDirAt(join(tmp, 'Downloads'), tmp), 'in the temp folder, with another name').toBeUndefined()
    expect(privateDirAt(named, tmp), 'below one, with a name shaped like one').toBeUndefined()
    expect(privateDirAt(dir, home), 'beside another temp folder').toBeUndefined()
  })

  it('is told by what is on disk at that place: a link, a file or nothing is not a directory made here, however it is named', async () => {
    const dir = createPrivateDir(home, home, tmp)
    expect(privateDirAt(`${dir}${sep}`, tmp), 'a trailing separator names the same directory, and it is returned without it').toBe(dir)
    const elsewhere = join(root, 'elsewhere')
    await mkdir(elsewhere)
    await symlink(elsewhere, join(tmp, 'orivon-private-abcdef'))
    expect(privateDirAt(join(tmp, 'orivon-private-abcdef'), tmp), 'a link at the directory\'s own place').toBeUndefined()
    await writeFile(join(tmp, 'orivon-private-ghijkl'), 'file')
    expect(privateDirAt(join(tmp, 'orivon-private-ghijkl'), tmp), 'a file').toBeUndefined()
    expect(privateDirAt(join(tmp, 'orivon-private-mnopqr'), tmp), 'nothing there').toBeUndefined()
  })

  it.skipIf(process.platform === 'win32')('is not a directory of this user\'s when another user owns it: not told, not removed, not handed to a cleaner', () => {
    const dir = createPrivateDir(home, home, tmp)
    const spawn = vi.fn(() => ({ on: vi.fn(), unref: vi.fn() }))
    const uid = process.getuid?.() ?? 0
    expect(privateDirAt(dir, tmp), 'owned by this user').toBe(dir)
    const asOther = vi.spyOn(process, 'getuid').mockReturnValue(uid + 1)
    try {
      expect(privateDirAt(dir, tmp), 'owned by another user').toBeUndefined()
      expect(removePrivateDir(dir, tmp)).toBe(false)
      expect(removeAfterExit(dir, 1, tmp, 'linux', spawn as never)).toBe(false)
    } finally {
      asOther.mockRestore()
    }
    expect(spawn).not.toHaveBeenCalled()
    expect(existsSync(dir)).toBe(true)
  })

  it('is never named by a text the system reads otherwise: a path through a link and back, or ending in the folder itself, is refused', async () => {
    const dir = createPrivateDir(home, home, tmp)
    const elsewhere = join(root, 'elsewhere')
    await mkdir(elsewhere)
    await symlink(elsewhere, join(dir, 'x'))
    expect(privateDirAt(`${dir}${sep}x${sep}..`, tmp), 'a link x, then back up from it').toBeUndefined()
    expect(privateDirAt(`${dir}${sep}.`, tmp), 'the folder itself').toBeUndefined()
    expect(privateDirAt(`${tmp}${sep}..${sep}tmp${sep}${dir.slice(tmp.length + 1)}`, tmp), 'the temp folder reached by going up and down').toBeUndefined()
  })

  it('begins with the settings, shortcuts and search engines of the profile that opened it and the light client\'s checkpoint, and nothing else', async () => {
    await writeFile(join(home, 'settings.json'), '{"version":1,"values":{"appearance.theme":"dark"}}')
    await writeFile(join(home, 'shortcuts.json'), '{"version":1,"bindings":{"new-tab":"Ctrl+T"}}')
    await writeFile(join(home, 'search-engines.json'), '{"version":1,"engines":[],"removedSeeds":[]}')
    await mkdir(join(home, 'verifier'), { recursive: true })
    await writeFile(join(home, 'verifier', 'checkpoint.json'), '{"c":1}')
    await writeFile(join(home, 'verifier', 'ipns-sequences.json'), '{"k51visited":7}')
    for (const secret of ['bookmarks.json', 'history.db', 'zoom.json', 'telemetry.json']) await writeFile(join(home, secret), 'private')
    await mkdir(join(home, 'identity'), { recursive: true })
    await writeFile(join(home, 'identity', 'seed.json'), '{"seed":"secret"}')
    await mkdir(join(home, 'grants'), { recursive: true })
    await writeFile(join(home, 'grants', 'ledger.json'), '{}')

    const dir = createPrivateDir(home, home, tmp)

    expect(await readFile(join(dir, 'settings.json'), 'utf8')).toContain('dark')
    expect(await readFile(join(dir, 'shortcuts.json'), 'utf8')).toContain('new-tab')
    expect(await readFile(join(dir, 'search-engines.json'), 'utf8')).toContain('removedSeeds')
    expect(await readFile(join(dir, 'verifier', 'checkpoint.json'), 'utf8')).toBe('{"c":1}')
    for (const name of ['bookmarks.json', 'history.db', 'zoom.json', 'telemetry.json', 'identity', 'grants', join('verifier', 'ipns-sequences.json')]) expect(existsSync(join(dir, name)), name).toBe(false)
  })

  it('begins with the package preferences the listings name, from the profile that opened it, and no other file of the folder', async () => {
    const kept = join(home, PACKAGE_PREFERENCES_DIR)
    await mkdir(join(kept, 'nested'), { recursive: true })
    await writeFile(join(kept, 'a-settings.json'), '{"values":{"x":false}}')
    await writeFile(join(kept, 'b-settings.json'), 'x'.repeat(MAX_PREFERENCE_BYTES))
    await writeFile(join(kept, 'unlisted.json'), 'a file no listing names is no preference')
    await writeFile(join(kept, 'big-unlisted.json'), 'x'.repeat(MAX_PREFERENCE_BYTES + 1))
    const dir = createPrivateDir(home, home, tmp, undefined, ['a-settings.json', 'b-settings.json', 'not-there.json'])
    expect(await readFile(join(dir, PACKAGE_PREFERENCES_DIR, 'a-settings.json'), 'utf8')).toBe('{"values":{"x":false}}')
    expect((await readFile(join(dir, PACKAGE_PREFERENCES_DIR, 'b-settings.json'), 'utf8')).length, 'a file at the bound is carried').toBe(MAX_PREFERENCE_BYTES)
    expect((await readdir(join(dir, PACKAGE_PREFERENCES_DIR))).sort(), 'only the listed files, and a listed name with no file gives none').toEqual(['a-settings.json', 'b-settings.json'])
    expect(existsSync(join(createPrivateDir(join(root, 'nowhere'), home, tmp, undefined, ['a-settings.json']), PACKAGE_PREFERENCES_DIR)), 'a profile with none gives none').toBe(false)
    expect(existsSync(join(createPrivateDir(home, home, tmp), PACKAGE_PREFERENCES_DIR)), 'a caller that names none carries none').toBe(false)
  })

  describe('refuses the private window, rather than start without a preference the profile holds, when', () => {
    /** The window is refused with a message that names the bound, no private directory is left, and the message holds none of the file\'s text. */
    const refused = async (names: readonly string[], setup: (kept: string) => Promise<void>, bound: RegExp): Promise<void> => {
      const kept = join(home, PACKAGE_PREFERENCES_DIR)
      await mkdir(kept, { recursive: true })
      await setup(kept)
      let message = ''
      try { createPrivateDir(home, home, tmp, undefined, names) } catch (error) { message = error instanceof Error ? error.message : String(error) }
      expect(message).toMatch(bound)
      expect(message, 'the file\'s contents are never in the message').not.toContain('SECRET-TEXT')
      expect(await readdir(tmp), 'the half-made directory is removed').toEqual([])
    }

    it('a listed preference file is larger than the bound', () => refused(['big.json'], async (kept) => { await writeFile(join(kept, 'big.json'), `SECRET-TEXT${'x'.repeat(MAX_PREFERENCE_BYTES)}`) }, new RegExp(String(MAX_PREFERENCE_BYTES))))
    it('more files are listed than the bound', () => refused(Array.from({ length: 33 }, (_, index) => `file-${String(index).padStart(2, '0')}.json`), async () => {}, /more than 32/))
    it('a listed name is not a plain file name', () => refused(['../identity.json'], async () => {}, /not a plain file name/))
    it('a listed preference is a folder', () => refused(['nested'], async (kept) => { await mkdir(join(kept, 'nested')) }, /nested is not a regular file/))
    it.skipIf(process.platform === 'win32')('a listed preference file is a link', () => refused(['link.json'], async (kept) => {
      await writeFile(join(home, 'identity.json'), 'SECRET-TEXT: a secret beside the folder')
      await symlink(join(home, 'identity.json'), join(kept, 'link.json'))
    }, /link\.json is not a regular file/))
    it.skipIf(process.platform === 'win32')('the folder itself is a link', async () => {
      const elsewhere = join(root, 'elsewhere')
      await mkdir(elsewhere)
      await writeFile(join(elsewhere, 'a.json'), 'SECRET-TEXT')
      await symlink(elsewhere, join(home, PACKAGE_PREFERENCES_DIR))
      let message = ''
      try { createPrivateDir(home, home, tmp, undefined, ['a.json']) } catch (error) { message = error instanceof Error ? error.message : String(error) }
      expect(message).toMatch(/is not a folder/)
      expect(await readdir(tmp)).toEqual([])
    })
  })

  it('begins with the order and state of the built-in integrations, and none of what the person installed or accepted', async () => {
    await mkdir(join(home, 'integrations'), { recursive: true })
    await writeFile(join(home, 'integrations', 'builtins.json'), '{"version":1,"entries":[]}')
    for (const name of ['installed.json', 'grants.json']) await writeFile(join(home, 'integrations', name), '{"version":1}')
    const dir = createPrivateDir(home, home, tmp)
    expect(await readFile(join(dir, 'integrations', 'builtins.json'), 'utf8')).toBe('{"version":1,"entries":[]}')
    expect((await readdir(join(dir, 'integrations'))).sort()).toEqual(['builtins.json'])
    expect(existsSync(join(createPrivateDir(join(root, 'nowhere'), home, tmp), 'integrations'))).toBe(false)
  })

  it('takes the settings from the opener and the checkpoint from home, when they are not the same profile', async () => {
    const opener = join(root, 'opener')
    await mkdir(opener, { recursive: true })
    await writeFile(join(opener, 'settings.json'), 'from the opener')
    await writeFile(join(home, 'settings.json'), 'from home')
    await mkdir(join(home, 'verifier'), { recursive: true })
    await writeFile(join(home, 'verifier', 'checkpoint.json'), 'x')
    const dir = createPrivateDir(opener, home, tmp)
    expect(await readFile(join(dir, 'settings.json'), 'utf8')).toBe('from the opener')
    expect(existsSync(join(dir, 'verifier', 'checkpoint.json'))).toBe(true)
  })

  it('held to Nym, begins with a settings file that holds the tunnel, through the store\'s own version and checks, and keeps the other choices', async () => {
    await writeFile(join(home, 'settings.json'), JSON.stringify({ version: 1, values: { 'appearance.theme': 'dark', 'network.route.proxy': '127.0.0.1:9050', 'network.tunnel.everywhere': false, 'privacy.doNotTrack': 'not a boolean', 'web3.ethServers': 'custom', 'web3.ethRpcs': 'https://mainnet.infura.io/v3/FAKE-KEY-0123456789', 'web3.ethBeacon': 'https://beacon.example.com/x', 'web3.gnosisServers': 'custom', 'web3.gnosisRpcs': 'https://gnosis.example.com/v1/FAKE-GNOSIS-KEY-0123456789', 'web3.gnosisBeacon': 'https://gnosis-beacon.example.com/x' } }))
    const dir = createPrivateDir(home, home, tmp, 'nym')
    const written = JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')) as { version: number, values: Record<string, unknown> }
    expect(written.version).toBe(2)
    expect(written.values).toEqual({ 'appearance.theme': 'dark', 'network.route.proxy': '', 'network.route.kind': 'nym', 'network.tunnel.everywhere': true, 'network.tunnel.nodes': true, 'web3.ethServers': 'orivon', 'web3.ethRpcs': '', 'web3.ethBeacon': '', 'web3.gnosisServers': 'orivon', 'web3.gnosisRpcs': '', 'web3.gnosisBeacon': '' })
    // Orivon's Ethereum servers are asked in this window, and the person's own, with the key they may hold, are not even copied.
    expect(JSON.stringify(written)).not.toContain('FAKE-KEY')
    expect(JSON.stringify(written)).not.toContain('FAKE-GNOSIS-KEY')
    expect(readSettingBeforeReady(join(dir, 'settings.json'), 'web3.ethServers')).toBe('orivon')
    expect(everywhereBeforeReady(join(dir, 'settings.json'))).toBe(true)
    expect(readSettingBeforeReady(join(dir, 'settings.json'), 'network.route.kind')).toBe('nym')
  })

  it('held to Nym, is made from nothing when the opener has no settings or only a file that cannot be used', async () => {
    const none = createPrivateDir(join(root, 'nowhere'), join(root, 'nowhere-either'), tmp, 'nym')
    expect(everywhereBeforeReady(join(none, 'settings.json'))).toBe(true)
    await writeFile(join(home, 'settings.json'), '{ broken')
    const broken = createPrivateDir(home, home, tmp, 'nym')
    expect(settingsFileProblem(join(broken, 'settings.json'))).toBeUndefined()
    expect(readSettingBeforeReady(join(broken, 'settings.json'), 'network.tunnel.everywhere')).toBe(true)
  })

  it('without a tunnel, leaves the settings as they were copied', async () => {
    await writeFile(join(home, 'settings.json'), 'as it is')
    expect(await readFile(join(createPrivateDir(home, home, tmp), 'settings.json'), 'utf8')).toBe('as it is')
  })

  it('is removed again, and the failure raised, when it cannot be set up', async () => {
    await mkdir(join(home, 'settings.json'))
    expect(() => createPrivateDir(home, home, tmp, 'nym')).toThrow()
    expect(await readdir(tmp)).toEqual([])
  })

  it('is made when there is nothing to copy', () => {
    expect(existsSync(createPrivateDir(join(root, 'nowhere'), join(root, 'nowhere-either'), tmp))).toBe(true)
  })
})

describe('removing a private directory', () => {
  it('removes one made here, contents and all', async () => {
    const dir = createPrivateDir(home, home, tmp)
    await writeFile(join(dir, 'Cookies'), 'x')
    expect(removePrivateDir(dir, tmp)).toBe(true)
    expect(existsSync(dir)).toBe(false)
  })

  it('removes nothing that is not one: another name, another place, a link, a file', async () => {
    const other = join(tmp, 'documents')
    await mkdir(other)
    expect(removePrivateDir(other, tmp)).toBe(false)
    expect(existsSync(other)).toBe(true)

    const elsewhere = await mkdtemp(join(root, 'orivon-private-'))
    expect(removePrivateDir(elsewhere, tmp)).toBe(false)
    expect(existsSync(elsewhere)).toBe(true)

    const target = join(root, 'precious')
    await mkdir(target)
    await symlink(target, join(tmp, 'orivon-private-abcdef'))
    expect(removePrivateDir(join(tmp, 'orivon-private-abcdef'), tmp)).toBe(false)
    expect(existsSync(target)).toBe(true)

    await writeFile(join(tmp, 'orivon-private-ghijkl'), 'file')
    expect(removePrivateDir(join(tmp, 'orivon-private-ghijkl'), tmp)).toBe(false)
    expect(removePrivateDir('/', tmp)).toBe(false)
  })
})

describe('removing what is named through a link', () => {
  it('removes nothing for a text that only reaches a private directory by dropping a segment: through a link and back, or the folder itself', async () => {
    const dir = createPrivateDir(home, home, tmp)
    const elsewhere = join(root, 'elsewhere')
    await mkdir(elsewhere)
    await symlink(elsewhere, join(dir, 'x'))
    expect(removePrivateDir(`${dir}${sep}x${sep}..`, tmp)).toBe(false)
    expect(removePrivateDir(`${dir}${sep}.`, tmp)).toBe(false)
    expect(existsSync(dir)).toBe(true)
    expect(existsSync(elsewhere)).toBe(true)
  })
})

describe('removing a private directory after its process has ended', () => {
  it.skipIf(process.platform === 'win32')('removes it once the process is gone, with whatever was written to it meanwhile', async () => {
    const dir = createPrivateDir(home, home, tmp)
    await writeFile(join(dir, 'late-write'), 'Chromium writes after quit')
    const ended = spawnSync(process.execPath, ['-e', ''])
    expect(removeAfterExit(dir, ended.pid, tmp)).toBe(true)
    await vi.waitFor(() => { expect(existsSync(dir)).toBe(false) }, { timeout: 5000 })
  })

  it('names the directory and the process to the cleaner as arguments, never in the command text', () => {
    const dir = createPrivateDir(home, home, tmp)
    const spawn = vi.fn(() => ({ on: vi.fn(), unref: vi.fn() }))
    expect(removeAfterExit(dir, 4242, tmp, 'linux', spawn as never)).toBe(true)
    const [program, args, options] = spawn.mock.calls[0] as unknown as [string, string[], { detached: boolean, stdio: string }]
    expect(program).toBe('/bin/sh')
    expect(args.slice(3)).toEqual(['4242', dir])
    expect(args[1]).not.toContain(dir)
    expect(options).toMatchObject({ detached: true, stdio: 'ignore' })
  })

  it('does nothing for a directory that is not a private one made here, or on Windows, and reports it', async () => {
    // Each directory exists, so only the check named decides: the name, the place, the platform.
    const spawn = vi.fn(() => ({ on: vi.fn(), unref: vi.fn() }))
    const other = join(tmp, 'not-private')
    await mkdir(other)
    const elsewhere = join(root, 'orivon-private-abcdef')
    await mkdir(elsewhere)
    const own = createPrivateDir(home, home, tmp)
    expect(removeAfterExit(other, 1, tmp, 'linux', spawn as never), 'another name').toBe(false)
    expect(removeAfterExit(elsewhere, 1, tmp, 'linux', spawn as never), 'another place').toBe(false)
    expect(removeAfterExit(own, 1, tmp, 'win32', spawn as never), 'Windows, where there is no cleaner to start').toBe(false)
    expect(spawn).not.toHaveBeenCalled()
  })

  it.skipIf(process.platform === 'win32')('does nothing for a link in the directory\'s place, or a path through a link and back', async () => {
    const spawn = vi.fn()
    const elsewhere = join(root, 'elsewhere')
    await mkdir(elsewhere)
    await symlink(elsewhere, join(tmp, 'orivon-private-abcdef'))
    expect(removeAfterExit(join(tmp, 'orivon-private-abcdef'), 1, tmp, 'linux', spawn as never)).toBe(false)
    const dir = createPrivateDir(home, home, tmp)
    await symlink(elsewhere, join(dir, 'x'))
    expect(removeAfterExit(`${dir}/x/..`, 1, tmp, 'linux', spawn as never)).toBe(false)
    expect(spawn).not.toHaveBeenCalled()
  })

  it('reports a cleaner that could not be started, so the caller removes the directory itself', () => {
    const dir = createPrivateDir(home, home, tmp)
    const spawn = vi.fn(() => { throw new Error('no sh') })
    expect(removeAfterExit(dir, 1, tmp, 'linux', spawn as never)).toBe(false)
  })
})

describe('sweeping what a crash left', () => {
  const alive = (...pids: number[]) => (pid: number) => pids.includes(pid)

  it('removes the directory of a session whose process is gone, and keeps that of one still running', async () => {
    const gone = createPrivateDir(home, home, tmp)
    const running = createPrivateDir(home, home, tmp)
    markPrivate(gone, 111)
    markPrivate(running, 222)

    const removed = sweepPrivateDirs({ tmp, isAlive: alive(222), uid: undefined })

    expect(removed).toEqual([gone.slice(tmp.length + 1)])
    expect(existsSync(gone)).toBe(false)
    expect(existsSync(running)).toBe(true)
  })

  it('removes a directory whose pid was reused after a reboot, even though the probe says it is alive', async () => {
    const dir = createPrivateDir(home, home, tmp)
    // Marked in one boot (an arbitrary now/uptime pair)...
    markPrivate(dir, 111, 1_700_000_000_000, 3600, 'first')
    // ...swept in a later one: the same pid now belongs to something else,
    // and process.kill(pid, 0) -- alive(111) here -- cannot tell the difference.
    const removed = sweepPrivateDirs({ tmp, now: 1_700_100_000_000, uptimeSec: 60, bootId: 'second', isAlive: alive(111), uid: undefined })

    expect(removed).toEqual([dir.slice(tmp.length + 1)])
    expect(existsSync(dir)).toBe(false)
  })

  it('keeps a directory whose marker and the sweep agree on the boot, whatever the probe says', async () => {
    const dir = createPrivateDir(home, home, tmp)
    markPrivate(dir, 111, 1_700_000_000_000, 3600)

    const removed = sweepPrivateDirs({ tmp, now: 1_700_000_010_000, uptimeSec: 3610, isAlive: alive(111), uid: undefined })

    expect(removed).toEqual([])
    expect(existsSync(dir)).toBe(true)
  })

  it('keeps a running session\'s directory when the computer\'s clock is set, told by the boot id', async () => {
    const dir = createPrivateDir(home, home, tmp)
    markPrivate(dir, 111, 1_700_000_000_000, 3600, 'first')

    expect(sweepPrivateDirs({ tmp, now: 1_700_007_200_000, uptimeSec: 3610, bootId: 'first', isAlive: alive(111), uid: undefined })).toEqual([])
    expect(existsSync(dir)).toBe(true)
  })

  it('waits out a grace for a directory whose process has not written its marker yet, and removes it after', async () => {
    const dir = createPrivateDir(home, home, tmp)
    const now = Date.now()
    expect(sweepPrivateDirs({ tmp, now, isAlive: alive(), uid: undefined })).toEqual([])
    expect(existsSync(dir)).toBe(true)

    const old = new Date(now - GRACE_MS - 1000)
    await utimes(dir, old, old)
    expect(sweepPrivateDirs({ tmp, now, isAlive: alive(), uid: undefined })).toHaveLength(1)
    expect(existsSync(dir)).toBe(false)
  })

  it('leaves everything that is not a private session\'s directory', async () => {
    await mkdir(join(tmp, 'orivon-private-toolong1'))
    await mkdir(join(tmp, 'somebody-elses'))
    await writeFile(join(tmp, 'orivon-private-abcdef'), 'a file with the name')
    const removed = sweepPrivateDirs({ tmp, now: Date.now() + 10 * GRACE_MS, isAlive: alive(), uid: undefined })
    expect(removed).toEqual([])
    expect(existsSync(join(tmp, 'somebody-elses'))).toBe(true)
  })

  it('leaves a directory another user owns, and does not follow a link', async () => {
    const dir = createPrivateDir(home, home, tmp)
    markPrivate(dir, 1)
    if (process.getuid !== undefined) {
      expect(sweepPrivateDirs({ tmp, isAlive: alive(), uid: process.getuid() + 1 })).toEqual([])
      expect(existsSync(dir)).toBe(true)
    }
    const target = join(root, 'precious')
    await mkdir(target)
    await symlink(target, join(tmp, 'orivon-private-linkAB'))
    sweepPrivateDirs({ tmp, now: Date.now() + 10 * GRACE_MS, isAlive: alive(), uid: undefined })
    expect(existsSync(target)).toBe(true)
  })

  it('does not throw when there is no temp directory', () => {
    expect(sweepPrivateDirs({ tmp: join(root, 'no-such-dir'), uid: undefined })).toEqual([])
  })
})

describe('the directory a private process removes as it ends', () => {
  const session = { isPrivate: true, dir: '/tmp/orivon-private-abcdef' }

  it('is its own, whether it made it or another browser did', () => {
    expect(privateDirToRemove(session, false)).toBe(session.dir)
    expect(privateDirToRemove({ ...session, madeDir: session.dir }, false)).toBe(session.dir)
  })

  it('is none for a profile, and none while a restart is about to open it again', () => {
    expect(privateDirToRemove({ isPrivate: false, dir: '/home/x' }, false)).toBeUndefined()
    expect(privateDirToRemove(session, true)).toBeUndefined()
    // A session that made its directory restarts into a new one.
    expect(privateDirToRemove({ ...session, madeDir: session.dir }, true)).toBe(session.dir)
  })
})
