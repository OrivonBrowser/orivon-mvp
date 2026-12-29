import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createInstaller } from '../installer.js'
import type { InstallerDeps } from '../installer.js'
import { folderIn, markInUse, writeReady } from '../folder.js'
import { appImageWorld, check, download, FakeApp, fakeMachine, otherKeys, release, temp } from './world.js'
import type { World } from './world.js'
import { DEB_SCRIPT } from '../waiting.js'

const NAME = 'Orivon-2.0.0-x86_64.AppImage'
const made: World[] = []
afterEach(() => { for (const world of made.splice(0)) rmSync(world.root, { recursive: true, force: true }) })

function setUp (over: Partial<InstallerDeps> = {}, version = '1.0.0'): { world: World, app: FakeApp, installer: ReturnType<typeof createInstaller>, logs: string[] } {
  const world = appImageWorld()
  made.push(world)
  const app = new FakeApp(version)
  const logs: string[] = []
  const installer = createInstaller({
    app, facts: world.facts, argv: [world.target, '--orivon-profile=work', 'https://example.org/'],
    registryDir: world.registry, profileDir: world.profile, installEnabled: () => true, systemEnding: () => false,
    whenPagesAllow: (then) => { then() }, check, machine: fakeMachine(), env: {}, log: (line) => { logs.push(line) }, ...over
  })
  return { world, app, installer, logs }
}

async function prepared (over: Partial<InstallerDeps> = {}): Promise<ReturnType<typeof setUp>> {
  const all = setUp(over)
  await all.installer.prepare(release('2.0.0', { [NAME]: 'new' }), download(all.world, NAME, 'new'))
  return all
}

const targetText = (world: World): string => readFileSync(world.target, 'utf8')

describe('prepare', () => {
  it('leaves this copy alone and reports the update as ready', async () => {
    const { world, installer } = await prepared()
    expect(targetText(world)).toBe('old')
    expect(installer.ready()).toEqual({ version: '2.0.0', kind: 'appimage', attempts: 0 })
  })

  it('hashes and copies without holding up the browser', async () => {
    const { world, installer } = setUp()
    let turned = false
    const done = installer.prepare(release('2.0.0', { [NAME]: 'new' }), download(world, NAME, 'new'))
    setImmediate(() => { turned = true })
    await done
    expect(turned).toBe(true)
  })

  it.each([
    ['a list another key signed', () => release('2.0.0', { [NAME]: 'new' }, otherKeys), 'new', /not signed/],
    ['a version that is not newer', () => release('1.0.0', { 'Orivon-1.0.0-x86_64.AppImage': 'new' }), 'new', /not newer/],
    ['a release without this system\'s package', () => release('2.0.0', { 'other.deb': 'new' }), 'new', /no package/],
    ['a package that is not the listed one', () => release('2.0.0', { [NAME]: 'new' }), 'evil', /not the one/]
  ])('refuses %s', async (_name, made_, data, message) => {
    const { world, installer } = setUp()
    await expect(installer.prepare(made_(), download(world, NAME, data))).rejects.toThrow(message)
    expect(installer.ready()).toBeNull()
    expect(targetText(world)).toBe('old')
  })
})

