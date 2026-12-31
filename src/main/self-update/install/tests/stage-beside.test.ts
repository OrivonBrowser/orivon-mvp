import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createInstaller } from '../installer.js'
import { folderIn } from '../folder.js'
import { machine } from '../machine.js'
import { stageBeside } from '../stage-beside.js'
import { check, FakeApp, fakeMachine, release, temp } from './world.js'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
const root = (): string => { const made = temp(); roots.push(made); return made }

describe('the unpacked install', () => {
  function run (files: readonly string[]): Promise<{ target: string, staged: string }> {
    const at = root()
    const target = join(at, 'app')
    mkdirSync(target)
    writeFileSync(join(at, 'pkg'), 'x')
    const machine = fakeMachine((_command, _args, cwd) => {
      if (cwd === undefined) return undefined
      mkdirSync(join(cwd, 'squashfs-root'))
      for (const file of files) writeFileSync(join(cwd, 'squashfs-root', file), file)
      return undefined
    })
    return stageBeside({ kind: 'unpacked', packagePath: join(at, 'pkg'), target, workDir: at, platform: 'linux', machine })
      .then(() => ({ target, staged: join(at, '.app.update') }))
  }

  it('is unpacked beside the install', async () => {
    const { target, staged } = await run(['AppRun', 'orivon'])
    expect(readFileSync(join(staged, 'orivon'), 'utf8')).toBe('orivon')
    expect(existsSync(join(target, '..', '.app.extract'))).toBe(false)
  })

  it('is refused without an AppRun', async () => {
    await expect(run(['orivon'])).rejects.toThrow(/AppRun/)
  })
})

describe('the Mac app', () => {
  async function run (team: string, fails: string | undefined): Promise<string[][]> {
    const at = root()
    const machine = fakeMachine((command, args) => {
      if (args[0] === '-dv') return { code: 0, stdout: '', stderr: `TeamIdentifier=${team}\n` }
      return fails !== undefined && `${command} ${args.join(' ')}`.includes(fails) ? { code: 1, stdout: '', stderr: 'no' } : undefined
    })
    await stageBeside({ kind: 'mac', packagePath: join(at, 'o.dmg'), target: join(at, 'Orivon.app'), workDir: at, platform: 'darwin', machine })
    return machine.ran
  }

  it('asks the new app for the Team ID of the running one', async () => {
    const ran = await run('ABCDE12345', undefined)
    expect(ran.some((command) => command.join(' ').includes('certificate leaf[subject.OU] = "ABCDE12345"'))).toBe(true)
  })

  it('asks for no team when the running app is signed ad hoc', async () => {
    expect((await run('not set', undefined)).some((command) => command.join(' ').includes('subject.OU'))).toBe(false)
  })

  it('detaches what an earlier, interrupted run left mounted before it touches the folder', async () => {
    const [first] = await run('ABCDE12345', undefined)
    expect(first?.slice(0, 3)).toEqual(['/usr/bin/hdiutil', 'detach', '-force'])
  })

  it.each(['--verify --deep', 'subject.OU', '/usr/bin/ditto'])('rejects when %s fails, after detaching', async (fails) => {
    await expect(run('ABCDE12345', fails)).rejects.toThrow()
  })
})

describe('flushing the unpacked tree', () => {
  const NAME = 'Orivon-2.0.0-x86_64.AppImage'
  /** An unpacked install whose `sync` answers as told: 'missing' is a program that cannot be started. */
  async function prepare (answer: (args: readonly string[]) => number | 'missing'): Promise<{ done: Promise<unknown>, at: string, ran: string[][] }> {
    const at = root()
    const app = join(at, 'app')
    mkdirSync(app)
    writeFileSync(join(app, 'AppRun'), '')
    writeFileSync(join(at, 'pkg'), 'x')
    const fake = fakeMachine((_command, _args, cwd) => {
      if (cwd !== undefined) {
        mkdirSync(join(cwd, 'squashfs-root'))
        for (const file of ['AppRun', 'orivon']) writeFileSync(join(cwd, 'squashfs-root', file), file)
      }
      return undefined
    })
    const machine = { ...fake, run: async (command: string, args: readonly string[], cwd?: string) => {
      const result = await fake.run(command, args, cwd)
      if (command !== 'sync') return result
      const code = answer(args)
      if (code === 'missing') throw new Error('ENOENT')
      return { ...result, code }
    } }
    const installer = createInstaller({
      app: new FakeApp('1.0.0'), facts: { platform: 'linux', arch: 'x64', packaged: true, store: false, execPath: join(app, 'orivon'), appImage: undefined },
      argv: [], registryDir: at, profileDir: at, installEnabled: () => true, systemEnding: () => false, whenPagesAllow: () => {},
      check, machine, env: {}, log: () => {}
    })
    return { done: installer.prepare(release('2.0.0', { [NAME]: 'x' }), join(at, 'pkg')), at, ran: fake.ran }
  }

  it.each([['fails', () => 1], ['is missing', () => 'missing' as const]])('writes no ready.json when sync %s', async (_name, answer) => {
    const all = await prepare(answer)
    await expect(all.done).rejects.toThrow()
    expect(existsSync(folderIn(all.at).ready)).toBe(false)
    expect(existsSync(join(all.at, '.app.update'))).toBe(false)
  })

  it('falls back to a plain sync where one tree cannot be named', async () => {
    const all = await prepare((args) => args.length === 0 ? 0 : 1)
    await all.done
    expect(all.ran.filter(([command]) => command === 'sync').map((command) => command.length)).toEqual([3, 1])
    expect(existsSync(folderIn(all.at).ready)).toBe(true)
  })
})

describe('a program that does not end', () => {
  it('is ended and counts as failed', async () => {
    await expect(machine.run(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], undefined, 200)).rejects.toThrow()
  })
})
