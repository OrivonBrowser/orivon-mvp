// The count of an origin's bytes follows what is on the disk when calls overlap, when a file is removed while open, when
// two paths name one file, and when the broker forgets the origin. And a blocking call takes on only what it counted.

import { existsSync, linkSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createBroker } from '../index.js'
import { nodeFs } from '../adapters/node-fs-adapter.js'
import { SYNC_LIST_ENTRY_LIMIT } from '../capabilities/fs-entries.js'
import { APP, baseDeps, manifestWith } from './index.test-helpers.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

async function setUp (change: (fs: CreateBrokerOptions['fs']) => CreateBrokerOptions['fs'] = (fs) => fs): Promise<{ broker: Broker, root: string, holds: (used: number) => Promise<void> }> {
  const userData = mkdtempSync(join(tmpdir(), 'orivon-overlap-'))
  dirs.push(userData)
  const fs = change(nodeFs(userData))
  const broker = createBroker(baseDeps({ fs }))
  const register = async (): Promise<void> => {
    await broker.registerApp(APP, manifestWith({ fs: { quotaBytes: 1000 } }))
    await broker.grant(APP, 'fs', [])
  }
  await register()
  /** The count is `used`: a file of the rest of the quota fits, and one byte more does not. */
  const holds = async (used: number): Promise<void> => {
    await expect(broker.fs.writeFile(APP, 'probe', new Uint8Array(1001 - used))).rejects.toMatchObject({ code: 'limit' })
    await broker.fs.writeFile(APP, 'probe', new Uint8Array(1000 - used))
    await broker.fs.rm(APP, 'probe')
  }
  return { broker, root: fs.rootFor(APP), holds }
}

const bytes = (n: number): Uint8Array => new Uint8Array(n)

describe('calls that overlap', () => {
  it('give the bytes of a file back once when two shrink it', async () => {
    const { broker, holds } = await setUp()
    await broker.fs.writeFile(APP, 'keep', bytes(300))
    await broker.fs.writeFile(APP, 'a', bytes(600))
    await Promise.all([broker.fs.writeFile(APP, 'a', bytes(0)), broker.fs.writeFile(APP, 'a', bytes(0))])
    await holds(300)
  })

  it('give the bytes of a file back once when two truncating opens, or one and a save, meet', async () => {
    const { broker, holds } = await setUp()
    await broker.fs.writeFile(APP, 'keep', bytes(300))
    await broker.fs.writeFile(APP, 'a', bytes(600))
    const opened = await Promise.all([broker.fs.open(APP, 'a', 'w'), broker.fs.open(APP, 'a', 'w+')])
    await Promise.all(opened.map(async (handle) => { await handle.close() }))
    await holds(300)
    await broker.fs.writeFile(APP, 'a', bytes(600))
    const [handle] = await Promise.all([broker.fs.open(APP, 'a', 'w'), broker.fs.writeFile(APP, 'a', bytes(0))])
    await handle.close()
    await holds(300)
  })

  it('give a picked folder\'s bytes back once when two truncating saves meet', async () => {
    const picked = mkdtempSync(join(tmpdir(), 'orivon-picked-'))
    dirs.push(picked)
    const userData = mkdtempSync(join(tmpdir(), 'orivon-overlap-'))
    dirs.push(userData)
    const broker = createBroker(baseDeps({ fs: nodeFs(userData), pickPath: async () => ({ canceled: false, paths: [picked] }) }))
    await broker.registerApp(APP, manifestWith({ fs: { quotaBytes: 1000 } }))
    await broker.grant(APP, 'fs', [])
    const folder = await broker.fs.userSelected(APP, { directory: true })
    if (folder === null) throw new Error('no folder')
    await broker.fs.writeFile(APP, 'keep', bytes(300))
    await folder.writeFile('a', bytes(600))
    const opened = await Promise.all([folder.open('a', 'w'), folder.open('a', 'w')])
    await Promise.all(opened.map(async (handle) => { await handle.close() }))
    await expect(broker.fs.writeFile(APP, 'probe', bytes(701))).rejects.toMatchObject({ code: 'limit' })
    await broker.fs.writeFile(APP, 'probe', bytes(700))
  })

  it('count a positional write that meets a truncate of the same file', async () => {
    const { broker, root, holds } = await setUp()
    await broker.fs.writeFile(APP, 'a', bytes(600))
    const one = await broker.fs.open(APP, 'a', 'r+')
    const two = await broker.fs.open(APP, 'a', 'r+')
    await Promise.all([one.truncate(0), two.write({ position: 0, data: bytes(600) })])
    await holds(statSync(join(root, 'a')).size)
  })
})

