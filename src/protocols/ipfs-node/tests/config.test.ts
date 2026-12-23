import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DATABASE_FILE, DATABASE_STORE, LOCK_DIRECTORY, LOW_DISK_BYTES, nodeArguments, prepareDataDir, routingModeOf } from '../config.js'
import { IPFS_NODE } from '../kind.js'
import { routingOptions } from '../protocol.js'

let directory: string

beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'ipfs-node-config-')) })
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

describe('routingOptions', () => {
  it('asks a lookup service and the network together when the service is allowed, and the network alone when not', () => {
    expect(routingOptions(true)).toEqual({ routingMode: 'auto' })
    expect(routingOptions(false)).toEqual({ routingMode: 'light-dht' })
  })
})

describe('routingModeOf', () => {
  it('reads the two modes, and anything else as the one that tells no service anything', () => {
    expect(routingModeOf({ routingMode: 'auto' })).toBe('auto')
    expect(routingModeOf({ routingMode: 'light-dht' })).toBe('light-dht')
    expect(routingModeOf({ routingMode: 'delegated' })).toBe('light-dht')
    expect(routingModeOf({})).toBe('light-dht')
    expect(routingModeOf(undefined)).toBe('light-dht')
  })
})

describe('nodeArguments', () => {
  it('serves on loopback at the given port, online, with the chosen routing (the two lookup services only when allowed), one database in its data directory, and quiet logs', () => {
    expect(nodeArguments({ apiPort: 24_242, options: routingOptions(true) })).toEqual([
      'ipfs-node', '--addr', '127.0.0.1:24242', '--online', '--routing-mode', 'auto',
      '--delegated-router', 'https://delegated-ipfs.dev/routing/v1,https://cid.contact/routing/v1',
      '--db', '/data/blocks.db', '--trace-filter', 'warn'
    ])
    expect(nodeArguments({ apiPort: 24_242, options: routingOptions(false) })).toEqual([
      'ipfs-node', '--addr', '127.0.0.1:24242', '--online', '--routing-mode', 'light-dht', '--db', '/data/blocks.db', '--trace-filter', 'warn'
    ])
  })

  it.each([0, -1, 65_536, 1.5, Number.NaN])('refuses the port %s', (apiPort) => {
    expect(() => nodeArguments({ apiPort })).toThrow(RangeError)
  })
})

describe('prepareDataDir', () => {
  it('makes the data directory, once or again', async () => {
    const data = join(directory, 'profile', 'ipfs-node')
    await prepareDataDir(data)
    await prepareDataDir(data)
    expect((await stat(data)).isDirectory()).toBe(true)
  })

  it('takes away the lock a killed node left beside its database, and keeps the database', async () => {
    const data = join(directory, 'profile', 'ipfs-node')
    await mkdir(join(data, LOCK_DIRECTORY), { recursive: true })
    await writeFile(join(data, DATABASE_FILE), 'blocks')
    await prepareDataDir(data)
    await expect(stat(join(data, LOCK_DIRECTORY))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(join(data, DATABASE_FILE), 'utf8')).toBe('blocks')
  })
})

describe('the kind', () => {
  it('is named for its folder and manifest, and builds its arguments from the config it is handed', () => {
    expect(IPFS_NODE).toMatchObject({ name: 'ipfs-node', noun: 'IPFS node' })
    const config = { kind: 'ipfs-node', apiPort: 20_001, dataDir: '/d', componentDir: '/c', componentName: 'ipfs-node', files: [], options: routingOptions(true) }
    expect(IPFS_NODE.arguments(config)).toEqual(nodeArguments(config))
  })
})

describe('the database, when the node cannot open it', () => {
  // The lines the node prints as it ends, from a run over a database in each state.
  const said = (why: string): string[] => [`Error: sqlite: ${why}`, '', 'Caused by:', `    0: ${why}`]

  it.each(['database disk image is malformed', 'file is not a database'])('reads "%s" as damage no retry mends', (why) => {
    expect(DATABASE_STORE.failureOf(said(why))).toBe('damaged')
  })

  it.each(['unable to open database file', 'database is locked', 'disk I/O error', 'attempt to write a readonly database', 'database or disk is full'])('reads "%s" as a database that may be usable in a moment', (why) => {
    expect(DATABASE_STORE.failureOf(said(why))).toBe('unusable')
  })

  it('reads an end for any other reason as nothing to do with it', () => {
    expect(DATABASE_STORE.failureOf(['thread main panicked at src/main.rs', 'memory allocation failed'])).toBeUndefined()
  })

  it('keeps the database for this run unless the disk is nearly full', async () => {
    const free = await statfs(directory).then(({ bavail, bsize }) => bavail * bsize)
    expect(await DATABASE_STORE.unfit(directory) === undefined).toBe(free >= LOW_DISK_BYTES)
    expect(await DATABASE_STORE.unfit(join(directory, 'nothing'))).toBeUndefined()
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('does without the database at once in a folder that takes no new file', async () => {
    await chmod(directory, 0o500)
    expect(await DATABASE_STORE.unfit(directory)).toContain('takes no new file')
    await chmod(directory, 0o700)
  })

  it.skipIf(process.platform === 'win32')('is made writable again when it was left read-only', async () => {
    await writeFile(join(directory, DATABASE_FILE), 'blocks')
    await chmod(join(directory, DATABASE_FILE), 0o400)
    await prepareDataDir(directory)
    expect((await stat(join(directory, DATABASE_FILE))).mode & 0o200).toBe(0o200)
  })

  it('removes the database, its journals and its lock, and nothing else in the directory', async () => {
    for (const name of [DATABASE_FILE, `${DATABASE_FILE}-wal`, `${DATABASE_FILE}-journal`, 'extra-roots.pem']) await writeFile(join(directory, name), 'x')
    await mkdir(join(directory, LOCK_DIRECTORY))
    await DATABASE_STORE.remove(directory)
    expect(await readdir(directory)).toEqual(['extra-roots.pem'])
  })

  it('runs without a database by naming none', () => {
    const args = nodeArguments({ apiPort: 20_001, options: routingOptions(false) })
    expect(DATABASE_STORE.withoutStore(args)).toEqual(args.filter((arg, at) => arg !== '--db' && args[at - 1] !== '--db'))
    expect(DATABASE_STORE.withoutStore(args)).not.toContain('--db')
  })
})
