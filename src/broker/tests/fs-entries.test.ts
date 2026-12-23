import { execFileSync } from 'node:child_process'
import { renameSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { createBroker } from '../index.js'
import { nodeFs } from '../adapters/node-adapters.js'
import { modeOf } from '../adapters/node-fs-adapter.js'
import { assertFileMode } from '../capabilities/fs-entries.js'
import { isOrivonErrorLike } from '../errors.js'
import { mapIoError } from '../io-errors.js'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith } from './index.test-helpers.js'
import { LIMITS } from '../../contracts/index.js'
import type { Broker } from '../broker-contracts.js'
import type { DirectoryEntry, OrivonError } from '../../contracts/index.js'

// The listing of the files folder and its kinds, `rmdir` and `utimes`, against the real node adapter on a temp
// directory: the system's own answers are what each rule turns into the contract's, so a stub would test the stub.

const posixOnly = process.platform === 'win32' ? it.skip : it

async function realBroker (picked?: string, wrap: (fs: ReturnType<typeof nodeFs>) => ReturnType<typeof nodeFs> = (fs) => fs): Promise<{ broker: Broker, root: string, outside: string }> {
  const userData = await mkdtemp(join(tmpdir(), 'orivon-fs-entries-'))
  const fs = wrap(nodeFs(userData))
  const broker = createBroker(baseDeps({ fs, ...(picked === undefined ? {} : { pickPath: async () => ({ canceled: false, paths: [picked] }) }) }))
  await broker.registerApp(APP, manifestWith({ fs: {} }))
  await broker.grant(APP, 'fs', [])
  const outside = await mkdtemp(join(tmpdir(), 'orivon-fs-outside-'))
  await writeFile(join(outside, 'secret'), 'x')
  return { broker, root: fs.rootFor(APP), outside }
}

function thrown (run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    // The blocking calls throw a disk failure raw, for `transport/sync-fs.ts` to map as it is mapped here.
    return mapIoError(error, 'fs')
  }
  return undefined
}

function codes (error: unknown): { code: string, platformCode?: string | undefined } {
  if (!isOrivonErrorLike(error)) throw new Error(`not an OrivonError: ${String(error)}`)
  const { code, platformCode } = error as OrivonError
  return platformCode === undefined ? { code } : { code, platformCode }
}

const byName = (entries: readonly DirectoryEntry[]): Record<string, string> =>
  Object.fromEntries(entries.map((e) => [e.name, e.isFile ? 'file' : e.isDirectory ? 'dir' : 'neither']))

describe("the files folder itself: '.' lists and stats, nothing else", () => {
  it('lists an empty folder and then what is in it, under either spelling', async () => {
    const { broker } = await realBroker()
    expect(await broker.fs.readdir(APP, '.')).toEqual([])
    await broker.fs.writeFile(APP, 'a', new Uint8Array(1))
    await broker.fs.mkdir(APP, 'd')
    expect([...await broker.fs.readdir(APP, '.')].sort()).toEqual(['a', 'd'])
    expect([...await broker.fs.readdir(APP, './')].sort()).toEqual(['a', 'd'])
    expect((await broker.fs.stat(APP, '.')).isDirectory).toBe(true)
    expect([...broker.fs.sync.readdir(APP, '.')].sort()).toEqual(['a', 'd'])
    expect(broker.fs.sync.stat(APP, '.').isDirectory).toBe(true)
  })

  it("keeps '' and '/' refused, and refuses every write of '.'", async () => {
    const { broker } = await realBroker()
    await broker.fs.writeFile(APP, 'a', new Uint8Array(1))
    for (const path of ['', '/', '..']) {
      expect(codes(await rejection(broker.fs.readdir(APP, path)))).toEqual({ code: 'denied' })
    }
    for (const run of [
      async () => { await broker.fs.writeFile(APP, '.', new Uint8Array()) },
      async () => { await broker.fs.mkdir(APP, '.', { recursive: true }) },
      async () => { await broker.fs.rm(APP, '.', { recursive: true }) },
      async () => { await broker.fs.rmdir(APP, '.') },
      async () => { await broker.fs.rename(APP, '.', 'b') },
      async () => { await broker.fs.rename(APP, 'a', '.') },
      async () => { await broker.fs.open(APP, '.', 'r') },
      async () => { await broker.fs.utimes(APP, '.', { mtimeMs: 1 }) }
    ]) {
      expect(codes(await rejection(run()))).toEqual({ code: 'denied' })
    }
    expect(await broker.fs.readdir(APP, '.')).toEqual(['a'])
  })
})

