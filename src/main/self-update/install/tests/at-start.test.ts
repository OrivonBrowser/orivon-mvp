import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installEnabledIn, updateAtStart } from '../at-start.js'
import type { StartRuntime } from '../at-start.js'
import { folderIn, markInUse, readReady, writeInstalling } from '../folder.js'
import { createInstaller } from '../installer.js'
import { appImageWorld, check, download, FakeApp, fakeMachine, release } from './world.js'
import type { World } from './world.js'

const NAME = 'Orivon-2.0.0-x86_64.AppImage'
const made: World[] = []
afterEach(() => { for (const world of made.splice(0)) rmSync(world.root, { recursive: true, force: true }) })

/** A run that downloaded 2.0.0 and ended without installing it. */
async function left (): Promise<World> {
  const world = appImageWorld()
  made.push(world)
  const installer = createInstaller({
    app: new FakeApp('1.0.0'), facts: world.facts, argv: [world.target], registryDir: world.registry, profileDir: world.profile,
    installEnabled: () => true, systemEnding: () => false, whenPagesAllow: () => {}, check, machine: fakeMachine(), env: {}, log: () => {}
  })
  await installer.prepare(release('2.0.0', { [NAME]: 'new' }), download(world, NAME, 'new'))
  rmSync(folderIn(world.registry).inUse, { recursive: true, force: true })
  return world
}

const runtime = (world: World, over: Partial<StartRuntime> = {}): StartRuntime =>
  ({ dir: world.profile, isPrivate: false, profiles: { registryDir: world.registry }, ...over })

function start (world: World, app: FakeApp, argv: string[] = [world.target], over: Partial<StartRuntime> = {}): boolean {
  return updateAtStart(app, runtime(world, over), argv, { facts: world.facts, check, machine: fakeMachine(), env: {}, log: () => {} })
}

const text = (world: World): string => readFileSync(world.target, 'utf8')

describe('a plain start', () => {
  it('installs what was left ready, and starts again as it was started', async () => {
    const world = await left()
    const app = new FakeApp('1.0.0')
    expect(start(world, app, [world.target, '--orivon-profile=work'])).toBe(true)
    expect(text(world)).toBe('new')
    expect(app.relaunched).toEqual([{ execPath: world.target, args: ['--orivon-profile=work'] }])
    expect(app.exited).toEqual([0])
  })

  it.each([
    ['given an address', (world: World) => [world.target, 'https://example.org/'], {}],
    ['for a private session', (world: World) => [world.target], { isPrivate: true }],
    ['with addresses left for it', (world: World) => [world.target], { addresses: ['https://example.org/'] }]
  ])('leaves it when %s', async (_name, argv, over) => {
    const world = await left()
    const app = new FakeApp('1.0.0')
    expect(start(world, app, argv(world), over)).toBe(false)
    expect(text(world)).toBe('old')
  })

  it('leaves it while another process of the install lives', async () => {
    const world = await left()
    markInUse(folderIn(world.registry), world.target, process.ppid)
    expect(start(world, new FakeApp('1.0.0'))).toBe(false)
    expect(text(world)).toBe('old')
  })

  it('leaves it when installing is switched off', async () => {
    const world = await left()
    writeFileSync(join(world.profile, 'settings.json'), JSON.stringify({ version: 2, values: { 'updates.install': false } }))
    expect(start(world, new FakeApp('1.0.0'))).toBe(false)
    expect(text(world)).toBe('old')
  })

  it('leaves it when looking for updates is switched off', async () => {
    const world = await left()
    writeFileSync(join(world.profile, 'settings.json'), JSON.stringify({ version: 2, values: { 'updates.check': false } }))
    expect(start(world, new FakeApp('1.0.0'))).toBe(false)
  })

  it('stops trying after two attempts', async () => {
    const world = await left()
    const folder = folderIn(world.registry)
    writeFileSync(folder.ready, JSON.stringify({ ...readReady(folder), attempts: 2 }))
    expect(start(world, new FakeApp('1.0.0'))).toBe(false)
    expect(text(world)).toBe('old')
  })

  it('throws away a changed package and starts', async () => {
    const world = await left()
    writeFileSync(join(folderIn(world.registry).staged, NAME), 'evil')
    expect(start(world, new FakeApp('1.0.0'))).toBe(false)
    expect(text(world)).toBe('old')
    expect(existsSync(folderIn(world.registry).ready)).toBe(false)
  })

  it('clears the folder once the running version has caught up', async () => {
    const world = await left()
    expect(start(world, new FakeApp('2.0.0'))).toBe(false)
    expect(existsSync(folderIn(world.registry).staged + `/${NAME}`)).toBe(false)
    expect(existsSync(folderIn(world.registry).ready)).toBe(false)
  })

  it('does nothing in a run from source', async () => {
    const world = await left()
    const app = new FakeApp('1.0.0')
    app.isPackaged = false
    expect(start(world, app)).toBe(false)
    expect(existsSync(folderIn(world.registry).inUse)).toBe(false)
  })
})