describe('a file removed or replaced while open', () => {
  for (const [name, gone] of [
    ['removed', async (broker: Broker) => { await broker.fs.rm(APP, 'a') }],
    ['replaced by a rename', async (broker: Broker) => { await broker.fs.writeFile(APP, 'b', bytes(0)); await broker.fs.rename(APP, 'b', 'a') }],
    ['removed by the blocking call', async (broker: Broker) => { broker.fs.sync.rm(APP, 'a') }]
  ] as const) {
    // Windows does not report a removed file that is still open this way.
    it.skipIf(process.platform === 'win32')(`keeps its bytes counted until it is closed: ${name}`, async () => {
      const { broker, holds } = await setUp()
      await broker.fs.writeFile(APP, 'a', bytes(600))
      const first = await broker.fs.open(APP, 'a', 'r')
      const second = await broker.fs.open(APP, 'a', 'r')
      await gone(broker)
      await holds(600)
      await first.close()
      await holds(600)
      await second.close()
      await holds(0)
    })
  }
})

describe('a rename between two names of one file', () => {
  // Two links stand for two spellings of one name where the system reads letter case as one.
  it('gives nothing back', async () => {
    const { broker, root, holds } = await setUp()
    await broker.fs.writeFile(APP, 'a', bytes(600))
    linkSync(join(root, 'a'), join(root, 'A2'))
    await broker.fs.rename(APP, 'a', 'A2')
    broker.fs.sync.rename(APP, 'a', 'A2')
    await holds(600)
  })
})

describe('an origin that was forgotten and comes back', () => {
  it('has what it left on the disk counted again', async () => {
    const { broker, holds } = await setUp()
    await broker.fs.writeFile(APP, 'a', bytes(600))
    await broker.forgetOrigin(APP)
    await broker.registerApp(APP, manifestWith({ fs: { quotaBytes: 1000 } }))
    await broker.grant(APP, 'fs', [])
    await holds(600)
  })
})

describe('a blocking call', () => {
  it('removes no tree it could not count', async () => {
    const tooLong = Object.assign(new Error('name too long'), { code: 'ENAMETOOLONG' })
    const { broker, root } = await setUp((fs) => ({ ...fs, sync: { ...fs.sync!, diskUsage: () => { throw tooLong } } }))
    mkdirSync(join(root, 'tree'))
    expect(() => broker.fs.sync.rm(APP, 'tree', { recursive: true })).toThrow(expect.objectContaining({ code: 'limit' }))
    expect(existsSync(join(root, 'tree'))).toBe(true)
  })

  it('lists no folder past its limit, and any folder under it', async () => {
    let over = true
    const { broker, root } = await setUp((fs) => ({ ...fs, sync: { ...fs.sync!, holdsMoreThan: (_path, max) => over && max === SYNC_LIST_ENTRY_LIMIT } }))
    writeFileSync(join(root, 'a'), '')
    expect(() => broker.fs.sync.readdir(APP, '.')).toThrow(expect.objectContaining({ code: 'limit' }))
    expect(() => broker.fs.sync.readdirKinds(APP, '.')).toThrow(expect.objectContaining({ code: 'limit' }))
    over = false
    expect(broker.fs.sync.readdir(APP, '.')).toEqual(['a'])
  })

  it('counts a folder\'s entries no further than it must', () => {
    const folder = mkdtempSync(join(tmpdir(), 'orivon-list-'))
    dirs.push(folder)
    for (const name of ['a', 'b', 'c']) writeFileSync(join(folder, name), '')
    const sync = nodeFs(folder).sync
    expect(sync?.holdsMoreThan?.(folder, 2)).toBe(true)
    expect(sync?.holdsMoreThan?.(folder, 3)).toBe(false)
  })
})
