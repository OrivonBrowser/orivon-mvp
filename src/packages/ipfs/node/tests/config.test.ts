import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DATABASE_FILE, KEYS_FILE, KEYS_LOCK_DIRECTORY, KEY_SECRET, LOCK_DIRECTORY, PIN_CAP_BYTES, STORE_CAP_BYTES, keyedStartOf, nodeArguments, prepareDataDir, publishListenPort, publishPlanOf, routingModeOf, storelessArguments } from '../config.js'
import { featureOptions, publishPortOptions, routingOptions } from '../protocol.js'
import { keepAnnouncedOptions, relayOptions } from '../relay.js'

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
      'ipfs-node', '--addr', '127.0.0.1:24242', '--online', '--max-concurrent-requests', '108', '--request-queue-timeout-ms', '30000', '--routing-mode', 'auto',
      '--delegated-router', 'https://delegated-ipfs.dev/routing/v1,https://cid.contact/routing/v1',
      '--db', '/data/blocks.db', '--trace-filter', 'warn'
    ])
    expect(nodeArguments({ apiPort: 24_242, options: routingOptions(false) })).toEqual([
      'ipfs-node', '--addr', '127.0.0.1:24242', '--online', '--max-concurrent-requests', '108', '--request-queue-timeout-ms', '30000', '--routing-mode', 'light-dht', '--db', '/data/blocks.db', '--trace-filter', 'warn'
    ])
  })

  it('asks a node that has no store to keep nothing: no database, no keys, no publishing and no pins, with the same lookups', () => {
    const options = { ...routingOptions(true), ...featureOptions(['add', 'pin', 'publish', 'sealed-keys', 'punch']), ...publishPortOptions(50_000) }
    expect(nodeArguments({ apiPort: 24_242, options })).toEqual(expect.arrayContaining(['--publish', '--db', '--pin-cap-bytes', '--keys-in-memory']))
    expect(storelessArguments({ apiPort: 24_242, options })).toEqual([
      'ipfs-node', '--addr', '127.0.0.1:24242', '--online', '--max-concurrent-requests', '108', '--request-queue-timeout-ms', '30000', '--routing-mode', 'auto',
      '--delegated-router', 'https://delegated-ipfs.dev/routing/v1,https://cid.contact/routing/v1',
      '--trace-filter', 'warn'
    ])
  })

  it('passes the store size and the pin cap only when the node it starts advertises pinning, so a node without the flags never sees them', () => {
    const base = ['ipfs-node', '--addr', '127.0.0.1:24242', '--online', '--max-concurrent-requests', '108', '--request-queue-timeout-ms', '30000', '--routing-mode', 'light-dht']
    const tail = ['--db', '/data/blocks.db', '--trace-filter', 'warn']
    const pins = [...base, '--keep', '--store-cap-bytes', String(STORE_CAP_BYTES), '--pin-cap-bytes', String(PIN_CAP_BYTES), ...tail]
    expect(nodeArguments({ apiPort: 24_242, options: { ...routingOptions(false), ...featureOptions(['add', 'pin']) } })).toEqual(pins)
    expect(nodeArguments({ apiPort: 24_242, options: { ...routingOptions(false), ...featureOptions(['pin']) } })).toEqual(pins)
    expect(nodeArguments({ apiPort: 24_242, options: { ...routingOptions(false), ...featureOptions(['add']) } })).toEqual([...base, '--keep', ...tail])
    expect(nodeArguments({ apiPort: 24_242, options: { ...routingOptions(false), ...featureOptions(undefined) } })).toEqual([...base, ...tail])
    expect(nodeArguments({ apiPort: 24_242, options: routingOptions(false) })).toEqual([...base, ...tail])
  })

  it('passes --keep to a build that adds, pins or imports, since the node answers none of those routes without it', () => {
    for (const feature of ['add', 'pin', 'car']) expect(nodeArguments({ apiPort: 24_242, options: { ...routingOptions(false), ...featureOptions([feature]) } })).toContain('--keep')
    expect(nodeArguments({ apiPort: 24_242, options: { ...routingOptions(false), ...featureOptions(['sealed-keys', 'publish', 'punch']) } })).not.toContain('--keep')
  })

  it('sizes one site\'s pin cap as a share of the budget all sites\' pins draw on, so one site cannot take the whole of it', () => {
    // The node keeps half its store for pins, whatever the partition: the budget is STORE_CAP_BYTES / 2.
    expect(PIN_CAP_BYTES * 8).toBeLessThanOrEqual(STORE_CAP_BYTES / 2)
    expect(PIN_CAP_BYTES).toBeLessThan(STORE_CAP_BYTES / 2)
  })

  it('lets one site pin 512 MiB, and keeps room for seven more sites at that size before the shared pin budget is spent', () => {
    expect(PIN_CAP_BYTES).toBe(512 * 1024 * 1024)
    expect(STORE_CAP_BYTES / 2 / PIN_CAP_BYTES).toBeGreaterThanOrEqual(8)
  })

  it('starts the node with --publish and the person\'s relay only when the build can publish and the relay is an address, and otherwise as it always started', () => {
    const relay = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
    const can = { ...routingOptions(true), ...featureOptions(['add', 'pin', 'car', 'publish', 'sealed-keys']) }
    const args = nodeArguments({ apiPort: 24_242, options: { ...can, ...relayOptions(relay) } })
    expect(args.slice(args.indexOf('--publish'), args.indexOf('--publish') + 3)).toEqual(['--publish', '--relay', relay])
    // The relay is the node's own flag: it comes before the database and the log level, and never twice.
    expect(args.filter((argument) => argument === '--relay')).toHaveLength(1)
    expect(args.indexOf('--publish')).toBeLessThan(args.indexOf('--db'))
    // No relay set: the node starts without the flag, so it has no publishing routes and a page that asks is told so. It still keeps its keys, as every start of a build that seals them does.
    const noRelay = nodeArguments({ apiPort: 24_242, options: can })
    expect(noRelay).not.toContain('--publish')
    expect(noRelay.filter((argument) => argument !== '--keys-in-memory')).toEqual(nodeArguments({ apiPort: 24_242, options: { ...routingOptions(true), ...featureOptions(['add', 'pin', 'car']) } }))
    // A build that cannot publish would refuse the flag and not start at all.
    expect(nodeArguments({ apiPort: 24_242, options: { ...routingOptions(true), ...featureOptions(['add', 'pin', 'car']), ...relayOptions(relay) } })).not.toContain('--publish')
    // A value that is no address, put into the options by hand, never reaches the node, which would refuse to start on it.
    expect(nodeArguments({ apiPort: 24_242, options: { ...can, publishRelay: 'not an address' } })).not.toContain('--publish')
    expect(publishPlanOf({ ...can, ...relayOptions(relay) })).toEqual({ relay, port: undefined })
    expect(publishPlanOf(undefined)).toBeUndefined()
  })

  describe('the port a publishing node listens on', () => {
    const relay = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
    const can = { ...routingOptions(true), ...featureOptions(['add', 'pin', 'car', 'publish', 'sealed-keys']) }

    it('publishes with only a port, and no relay, the way a computer with a forwarded port does', () => {
      const args = nodeArguments({ apiPort: 24_242, options: { ...can, ...publishPortOptions(51_234) } })
      expect(args.slice(args.indexOf('--publish'), args.indexOf('--publish') + 3)).toEqual(['--publish', '--p2p-port', '51234'])
      expect(args).not.toContain('--relay')
      expect(publishListenPort({ options: { ...can, ...publishPortOptions(51_234) } })).toBe(51_234)
    })

    it('publishes with the port and a relay together, each once', () => {
      const args = nodeArguments({ apiPort: 24_242, options: { ...can, ...publishPortOptions(51_234), ...relayOptions(relay) } })
      expect(args.filter((argument) => argument === '--p2p-port')).toHaveLength(1)
      expect(args.slice(args.indexOf('--p2p-port'), args.indexOf('--p2p-port') + 2)).toEqual(['--p2p-port', '51234'])
      expect(args.slice(args.indexOf('--relay'), args.indexOf('--relay') + 2)).toEqual(['--relay', relay])
    })

    it('has no port, and so no way to be reached, when none is given: the node is started as a reader', () => {
      expect(publishListenPort({ options: can })).toBeUndefined()
      expect(nodeArguments({ apiPort: 24_242, options: can })).not.toContain('--p2p-port')
    })

    it('listens nowhere for a node that follows a tunnel, and publishes through its relay alone, or not at all', () => {
      const routed = { ...can, ...publishPortOptions(51_234) }
      expect(publishListenPort({ options: routed, routed: true })).toBeUndefined()
      expect(nodeArguments({ apiPort: 24_242, options: routed, routed: true })).not.toContain('--publish')
      const args = nodeArguments({ apiPort: 24_242, options: { ...routed, ...relayOptions(relay) }, routed: true })
      expect(args).toContain('--publish')
      expect(args).not.toContain('--p2p-port')
      expect(args).toContain('--relay')
    })

    it('never listens for a build that cannot publish or for a person who switched announcing off, whatever port is in the options', () => {
      expect(publishListenPort({ options: { ...routingOptions(true), ...featureOptions(['add', 'pin', 'car']), ...publishPortOptions(51_234) } })).toBeUndefined()
      expect(publishListenPort({ options: { ...can, ...publishPortOptions(51_234), ...keepAnnouncedOptions(false) } })).toBeUndefined()
    })

    it.each(['', '0', '80', '1023', '65536', '99999', '051234', '01234', '5123x', '-51234', '51234.5', ' 51234', '5'.repeat(30)])('refuses a port option that is not a port from 1024 to 65535: %j', (port) => {
      const options = { ...can, publishPort: port }
      expect(publishListenPort({ options })).toBeUndefined()
      expect(nodeArguments({ apiPort: 24_242, options })).not.toContain('--p2p-port')
      expect(nodeArguments({ apiPort: 24_242, options })).not.toContain('--publish')
    })

    it.each([1024, 51_234, 65_535])('takes the port %i', (port) => { expect(publishListenPort({ options: { ...can, ...publishPortOptions(port) } })).toBe(port) })
    it('states no option for no port', () => { expect(publishPortOptions(undefined)).toEqual({}) })
  })

  describe('the person\'s switch for keeping published sites announced', () => {
    const relay = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
    const can = { ...routingOptions(true), ...featureOptions(['add', 'pin', 'car', 'publish', 'sealed-keys']) }
    const kept = { value: 'ab'.repeat(24), kept: true }

    it('adds nothing to the options while it is on, so a node with a relay publishes as before', () => {
      expect(keepAnnouncedOptions(true)).toEqual({})
      const args = nodeArguments({ apiPort: 24_242, options: { ...can, ...relayOptions(relay), ...keepAnnouncedOptions(true) }, secret: kept })
      expect(args).toContain('--publish')
      expect(publishPlanOf({ ...can, ...relayOptions(relay), ...keepAnnouncedOptions(true) })?.relay).toBe(relay)
    })

    it('starts the node without --publish, the relay and any key argument while it is off, however the relay and the secret stand', () => {
      expect(keepAnnouncedOptions(false)).toEqual({ keepAnnounced: '0' })
      const options = { ...can, ...relayOptions(relay), ...publishPortOptions(51_234), ...keepAnnouncedOptions(false) }
      expect(publishPlanOf(options)).toBeUndefined()
      const args = nodeArguments({ apiPort: 24_242, options, secret: kept })
      for (const flag of ['--publish', '--relay', '--p2p-port', '--key-secret', '--keys-in-memory']) expect(args).not.toContain(flag)
      expect(args.join(' ')).not.toContain(kept.value)
      expect(args).toEqual(nodeArguments({ apiPort: 24_242, options: { ...can, ...keepAnnouncedOptions(false) } }))
      expect(keyedStartOf(options)).toBe(false)
    })
  })

  describe('a node that publishes keeps its keys sealed', () => {
    const relay = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
    const options = { ...routingOptions(false), ...featureOptions(['add', 'pin', 'car', 'publish', 'sealed-keys']), ...relayOptions(relay) }
    const kept = { value: 'ab'.repeat(24), kept: true } as const
    const keyArgumentsOf = (args: string[]): string[] => args.slice(args.indexOf('--publish') + 3, args.indexOf('--db'))
    /** The key argument of a start that does not publish: whatever stands between the cache's last flag and `--db`. */
    const keysOfPlainStart = (args: string[]): string[] => args.slice(args.indexOf('--pin-cap-bytes') + 2, args.indexOf('--db'))

    it('seals under the secret when the secret store holds it for later starts', () => {
      const args = nodeArguments({ apiPort: 24_242, options, secret: kept })
      expect(keyArgumentsOf(args)).toEqual(['--key-secret', kept.value])
      expect(args).not.toContain('--keys-in-memory')
    })

    it('keeps the keys in memory when the secret would live for this run only, because a file sealed under it could never be opened again', () => {
      const args = nodeArguments({ apiPort: 24_242, options, secret: { value: 'cd'.repeat(24), kept: false } })
      expect(keyArgumentsOf(args)).toEqual(['--keys-in-memory'])
      expect(args).not.toContain('--key-secret')
      expect(args.join(' ')).not.toContain('cd'.repeat(24))
    })

    it('keeps the keys in memory when no secret was handed over', () => {
      expect(keyArgumentsOf(nodeArguments({ apiPort: 24_242, options }))).toEqual(['--keys-in-memory'])
    })

    it.each(['', 'ab'.repeat(15), 'ab'.repeat(65), `${'ab'.repeat(24)}a`, 'AB'.repeat(24), 'zz'.repeat(24), `${'ab'.repeat(24)} --publish`])('keeps the keys in memory for a kept secret of a shape the node would refuse: %s', (value) => {
      expect(KEY_SECRET.test(value)).toBe(false)
      const args = nodeArguments({ apiPort: 24_242, options, secret: { value, kept: true } })
      expect(keyArgumentsOf(args)).toEqual(['--keys-in-memory'])
    })

    it.each(['ab'.repeat(16), 'ab'.repeat(24), 'ab'.repeat(64)])('takes the secret at the lengths the node accepts: %s', (value) => {
      expect(KEY_SECRET.test(value)).toBe(true)
      expect(keyArgumentsOf(nodeArguments({ apiPort: 24_242, options, secret: { value, kept: true } }))).toEqual(['--key-secret', value])
    })

    it('puts the secret in the arguments of this start and nowhere else: not in the options', () => {
      expect(JSON.stringify(options)).not.toContain(kept.value)
      const args = nodeArguments({ apiPort: 24_242, options, secret: kept })
      expect(args.filter((argument) => argument === kept.value)).toHaveLength(1)
      expect(args).not.toContain('--keys-in-memory')
    })

    describe('on every start, so that a key is made, listed and used before the person\'s first yes to publishing', () => {
      const plain = { ...routingOptions(false), ...featureOptions(['add', 'pin', 'car', 'publish', 'sealed-keys']) }

      it('gives a start that does not publish the same key argument a publishing start gets, and no --publish', () => {
        const args = nodeArguments({ apiPort: 24_242, options: plain, secret: kept })
        expect(args).not.toContain('--publish')
        expect(keysOfPlainStart(args)).toEqual(['--key-secret', kept.value])
        expect(keyedStartOf(plain)).toBe(true)
        expect(keyArgumentsOf(nodeArguments({ apiPort: 24_242, options, secret: kept }))).toEqual(keysOfPlainStart(args))
      })

      it('keeps the keys in memory for a start with no secret, a secret that lives for this run only and one of a shape the node would refuse', () => {
        expect(keysOfPlainStart(nodeArguments({ apiPort: 24_242, options: plain }))).toEqual(['--keys-in-memory'])
        expect(keysOfPlainStart(nodeArguments({ apiPort: 24_242, options: plain, secret: { value: 'cd'.repeat(24), kept: false } }))).toEqual(['--keys-in-memory'])
        expect(keysOfPlainStart(nodeArguments({ apiPort: 24_242, options: plain, secret: { value: 'ZZ', kept: true } }))).toEqual(['--keys-in-memory'])
        expect(nodeArguments({ apiPort: 24_242, options: plain, secret: { value: 'cd'.repeat(24), kept: false } }).join(' ')).not.toContain('cd'.repeat(24))
      })

      it('puts the key argument after the publishing ones and before the database, as it is for a publishing start', () => {
        const args = nodeArguments({ apiPort: 24_242, options, secret: kept })
        expect(args.indexOf('--key-secret')).toBeGreaterThan(args.indexOf('--relay'))
        expect(args.indexOf('--key-secret') + 2).toBe(args.indexOf('--db'))
      })

      it('gives it to a node that follows a tunnel too, which publishes through no port but keeps keys', () => {
        const args = nodeArguments({ apiPort: 24_242, options: { ...plain, ...publishPortOptions(51_234) }, routed: true, secret: kept })
        expect(args).not.toContain('--publish')
        expect(keysOfPlainStart(args)).toEqual(['--key-secret', kept.value])
      })

      it('gives it to a build that seals keys and cannot publish, and to none that does not say it seals them, whatever the relay and the secret', () => {
        expect(nodeArguments({ apiPort: 24_242, options: { ...routingOptions(false), ...featureOptions(['add', 'pin', 'car', 'sealed-keys']), ...relayOptions(relay) }, secret: kept })).toContain('--key-secret')
        for (const features of [['add', 'pin', 'car', 'publish'], ['add', 'pin', 'car'], []]) {
          const unsealed = { ...routingOptions(false), ...featureOptions(features), ...relayOptions(relay), ...publishPortOptions(51_234) }
          expect(publishPlanOf(unsealed)).toBeUndefined()
          expect(keyedStartOf(unsealed)).toBe(false)
          const args = nodeArguments({ apiPort: 24_242, options: unsealed, secret: kept })
          expect(args).not.toContain('--publish')
          expect(args).not.toContain('--key-secret')
          expect(args).not.toContain('--keys-in-memory')
        }
        expect(publishPlanOf(options)?.relay).toBe(relay)
      })
    })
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

  it('takes away the lock a killed node left beside its keys too, and keeps the keys and their journal', async () => {
    const data = join(directory, 'profile', 'ipfs-node')
    await mkdir(join(data, KEYS_LOCK_DIRECTORY), { recursive: true })
    await mkdir(join(data, LOCK_DIRECTORY), { recursive: true })
    await writeFile(join(data, KEYS_FILE), 'sealed')
    await writeFile(join(data, `${KEYS_FILE}-journal`), 'journal')
    await prepareDataDir(data)
    await expect(stat(join(data, KEYS_LOCK_DIRECTORY))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(join(data, LOCK_DIRECTORY))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(join(data, KEYS_FILE), 'utf8')).toBe('sealed')
    expect(await readFile(join(data, `${KEYS_FILE}-journal`), 'utf8')).toBe('journal')
  })
})
