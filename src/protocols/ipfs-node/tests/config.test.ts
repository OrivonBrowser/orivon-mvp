import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DATABASE_FILE, LOCK_DIRECTORY, PIN_CAP_BYTES, STORE_CAP_BYTES, nodeArguments, prepareDataDir, routingModeOf } from '../config.js'
import { IPFS_NODE } from '../kind.js'
import { featureOptions, routingOptions } from '../protocol.js'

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

  it('passes the store size and the pin cap only when the node it starts advertises pinning, so a node without the flags never sees them', () => {
    const base = ['ipfs-node', '--addr', '127.0.0.1:24242', '--online', '--routing-mode', 'light-dht']
    const tail = ['--db', '/data/blocks.db', '--trace-filter', 'warn']
    const pins = [...base, '--store-cap-bytes', String(STORE_CAP_BYTES), '--pin-cap-bytes', String(PIN_CAP_BYTES), ...tail]
    expect(nodeArguments({ apiPort: 24_242, options: { ...routingOptions(false), ...featureOptions(['add', 'pin']) } })).toEqual(pins)
    expect(nodeArguments({ apiPort: 24_242, options: { ...routingOptions(false), ...featureOptions(['pin']) } })).toEqual(pins)
    expect(nodeArguments({ apiPort: 24_242, options: { ...routingOptions(false), ...featureOptions(['add']) } })).toEqual([...base, ...tail])
    expect(nodeArguments({ apiPort: 24_242, options: { ...routingOptions(false), ...featureOptions(undefined) } })).toEqual([...base, ...tail])
    expect(nodeArguments({ apiPort: 24_242, options: routingOptions(false) })).toEqual([...base, ...tail])
  })

  it('sizes one site\'s pin cap as a share of the budget all sites\' pins draw on, so one site cannot take the whole of it', () => {
    // The node keeps half its store for pins, whatever the partition: the budget is STORE_CAP_BYTES / 2.
    expect(PIN_CAP_BYTES * 8).toBeLessThanOrEqual(STORE_CAP_BYTES / 2)
    expect(PIN_CAP_BYTES).toBeLessThan(STORE_CAP_BYTES / 2)
  })

  it('hands the features the manifest names on as one option, and none when it names none', () => {
    expect(featureOptions(['add', 'pin'])).toEqual({ features: 'add,pin' })
    expect(featureOptions([])).toEqual({})
    expect(featureOptions(undefined)).toEqual({})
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