describe('readdir with kinds', () => {
  posixOnly('says what stat would of each link and pipe, and nothing about the outside', async () => {
    const { broker, root, outside } = await realBroker()
    await broker.fs.writeFile(APP, 'f', new Uint8Array(1))
    await broker.fs.mkdir(APP, 'd')
    await symlink(join(root, 'f'), join(root, 'to-file'))
    await symlink('d', join(root, 'to-dir'))
    await symlink(join(outside, 'secret'), join(root, 'out-file'))
    await symlink(outside, join(root, 'out-dir'))
    await symlink(join(outside, 'not-there'), join(root, 'out-nothing'))
    await symlink('not-there', join(root, 'nothing'))
    execFileSync('mkfifo', [join(root, 'p')])
    const expected = {
      f: 'file', d: 'dir', 'to-file': 'file', 'to-dir': 'dir', 'out-file': 'neither', 'out-dir': 'neither', 'out-nothing': 'neither', nothing: 'neither', p: 'neither'
    }
    expect(byName(await broker.fs.readdirKinds(APP, '.'))).toEqual(expected)
    expect(byName(broker.fs.sync.readdirKinds(APP, '.'))).toEqual(expected)
    // The same answer `stat` gives: outside is refused, not described.
    expect(codes(await rejection(broker.fs.stat(APP, 'out-file')))).toEqual({ code: 'denied' })
  })

  it('lists a folder below the root, and a name that is not there is notFound', async () => {
    const { broker } = await realBroker()
    await broker.fs.mkdir(APP, 'd/e', { recursive: true })
    expect(await broker.fs.readdirKinds(APP, 'd')).toEqual([{ name: 'e', isFile: false, isDirectory: true }])
    expect(codes(await rejection(broker.fs.readdirKinds(APP, 'none')))).toEqual({ code: 'notFound', platformCode: 'ENOENT' })
  })

  posixOnly('works on a picked folder, rooted there, with its links judged against it', async () => {
    // Under the working directory: a temporary directory can be under /dev, which the picker refuses.
    const folder = await mkdtemp(join(process.cwd(), '.tmp-picked-'))
    onTestFinished(async () => { await rm(folder, { recursive: true, force: true }) })
    const { broker, outside } = await realBroker(folder)
    await mkdir(join(folder, 'sub'))
    await writeFile(join(folder, 'sub', 'f'), 'x')
    await symlink('f', join(folder, 'sub', 'in'))
    await symlink(outside, join(folder, 'sub', 'out'))
    const dir = await broker.fs.userSelected(APP, { directory: true })
    expect(byName(await dir!.readdir(undefined, { kinds: true }))).toEqual({ sub: 'dir' })
    expect(byName(await dir!.readdir('.', { kinds: true }))).toEqual({ sub: 'dir' })
    expect(byName(await dir!.readdir('sub', { kinds: true }))).toEqual({ f: 'file', in: 'file', out: 'neither' })
    expect(await dir!.readdir('.')).toEqual(['sub'])
    await dir!.mkdir('empty')
    await dir!.rmdir('empty')
    expect(codes(await rejection(dir!.rmdir('sub')))).toEqual({ code: 'exists', platformCode: 'ENOTEMPTY' })
    expect(codes(await rejection(dir!.rmdir('.')))).toEqual({ code: 'denied' })
    expect(codes(await rejection(dir!.rmdir('../x')))).toEqual({ code: 'denied' })
  })
})