describe('closing the browser', () => {
  it('installs the update when this is the last process', async () => {
    const { world, app } = await prepared()
    app.willQuit()
    expect(targetText(world)).toBe('new')
    expect(app.relaunched).toEqual([])
  })

  it('installs nothing while another process of this install lives', async () => {
    const { world, app } = await prepared()
    markInUse(folderIn(world.registry), world.target, process.ppid)
    app.willQuit()
    expect(targetText(world)).toBe('old')
  })

  it('asks again after checking the package, so a profile opened meanwhile is not replaced under', async () => {
    let meanwhile = (): void => {}
    const { world, app } = await prepared({ check: (list, signature) => { meanwhile(); return check(list, signature) } })
    meanwhile = () => { markInUse(folderIn(world.registry), world.target, process.ppid) }
    app.willQuit()
    expect(targetText(world)).toBe('old')
  })

  it('ignores another install that shares the data folder', async () => {
    const { world, app } = await prepared()
    markInUse(folderIn(world.registry), '/opt/Orivon', process.ppid)
    app.willQuit()
    expect(targetText(world)).toBe('new')
  })

  it('installs nothing when the person switched installing off', async () => {
    const { world, app } = await prepared({ installEnabled: () => false })
    app.willQuit()
    expect(targetText(world)).toBe('old')
  })

  it('throws away a package that was changed on disk', async () => {
    const { world, app, installer } = await prepared()
    writeFileSync(join(folderIn(world.registry).staged, NAME), 'evil')
    app.willQuit()
    expect(targetText(world)).toBe('old')
    expect(installer.ready()).toBeNull()
  })

  it('throws away the copy beside the AppImage when it was changed', async () => {
    const { world, app } = await prepared()
    writeFileSync(join(world.root, 'apps', '.Orivon.AppImage.update'), 'evil')
    app.willQuit()
    expect(targetText(world)).toBe('old')
  })

  it('does not try a version that did not take a third time', async () => {
    const { world, app } = await prepared()
    writeReady(folderIn(world.registry), { version: '2.0.0', kind: 'appimage', target: world.target, attempts: 2, package: NAME })
    app.willQuit()
    expect(targetText(world)).toBe('old')
  })
})

describe('restart to update', () => {
  it('installs, leaves the note to restore the windows and starts the same profile again', async () => {
    const { world, app, installer } = await prepared()
    installer.restartNow()
    expect(targetText(world)).toBe('new')
    expect(app.relaunched).toEqual([{ execPath: world.target, args: ['--orivon-profile=work'] }])
    expect(existsSync(join(world.profile, 'restore-after-update'))).toBe(true)
  })

  it('does nothing when a page keeps the browser open', async () => {
    const { world, app, installer } = await prepared({ whenPagesAllow: () => {} })
    installer.restartNow()
    expect(app.quits).toBe(0)
    expect(targetText(world)).toBe('old')
  })

  it('still starts again when the install cannot happen', async () => {
    const { world, app, installer } = await prepared()
    markInUse(folderIn(world.registry), world.target, process.ppid)
    installer.restartNow()
    expect(targetText(world)).toBe('old')
    expect(app.relaunched).toHaveLength(1)
    expect(installer.othersOpen()).toBe(true)
  })
})

describe('discard', () => {
  it('forgets the update and removes its files', async () => {
    const { world, installer } = await prepared()
    await installer.discard()
    expect(installer.ready()).toBeNull()
    expect(existsSync(folderIn(world.registry).staged)).toBe(false)
    expect(existsSync(join(world.root, 'apps', '.Orivon.AppImage.update'))).toBe(false)
  })
})