describe('a start while an installer replaces this program', () => {
  it('leaves a note to open Orivon and ends', async () => {
    const world = await left()
    const folder = folderIn(world.registry)
    writeInstalling(folder, { version: '2.0.0', target: world.target }, process.ppid)
    const app = new FakeApp('1.0.0')
    expect(start(world, app, [world.target, '--orivon-profile=work', '--new-window', 'https://example.org/'])).toBe(true)
    expect(app.exited).toEqual([0])
    expect(readFileSync(folder.openAfter, 'utf8')).toBe('--orivon-profile=work\n--new-window\nhttps://example.org/\n')
  })

  it('is not taken to be running by the process that carries its own id, which the .deb\'s script becomes', async () => {
    const world = await left()
    writeInstalling(folderIn(world.registry), { version: '2.0.0', target: world.target }, process.pid)
    const app = new FakeApp('1.0.0')
    markInUse(folderIn(world.registry), world.target, process.ppid)
    expect(start(world, app)).toBe(false)
  })

  it('goes on when it is the new version', async () => {
    const world = await left()
    writeInstalling(folderIn(world.registry), { version: '2.0.0', target: world.target }, process.ppid)
    expect(start(world, new FakeApp('2.0.0'))).toBe(false)
  })

  it('goes on once the installer is gone', async () => {
    const world = await left()
    writeInstalling(folderIn(world.registry), { version: '2.0.0', target: world.target }, 2 ** 22 + 1)
    markInUse(folderIn(world.registry), world.target, process.ppid)
    expect(start(world, new FakeApp('1.0.0'))).toBe(false)
  })
})

describe('the updates.install setting read at start', () => {
  it('is on without a file and off when the file cannot be understood', () => {
    const world = appImageWorld()
    made.push(world)
    expect(installEnabledIn(world.profile)).toBe(true)
    writeFileSync(join(world.profile, 'settings.json'), '{nonsense')
    expect(installEnabledIn(world.profile)).toBe(false)
  })
})

describe('a helper that was too busy to install', () => {
  it.each(['16', '17', '19', '20'])('gives the attempt back after code %s, and leaves this start alone', async (code) => {
    const world = await left()
    const folder = folderIn(world.registry)
    writeFileSync(folder.ready, JSON.stringify({ ...readReady(folder), attempts: 1 }))
    writeFileSync(folder.helperExit, `${code}\n`)
    expect(start(world, new FakeApp('1.0.0'))).toBe(false)
    expect(readReady(folder)?.attempts).toBe(0)
    expect(existsSync(folder.helperExit)).toBe(false)
  })

  it('counts any other failure', async () => {
    const world = await left()
    const folder = folderIn(world.registry)
    writeFileSync(folder.ready, JSON.stringify({ ...readReady(folder), attempts: 2 }))
    writeFileSync(folder.helperExit, '18\n')
    start(world, new FakeApp('1.0.0'))
    expect(readReady(folder)?.attempts).toBe(2)
  })
})

describe('an install by an installer, at a start', () => {
  const DEB = 'orivon_2.0.0_amd64.deb'

  it('says so in a window first, then starts the installer and ends', async () => {
    const world = appImageWorld()
    made.push(world)
    const facts = { ...world.facts, appImage: undefined, execPath: '/opt/Orivon/orivon' }
    const events: string[] = []
    const fake = fakeMachine(() => ({ code: 0, stdout: 'orivon: /opt/Orivon/orivon', stderr: '' }))
    const machine = Object.assign(fake, {
      exists: (path: string) => !path.endsWith('AppRun'),
      startDetached: () => { events.push('installer'); return process.pid }
    })
    const installer = createInstaller({
      app: new FakeApp('1.0.0'), facts, argv: [], registryDir: world.registry, profileDir: world.profile, installEnabled: () => true,
      systemEnding: () => false, whenPagesAllow: () => {}, check, machine, env: {}, log: () => {}
    })
    await installer.prepare(release('2.0.0', { [DEB]: 'deb' }), download(world, DEB, 'deb'))
    rmSync(folderIn(world.registry).inUse, { recursive: true, force: true })
    const app = new FakeApp('1.0.0')
    const stepped = updateAtStart(app, runtime(world), ['/opt/Orivon/orivon'], {
      facts, check, machine, env: {}, log: () => {},
      showNotice: async (version) => { events.push(`window ${version}`) },
      wait: async (ms) => { events.push(`wait ${String(ms)}`) }
    })
    expect(stepped).toBe(true)
    await vi.waitFor(() => { expect(app.exited).toEqual([0]) })
    expect(events).toEqual(['window 2.0.0', 'wait 2500', 'installer'])
  })
})