describe('rmdir', () => {
  it('removes an empty folder, and tells a full one, a file and nothing apart, on both paths', async () => {
    const { broker } = await realBroker()
    await broker.fs.mkdir(APP, 'd/e', { recursive: true })
    await broker.fs.writeFile(APP, 'f', new Uint8Array(1))
    const cases = [
      ['d', { code: 'exists', platformCode: 'ENOTEMPTY' }],
      ['f', { code: 'invalid', platformCode: 'ENOTDIR' }],
      ['none', { code: 'notFound', platformCode: 'ENOENT' }],
      ['../d', { code: 'denied' }]
    ] as const
    for (const [path, expected] of cases) {
      expect(codes(await rejection(broker.fs.rmdir(APP, path)))).toEqual(expected)
      expect(codes(thrown(() => { broker.fs.sync.rmdir(APP, path) }))).toEqual(expected)
    }
    await broker.fs.rmdir(APP, 'd/e')
    broker.fs.sync.rmdir(APP, 'd')
    expect(await broker.fs.readdir(APP, '.')).toEqual(['f'])
  })

  posixOnly('refuses a link to a folder as not a folder, and one that leads outside as denied', async () => {
    const { broker, root, outside } = await realBroker()
    await broker.fs.mkdir(APP, 'd')
    await symlink('d', join(root, 'in'))
    await symlink(outside, join(root, 'out'))
    expect(codes(await rejection(broker.fs.rmdir(APP, 'in')))).toEqual({ code: 'invalid', platformCode: 'ENOTDIR' })
    expect(codes(await rejection(broker.fs.rmdir(APP, 'out')))).toEqual({ code: 'denied' })
  })
})

describe('utimes', () => {
  const WHEN = 1_234_567_890_123
  const EARLIER = 1_000_000_000_000

  it('sets the modification date stat answers, leaves the one not given, and a later write moves it on', async () => {
    const { broker, root } = await realBroker()
    await broker.fs.writeFile(APP, 'f', new Uint8Array(1))
    await broker.fs.utimes(APP, 'f', { atimeMs: EARLIER, mtimeMs: WHEN })
    expect((await broker.fs.stat(APP, 'f')).mtimeMs).toBeCloseTo(WHEN, 0)
    await broker.fs.utimes(APP, 'f', { atimeMs: EARLIER })
    expect((await broker.fs.stat(APP, 'f')).mtimeMs).toBeCloseTo(WHEN, 0)
    broker.fs.sync.utimes(APP, 'f', { mtimeMs: EARLIER })
    const { stat } = await import('node:fs/promises')
    expect((await stat(join(root, 'f'))).atimeMs).toBeCloseTo(EARLIER, 0)
    expect((await broker.fs.stat(APP, 'f')).mtimeMs).toBeCloseTo(EARLIER, 0)
    await broker.fs.writeFile(APP, 'f', new Uint8Array(2))
    expect((await broker.fs.stat(APP, 'f')).mtimeMs).toBeGreaterThan(WHEN)
  })

  it('works on a folder, and takes 0 and the latest date the contract names', async () => {
    const { broker } = await realBroker()
    await broker.fs.mkdir(APP, 'd')
    for (const mtimeMs of [0, WHEN]) {
      await broker.fs.utimes(APP, 'd', { mtimeMs })
      expect((await broker.fs.stat(APP, 'd')).mtimeMs).toBeCloseTo(mtimeMs, 0)
    }
    await broker.fs.utimes(APP, 'd', { mtimeMs: LIMITS.maxFileTimeMs })
    expect((await broker.fs.stat(APP, 'd')).mtimeMs).toBeGreaterThan(WHEN)
  })

  it('keeps a date before 1970 that the file already had', async () => {
    const { broker, root } = await realBroker()
    await broker.fs.writeFile(APP, 'f', new Uint8Array(1))
    await utimes(join(root, 'f'), new Date(-86_400_000), new Date(-86_400_000))
    await broker.fs.utimes(APP, 'f', { atimeMs: WHEN })
    expect((await broker.fs.stat(APP, 'f')).mtimeMs).toBeCloseTo(-86_400_000, 0)
  })

  it('refuses what is not a date and changes nothing', async () => {
    const { broker } = await realBroker()
    await broker.fs.writeFile(APP, 'f', new Uint8Array(1))
    await broker.fs.utimes(APP, 'f', { mtimeMs: WHEN })
    for (const bad of [{}, { mtimeMs: NaN }, { mtimeMs: Infinity }, { mtimeMs: -1 }, { mtimeMs: LIMITS.maxFileTimeMs + 1 }, { atimeMs: WHEN, mtimeMs: -5 }]) {
      expect(codes(await rejection(broker.fs.utimes(APP, 'f', bad)))).toEqual({ code: 'invalid' })
      expect(codes(thrown(() => { broker.fs.sync.utimes(APP, 'f', bad) }))).toEqual({ code: 'invalid' })
    }
    expect((await broker.fs.stat(APP, 'f')).mtimeMs).toBeCloseTo(WHEN, 0)
    expect(codes(await rejection(broker.fs.utimes(APP, 'none', { mtimeMs: WHEN })))).toEqual({ code: 'notFound', platformCode: 'ENOENT' })
  })

  posixOnly('never follows a link outside the folder', async () => {
    const { broker, root, outside } = await realBroker()
    const target = join(outside, 'secret')
    await utimes(target, new Date(EARLIER), new Date(EARLIER))
    await symlink(target, join(root, 'out'))
    await symlink(outside, join(root, 'dir'))
    for (const path of ['out', 'dir/secret', '../x']) {
      expect(codes(await rejection(broker.fs.utimes(APP, path, { mtimeMs: WHEN })))).toEqual({ code: 'denied' })
    }
    const { stat } = await import('node:fs/promises')
    expect((await stat(target)).mtimeMs).toBe(EARLIER)
    expect(await readFile(target, 'utf8')).toBe('x')
  })
})