describe('a Windows install', () => {
  function windows (systemEnding: boolean): { app: FakeApp, machine: ReturnType<typeof fakeMachine>, installer: ReturnType<typeof createInstaller>, root: string } {
    const root = temp()
    made.push({ root } as World)
    mkdirSync(join(root, 'data'))
    const app = new FakeApp('1.0.0')
    const machine = fakeMachine()
    // Windows facts with this machine's paths: only the program's folder differs in shape.
    const facts = { platform: 'win32' as const, arch: 'x64', packaged: true, store: false, execPath: 'C:\\Orivon\\Orivon.exe', appImage: undefined }
    const installer = createInstaller({
      app, facts, argv: ['Orivon.exe'], registryDir: join(root, 'data'), profileDir: join(root, 'data'), installEnabled: () => true,
      systemEnding: () => systemEnding, whenPagesAllow: (then) => { then() }, check, env: {},
      machine: Object.assign(machine, { exists: () => true, canCreateIn: () => true }), log: () => {}
    })
    return { app, machine, installer, root }
  }
  const setup = 'Orivon-Setup-2.0.0-x64.exe'
  const stage = async (all: ReturnType<typeof windows>): Promise<void> => {
    const path = join(all.root, setup)
    writeFileSync(path, 'installer')
    await all.installer.prepare(release('2.0.0', { [setup]: 'installer' }), path)
  }

  it('starts the installer silently when the browser closes', async () => {
    const all = windows(false)
    await stage(all)
    all.app.willQuit()
    expect(all.machine.started.map((entry) => entry.args)).toEqual([['--updated', '/S']])
  })

  it('has the installer start Orivon for a restart', async () => {
    const all = windows(false)
    await stage(all)
    all.installer.restartNow()
    expect(all.machine.started.map((entry) => entry.args)).toEqual([['--updated', '/S', '--force-run']])
    expect(all.app.relaunched).toEqual([])
  })

  const RUN_ONCE = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce'

  it('has Windows run the installer again at the next sign-in, written before it starts', async () => {
    const all = windows(false)
    await stage(all)
    all.app.willQuit()
    const command = all.machine.started[0]?.command as string
    expect(all.machine.registry).toEqual([[expect.stringMatching(/reg\.exe$/), 'add', RUN_ONCE, '/v', 'OrivonUpdate', '/t', 'REG_SZ', '/d', `"${command}" --updated /S`, '/f']])
  })

  it('does not start the installer when that cannot be written', async () => {
    const all = windows(false)
    await stage(all)
    all.machine.registryCode = 1
    all.app.willQuit()
    expect(all.machine.started).toEqual([])
  })

  it('takes it back when the update is discarded', async () => {
    const all = windows(false)
    await stage(all)
    await all.installer.discard()
    expect(all.machine.registry.map((call) => call[1])).toEqual(['delete'])
  })

  it('never starts it while the system ends the session', async () => {
    const all = windows(true)
    await stage(all)
    all.app.willQuit()
    expect(all.machine.started).toEqual([])
  })
})

describe('the .deb\'s restart', () => {
  it.runIf(process.platform === 'linux')('takes the installing note away before it starts Orivon', () => {
    const root = temp()
    made.push({ root } as World)
    const [openAfter, installing, seen] = ['open-after', 'installing.json', 'seen'].map((name) => join(root, name)) as [string, string, string]
    writeFileSync(openAfter, '--a\ntwo words\n$(touch nothing)\n')
    writeFileSync(installing, '{}')
    const program = join(root, 'orivon')
    writeFileSync(program, `#!/bin/sh\nif [ -e '${installing}' ]; then echo there; else echo gone; fi >'${seen}'\nfor a; do echo "[$a]"; done >>'${seen}'\n`, { mode: 0o755 })
    const exit = join(root, 'helper-exit')
    spawnSync('/bin/bash', ['-p', '-c', DEB_SCRIPT, 'orivon-update', 'false', 'helper', root, openAfter, program, installing, exit])
    expect(readFileSync(seen, 'utf8')).toBe('gone\n[--a]\n[two words]\n[$(touch nothing)]\n')
    expect(readFileSync(exit, 'utf8')).toBe('1\n')
  })
})

describe('a Mac app another account is running', () => {
  it('is not replaced', async () => {
    const root = temp()
    made.push({ root } as World)
    const bundle = join(root, 'Orivon.app')
    mkdirSync(bundle)
    mkdirSync(join(root, '.Orivon.app.update'))
    const app = new FakeApp('1.0.0')
    const name = 'Orivon-2.0.0-arm64.dmg'
    const machine = Object.assign(fakeMachine(), { exists: () => true, canCreateIn: () => true, othersRunFrom: () => true })
    const installer = createInstaller({
      app, facts: { platform: 'darwin', arch: 'arm64', packaged: true, store: false, execPath: join(bundle, 'Contents/MacOS/Orivon'), appImage: undefined },
      argv: [], registryDir: root, profileDir: root, installEnabled: () => true, systemEnding: () => false, whenPagesAllow: (then) => { then() }, check, machine, env: {}, log: () => {}
    })
    writeFileSync(join(root, 'pkg'), 'x')
    await installer.prepare(release('2.0.0', { [name]: 'x' }), join(root, 'pkg'))
    mkdirSync(join(root, '.Orivon.app.update'), { recursive: true })
    app.willQuit()
    expect(existsSync(join(root, '.Orivon.app.update'))).toBe(true)
    expect(installer.ready()?.attempts).toBe(0)
  })
})