describe('chmod', () => {
  const diskMode = async (path: string): Promise<number> => (await (await import('node:fs/promises')).stat(path)).mode & 0o7777

  posixOnly('sets the permission bits on the disk, and stat answers them on the asynchronous and blocking calls', async () => {
    const { broker, root } = await realBroker()
    await broker.fs.writeFile(APP, 'f', new Uint8Array(1))
    await broker.fs.mkdir(APP, 'd')
    await broker.fs.chmod(APP, 'f', 0o755)
    broker.fs.sync.chmod(APP, 'd', 0o750)
    expect([await diskMode(join(root, 'f')), await diskMode(join(root, 'd'))]).toEqual([0o755, 0o750])
    expect((await broker.fs.stat(APP, 'f')).mode).toBe(0o755)
    expect(broker.fs.sync.stat(APP, 'd').mode).toBe(0o750)
    const open = await broker.fs.open(APP, 'f', 'r')
    expect((await open.stat()).mode).toBe(0o755)
    await open.close()
  })

  posixOnly('keeps the mode through a write over the file and a rename', async () => {
    const { broker } = await realBroker()
    await broker.fs.writeFile(APP, 'f', new Uint8Array(1))
    await broker.fs.chmod(APP, 'f', 0o700)
    await broker.fs.writeFile(APP, 'f', new Uint8Array(2))
    await broker.fs.rename(APP, 'f', 'g')
    expect((await broker.fs.stat(APP, 'g')).mode).toBe(0o700)
  })

  posixOnly("refuses a mode that would take the owner's access away, a special bit and a number that is no mode", async () => {
    const { broker, root } = await realBroker()
    await broker.fs.writeFile(APP, 'f', new Uint8Array(1))
    await broker.fs.mkdir(APP, 'd')
    await broker.fs.chmod(APP, 'f', 0o600)
    await broker.fs.chmod(APP, 'd', 0o700)
    const bad: Array<[string, number]> = [
      ['f', 0o444], ['f', 0o200], ['f', 0o000], ['f', 0o4755], ['f', 0o2755], ['f', 0o1755], ['f', -1], ['f', 1.5], ['f', Number.NaN],
      ['d', 0o600], ['d', 0o500], ['d', 0o1777]
    ]
    for (const [path, mode] of bad) {
      expect(codes(await rejection(broker.fs.chmod(APP, path, mode)))).toEqual({ code: 'invalid' })
      expect(codes(thrown(() => { broker.fs.sync.chmod(APP, path, mode) }))).toEqual({ code: 'invalid' })
    }
    expect([await diskMode(join(root, 'f')), await diskMode(join(root, 'd'))]).toEqual([0o600, 0o700])
    expect(codes(await rejection(broker.fs.chmod(APP, 'none', 0o600)))).toEqual({ code: 'notFound', platformCode: 'ENOENT' })
    expect(codes(await rejection(broker.fs.chmod(APP, '.', 0o700)))).toEqual({ code: 'denied' })
  })

  // Another call of the app renames between the browser learning what the path is and changing its mode. The mode has
  // to land on what was checked: a folder left at 0o600 cannot be listed, counted or removed.
  for (const [form, run] of [
    ['asynchronous', async (broker: Broker) => { await broker.fs.chmod(APP, 'f', 0o600) }],
    ['blocking', async (broker: Broker) => { broker.fs.sync.chmod(APP, 'f', 0o600) }]
  ] as const) {
    posixOnly(`applies the mode to what it checked, ${form}, when the path changes hands in between`, async () => {
      let root = ''
      let swapped = false
      const swap = (): void => {
        if (swapped || root === '') return
        swapped = true
        renameSync(join(root, 'f'), join(root, 'g'))
        renameSync(join(root, 'd'), join(root, 'f'))
      }
      const made = await realBroker(undefined, (fs) => ({
        ...fs,
        stat: async (path) => { const info = await fs.stat(path); swap(); return info },
        chmod: async (path, mode, check) => { await fs.chmod(path, mode, (directory) => { check(directory); swap() }) },
        sync: {
          ...fs.sync!,
          stat: (path) => { const info = fs.sync!.stat(path); swap(); return info },
          chmod: (path, mode, check) => { fs.sync!.chmod(path, mode, (directory) => { check(directory); swap() }) }
        }
      }))
      await made.broker.fs.writeFile(APP, 'f', new Uint8Array(1))
      await made.broker.fs.mkdir(APP, 'd')
      await made.broker.fs.chmod(APP, 'd', 0o700)
      root = made.root
      await run(made.broker)
      expect(swapped).toBe(true)
      expect([await diskMode(join(made.root, 'f')), await diskMode(join(made.root, 'g'))]).toEqual([0o700, 0o600])
    })
  }

  posixOnly('never follows a link outside the folder', async () => {
    const { broker, root, outside } = await realBroker()
    const target = join(outside, 'secret')
    const before = await diskMode(target)
    await symlink(target, join(root, 'out'))
    await symlink(outside, join(root, 'dir'))
    for (const path of ['out', 'dir/secret', '../x']) {
      expect(codes(await rejection(broker.fs.chmod(APP, path, 0o700)))).toEqual({ code: 'denied' })
    }
    expect(await diskMode(target)).toBe(before)
  })

  it("answers a folder's mode on Windows as one it takes back, and every other as the system has it", () => {
    const stats = (mode: number, directory: boolean): Parameters<typeof modeOf>[0] => ({ mode, isDirectory: () => directory })
    const folder = modeOf(stats(0o40666, true), 'win32')
    expect(folder).toBe(0o777)
    expect(() => { assertFileMode(folder, true) }).not.toThrow()
    expect([modeOf(stats(0o100666, false), 'win32'), modeOf(stats(0o100444, false), 'win32'), modeOf(stats(0o40750, true), 'linux')]).toEqual([0o666, 0o444, 0o750])
  })

  it('says no mode for what the person picked, a folder or a file', async () => {
    const picked = await mkdtemp(join(process.cwd(), '.tmp-picked-'))
    onTestFinished(async () => { await rm(picked, { recursive: true, force: true }) })
    await writeFile(join(picked, 'f'), 'x')
    const folder = await realBroker(picked)
    const dir = await folder.broker.fs.userSelected(APP, { directory: true })
    expect(await dir!.stat('f')).not.toHaveProperty('mode')
    const inside = await dir!.open('f', 'r')
    expect(await inside.stat()).not.toHaveProperty('mode')
    await inside.close()
    expect(dir).not.toHaveProperty('chmod')
    const single = await realBroker(join(picked, 'f'))
    const [file] = await single.broker.fs.userSelected(APP)
    expect(await file!.stat()).not.toHaveProperty('mode')
  })
})
