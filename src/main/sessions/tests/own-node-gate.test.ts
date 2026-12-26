import { beforeEach, describe, expect, it, vi } from 'vitest'
import { interfaceAddresses, onOwnNodePlaceChanged, reachesOwnNode, requestsNodePort, setOwnNodePlace } from '../own-node-place.js'

interface Registered {
  readonly filter: { urls: string[] }
  readonly matches: (url: string) => boolean
  readonly run: (details: { url: string }, current: object) => Promise<object>
  readonly remove: ReturnType<typeof vi.fn>
}
const registered = vi.hoisted(() => ({ all: [] as Registered[] }))
const computer = vi.hoisted(() => ({ read: vi.fn<() => Record<string, Array<{ address: string }>>>() }))

vi.mock('electron', () => ({ app: { on: vi.fn() }, session: { defaultSession: {} } }))
vi.mock('node:os', () => ({ networkInterfaces: () => computer.read() }))
vi.mock('../../../loader/electron/serve.js', () => ({ forEachAppSession: vi.fn() }))
vi.mock('../web-request-owner.js', () => ({
  webRequestOwnerFor: () => ({
    onBeforeRequest: (_order: number, filter: { urls: string[] }, matches: Registered['matches'], run: Registered['run']) => {
      const remove = vi.fn()
      registered.all.push({ filter, matches, run, remove })
      return { remove }
    }
  })
}))

const LAN = { host: '192.168.1.20', port: 1633 }
const LOOPBACK = { host: '127.0.0.1', port: 1633 }
/** This computer's interfaces as a test double reads them: loopback, a home network address, a unique-local one and a link-local one. */
const HERE = ['127.0.0.1', '::1', '192.168.1.20', 'fd00::5', 'fe80::1c2d']
const ELSEWHERE = ['127.0.0.1', '::1', '10.0.0.7']

beforeEach(() => {
  registered.all.length = 0
  setOwnNodePlace(undefined)
  computer.read.mockReset()
  computer.read.mockReturnValue({ lo: [{ address: '127.0.0.1' }], eth0: [{ address: '192.168.1.20' }] })
})

describe('which requests reach a node on another machine of a home network', () => {
  it.each([
    'http://192.168.1.20:1633/health',
    'https://192.168.1.20:1633/',
    'ws://192.168.1.20:1633/',
    'http://[::ffff:c0a8:114]:1633/stamps',
    'http://[::ffff:192.168.1.20]:1633/',
    'http://0xc0a80114:1633/',
    'http://3232235796:1633/',
    'HTTP://192.168.1.20:1633/'
  ])('is true for %s', (url) => {
    expect(reachesOwnNode(url, LAN, ELSEWHERE)).toBe(true)
  })

  it.each([
    'http://192.168.1.20:1634/',
    'http://192.168.1.20/',
    'http://192.168.1.21:1633/',
    'http://127.0.0.1:1633/',
    'http://127.0.0.2:1633/',
    'http://localhost:1633/',
    'http://[::1]:1633/',
    'http://[::]:1633/',
    'http://0.0.0.0:1633/',
    'http://10.0.0.7:1633/',
    'https://example.com:1633/',
    'not a url',
    ''
  ])('is false for %s: only its own address is the node, whatever this computer holds', (url) => {
    expect(reachesOwnNode(url, LAN, ELSEWHERE)).toBe(false)
  })

  it('takes the scheme\'s own port when the address names none', () => {
    expect(reachesOwnNode('http://192.168.1.20/', { host: '192.168.1.20', port: 80 }, ELSEWHERE)).toBe(true)
    expect(reachesOwnNode('https://192.168.1.20/', { host: '192.168.1.20', port: 443 }, ELSEWHERE)).toBe(true)
    expect(reachesOwnNode('https://192.168.1.20/', { host: '192.168.1.20', port: 80 }, ELSEWHERE)).toBe(false)
  })

  it('matches an IPv6 address on any spelling of it', () => {
    const place = { host: '[fd00::5]', port: 1633 }
    expect(reachesOwnNode('http://[fd00::5]:1633/', place, ELSEWHERE)).toBe(true)
    expect(reachesOwnNode('http://[FD00:0:0:0:0:0:0:5]:1633/', place, ELSEWHERE)).toBe(true)
    expect(reachesOwnNode('http://[fd00::6]:1633/', place, ELSEWHERE)).toBe(false)
  })
})

describe('which requests reach a node on this computer', () => {
  it.each([
    'http://127.0.0.1:1633/',
    'http://localhost:1633/',
    'http://[::1]:1633/',
    'http://[::ffff:7f00:1]:1633/',
    'http://2130706433:1633/',
    'http://127.0.0.2:1633/health',
    'http://127.1.2.3:1633/',
    'http://127.255.255.254:1633/',
    'http://127.0.0.0:1633/',
    'https://127.0.0.2:1633/',
    'ws://127.0.0.2:1633/',
    'wss://127.0.0.2:1633/',
    'http://2130706434:1633/',
    'http://0x7f.2:1633/',
    'http://[::]:1633/',
    'http://[0:0:0:0:0:0:0:0]:1633/',
    'http://[::ffff:7f00:2]:1633/',
    'http://[::ffff:127.0.0.2]:1633/',
    'http://[::ffff:7fff:ffff]:1633/',
    'http://0.0.0.0:1633/',
    'http://localhost.:1633/',
    'http://LOCALHOST.:1633/',
    'http://sub.localhost:1633/',
    'http://sub.localhost.:1633/',
    'http://a.b.LOCALHOST:1633/'
  ])('is true for %s, whatever the node listens on', (url) => {
    expect(reachesOwnNode(url, LOOPBACK, HERE)).toBe(true)
    expect(reachesOwnNode(url, { host: 'localhost', port: 1633 }, HERE)).toBe(true)
  })

  it.each([
    'http://192.168.1.20:1633/',
    'https://192.168.1.20:1633/',
    'http://[::ffff:c0a8:114]:1633/',
    'http://[::ffff:192.168.1.20]:1633/',
    'http://3232235796:1633/',
    'http://[fd00::5]:1633/',
    'http://[FD00:0:0:0:0:0:0:5]:1633/',
    'http://[fe80::1c2d]:1633/'
  ])('is true for %s, an address of this computer\'s own interfaces', (url) => {
    expect(reachesOwnNode(url, LOOPBACK, HERE)).toBe(true)
  })

  it.each([
    'http://127.0.0.2:1634/',
    'http://127.0.0.2/',
    'https://127.0.0.2/',
    'http://[::]:1634/',
    'http://localhost.:1634/',
    'http://sub.localhost:80/',
    'http://192.168.1.20:1634/',
    'http://192.168.1.21:1633/',
    'http://10.0.0.7:1633/',
    'http://126.255.255.255:1633/',
    'http://128.0.0.1:1633/',
    'http://8.8.8.8:1633/',
    'http://example.com:1633/',
    'http://localhost.example.com:1633/',
    'http://notlocalhost:1633/',
    'http://[2001:db8::1]:1633/',
    'ftp://127.0.0.2:1633/',
    'file:///tmp/x',
    'not a url',
    ''
  ])('is false for %s: another port, scheme or machine', (url) => {
    expect(reachesOwnNode(url, LOOPBACK, HERE)).toBe(false)
  })

  it('takes the scheme\'s own port when the address names none', () => {
    const place = { host: '127.0.0.1', port: 80 }
    expect(reachesOwnNode('http://127.0.0.2/', place, HERE)).toBe(true)
    expect(reachesOwnNode('https://127.0.0.2/', place, HERE)).toBe(false)
  })

  it('also covers a node named by an address that is one of this computer\'s own, and any other', () => {
    for (const url of ['http://127.0.0.1:1633/', 'http://127.0.0.2:1633/', 'http://[::1]:1633/', 'http://[::]:1633/', 'http://localhost.:1633/', 'http://192.168.1.20:1633/', 'http://[::ffff:c0a8:114]:1633/', 'http://[fd00::5]:1633/']) {
      expect(reachesOwnNode(url, LAN, HERE)).toBe(true)
    }
    expect(reachesOwnNode('http://127.0.0.2:1634/', LAN, HERE)).toBe(false)
    expect(reachesOwnNode('http://192.168.1.21:1633/', LAN, HERE)).toBe(false)
  })

  it('covers a node named by a loopback address that is not 127.0.0.1', () => {
    const place = { host: '127.0.0.2', port: 1633 }
    expect(reachesOwnNode('http://127.0.0.1:1633/', place, HERE)).toBe(true)
    expect(reachesOwnNode('http://127.9.9.9:1633/', place, HERE)).toBe(true)
    expect(reachesOwnNode('http://192.168.1.20:1633/', place, HERE)).toBe(true)
    expect(reachesOwnNode('http://[::1]:1633/', { host: '[::1]', port: 1633 }, HERE)).toBe(true)
    expect(reachesOwnNode('http://127.0.0.2:1633/', { host: '[::1]', port: 1633 }, HERE)).toBe(true)
  })

  it('stays no wider than the interfaces it was told of', () => {
    expect(reachesOwnNode('http://192.168.1.20:1633/', LOOPBACK, ELSEWHERE)).toBe(false)
    expect(reachesOwnNode('http://10.0.0.7:1633/', LOOPBACK, ELSEWHERE)).toBe(true)
  })

  it('keeps the address of a node named by a LAN address, and the whole class beside it, when the interfaces cannot be read', () => {
    expect(reachesOwnNode('http://192.168.1.20:1633/', LAN, undefined)).toBe(true)
    expect(reachesOwnNode('http://127.0.0.1:1633/', LAN, undefined)).toBe(true)
    expect(reachesOwnNode('http://127.0.0.2:1633/', LAN, undefined)).toBe(true)
    expect(reachesOwnNode('http://[::]:1633/', LAN, undefined)).toBe(true)
    expect(reachesOwnNode('http://192.168.1.21:1633/', LAN, undefined)).toBe(false)
    expect(reachesOwnNode('http://127.0.0.2:1633/', LOOPBACK, undefined)).toBe(true)
    expect(reachesOwnNode('http://127.0.0.2:1634/', LAN, undefined)).toBe(false)
  })
})

describe('which addresses are this computer\'s', () => {
  it('lists every address of every interface, with no zone, and skips an interface that reports none', () => {
    expect(interfaceAddresses({ lo: [{ address: '127.0.0.1' }, { address: '::1' }], eth0: [{ address: '192.168.1.20' }, { address: 'fe80::1c2d%eth0' }], down: undefined, empty: [] }))
      .toEqual(['127.0.0.1', '::1', '192.168.1.20', 'fe80::1c2d'])
    expect(interfaceAddresses({})).toEqual([])
  })
})

describe('which requests are looked at, before the address is', () => {
  it.each([
    'http://127.0.0.2:1633/',
    'https://example.com:1633/',
    'ws://[::]:1633/',
    'wss://anything:1633/x?y#z',
    'http://192.168.1.99:1633/'
  ])('is true for %s: the node\'s port under a network scheme, on any host', (url) => {
    expect(requestsNodePort(url, LOOPBACK)).toBe(true)
  })

  it.each([
    'http://127.0.0.2:1634/',
    'http://127.0.0.2/',
    'https://example.com/',
    'ftp://127.0.0.2:1633/',
    'file:///tmp/x',
    'orivon://settings/',
    'not a url',
    ''
  ])('is false for %s', (url) => {
    expect(requestsNodePort(url, LOOPBACK)).toBe(false)
  })

  it('takes the scheme\'s own port when the address names none', () => {
    expect(requestsNodePort('http://anything/', { host: '127.0.0.1', port: 80 })).toBe(true)
    expect(requestsNodePort('https://anything/', { host: '127.0.0.1', port: 80 })).toBe(false)
    expect(requestsNodePort('https://anything/', { host: '127.0.0.1', port: 443 })).toBe(true)
  })
})

describe('the place of the node', () => {
  it('tells whoever listens when it changes', () => {
    const heard = vi.fn()
    onOwnNodePlaceChanged(heard)
    setOwnNodePlace(LAN)
    setOwnNodePlace(undefined)
    expect(heard).toHaveBeenCalledTimes(2)
  })
})

/** The gate and the place it reads, as modules loaded afresh, so the sessions another test covered are not covered again. */
/** A session that resolves no name. */
const quiet = (): never => ({ resolveProxy: async () => 'DIRECT', resolveHost: async () => ({ endpoints: [] }) }) as never

async function fresh (): Promise<{ install: (target: never) => void, place: typeof setOwnNodePlace }> {
  vi.resetModules()
  const gate = await import('../own-node-gate.js')
  const place = await import('../own-node-place.js')
  await gate.ownNodeGateSubsystem.beforeReady?.()
  return { install: gate.installOwnNodeGate, place: place.setOwnNodePlace }
}

const interfacesOf = (...addresses: string[]): Record<string, Array<{ address: string }>> => ({ eth0: addresses.map((address) => ({ address })) })

describe('the own node gate', () => {
  it('registers nothing while no node is named, and cancels a request to the node once one is', async () => {
    const { install, place } = await fresh()
    install(quiet())
    expect(registered.all).toHaveLength(0)
    place(LAN)
    expect(registered.all).toHaveLength(1)
    const { run } = registered.all[0]!
    expect(await run({ url: 'http://192.168.1.20:1633/bzz/x' }, { marker: 1 })).toEqual({ marker: 1, cancel: true })
    expect(await run({ url: 'http://192.168.1.20:8080/' }, { marker: 2 })).toEqual({ marker: 2 })
  })

  it('is looked at for every address, on the node\'s port alone: the filter takes every URL and the predicate takes the port first', async () => {
    const { install, place } = await fresh()
    place(LOOPBACK)
    install(quiet())
    const { filter, matches } = registered.all[0]!
    expect(filter.urls).toEqual(['<all_urls>'])
    expect(matches('http://127.0.0.2:1633/')).toBe(true)
    expect(matches('http://[::]:1633/')).toBe(true)
    expect(matches('https://example.com:1633/')).toBe(true)
    expect(matches('http://127.0.0.2:1634/')).toBe(false)
    expect(matches('http://127.0.0.1/')).toBe(false)
    expect(matches('orivon://settings/')).toBe(false)
    expect(computer.read).not.toHaveBeenCalled()
  })

  it('cancels a request to any address of the class on the node\'s port when the node listens on every interface, and no other', async () => {
    const { install, place } = await fresh()
    computer.read.mockReturnValue(interfacesOf('127.0.0.1', '192.168.1.20'))
    place(LOOPBACK)
    install(quiet())
    const { run } = registered.all[0]!
    for (const url of ['http://127.0.0.2:1633/bzz/x', 'http://127.1.2.3:1633/', 'http://[::]:1633/', 'http://[::ffff:7f00:2]:1633/', 'http://localhost.:1633/', 'http://sub.localhost:1633/', 'http://192.168.1.20:1633/', 'http://[::ffff:c0a8:114]:1633/', 'http://127.0.0.1:1633/']) {
      expect(await run({ url }, { marker: 1 }), url).toEqual({ marker: 1, cancel: true })
    }
    for (const url of ['http://127.0.0.2:1634/', 'http://[::]:8080/', 'http://localhost.:3000/', 'http://192.168.1.21:1633/', 'https://example.com:1633/']) {
      expect(await run({ url }, { marker: 2 }), url).toEqual({ marker: 2 })
    }
  })

  it('cancels a request to the address of this computer, and to the loopback class, when the node is named by that address', async () => {
    const { install, place } = await fresh()
    computer.read.mockReturnValue(interfacesOf('127.0.0.1', '192.168.1.20'))
    place(LAN)
    install(quiet())
    const { run } = registered.all[0]!
    for (const url of ['http://192.168.1.20:1633/', 'http://127.0.0.1:1633/', 'http://127.0.0.2:1633/', 'http://[::]:1633/', 'http://[::1]:1633/']) {
      expect(await run({ url }, {}), url).toEqual({ cancel: true })
    }
  })

  it('leaves the loopback class alone when the node is on another machine of the network', async () => {
    const { install, place } = await fresh()
    computer.read.mockReturnValue(interfacesOf('127.0.0.1', '10.0.0.7'))
    place(LAN)
    install(quiet())
    const { run } = registered.all[0]!
    expect(await run({ url: 'http://192.168.1.20:1633/' }, {})).toEqual({ cancel: true })
    for (const url of ['http://127.0.0.1:1633/', 'http://127.0.0.2:1633/', 'http://[::]:1633/', 'http://10.0.0.7:1633/']) {
      expect(await run({ url }, { marker: 1 }), url).toEqual({ marker: 1 })
    }
  })

  it('reads this computer\'s addresses at each decision, so an address it gains or loses is judged as it is then', async () => {
    const { install, place } = await fresh()
    computer.read.mockReturnValue(interfacesOf('127.0.0.1', '10.0.0.7'))
    place(LAN)
    install(quiet())
    const { run } = registered.all[0]!
    expect(await run({ url: 'http://127.0.0.2:1633/' }, { marker: 1 })).toEqual({ marker: 1 })
    computer.read.mockReturnValue(interfacesOf('127.0.0.1', '192.168.1.20'))
    expect(await run({ url: 'http://127.0.0.2:1633/' }, { marker: 2 })).toEqual({ marker: 2, cancel: true })
    computer.read.mockReturnValue(interfacesOf('127.0.0.1', '10.0.0.7'))
    expect(await run({ url: 'http://127.0.0.2:1633/' }, { marker: 3 })).toEqual({ marker: 3 })
  })

  it('judges on the side of doubt when the interfaces cannot be read, and says so once', async () => {
    const { install, place } = await fresh()
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    computer.read.mockImplementation(() => { throw new Error('uv_interface_addresses returned an error') })
    place(LAN)
    install(quiet())
    const { run } = registered.all[0]!
    expect(await run({ url: 'http://127.0.0.2:1633/' }, {})).toEqual({ cancel: true })
    expect(await run({ url: 'http://192.168.1.20:1633/' }, {})).toEqual({ cancel: true })
    expect(await run({ url: 'http://192.168.1.21:1633/' }, { marker: 1 })).toEqual({ marker: 1 })
    expect(said).toHaveBeenCalledTimes(1)
    expect(String(said.mock.calls[0]?.[0])).toMatch(/own-node-gate/)
    said.mockRestore()
  })

  it('takes the old registration back out and registers the new place, and takes it out when the node is forgotten', async () => {
    const { install, place } = await fresh()
    place(LAN)
    install(quiet())
    expect(registered.all).toHaveLength(1)
    place(LOOPBACK)
    expect(registered.all[0]!.remove).toHaveBeenCalledTimes(1)
    expect(registered.all).toHaveLength(2)
    expect(registered.all[1]!.matches('http://127.0.0.2:1633/')).toBe(true)
    place(undefined)
    expect(registered.all[1]!.remove).toHaveBeenCalledTimes(1)
    expect(registered.all).toHaveLength(2)
  })

  it('covers a session once, however often it is installed, and every session when the place changes', async () => {
    const { install, place } = await fresh()
    place(LAN)
    const target = quiet()
    install(target)
    install(target)
    expect(registered.all).toHaveLength(1)
    install(quiet())
    expect(registered.all).toHaveLength(2)
    place(LOOPBACK)
    expect(registered.all).toHaveLength(4)
  })
})

describe('a request for the node\'s port on a name', () => {
  /** A session whose resolver answers `names`, over `proxy`. */
  const sessionOf = (names: Record<string, string[]>, proxy = 'DIRECT') => ({
    resolveProxy: vi.fn(async () => proxy),
    resolveHost: vi.fn(async (name: string) => {
      const answers = names[name]
      if (answers === undefined) throw new Error('not found')
      return { endpoints: answers.map((address) => ({ address })) }
    })
  })

  it('is cancelled when the name leads to the node, to this computer or to one of its addresses, and passed when it leads elsewhere', async () => {
    const { install, place } = await fresh()
    computer.read.mockReturnValue(interfacesOf('127.0.0.1', '192.168.1.20'))
    place(LOOPBACK)
    const target = sessionOf({ 'here.example': ['127.0.0.1'], 'lan.example': ['192.168.1.20'], 'mixed.example': ['93.184.216.34', '::1'], 'far.example': ['93.184.216.34'] })
    install(target as never)
    const { run } = registered.all[0]!
    for (const name of ['here.example', 'lan.example', 'mixed.example']) expect(await run({ url: `http://${name}:1633/health` }, {}), name).toEqual({ cancel: true })
    for (const name of ['far.example', 'nowhere.example']) expect(await run({ url: `http://${name}:1633/health` }, { marker: 1 }), name).toEqual({ marker: 1 })
  })

  it('is not looked up here when a proxy or a tunnel carries it, and an address is never looked up', async () => {
    const { install, place } = await fresh()
    place(LAN)
    const tunnelled = sessionOf({ 'here.example': ['192.168.1.20'] }, 'SOCKS5 127.0.0.1:9050')
    install(tunnelled as never)
    expect(await registered.all[0]!.run({ url: 'http://here.example:1633/' }, { marker: 1 })).toEqual({ marker: 1 })
    expect(await registered.all[0]!.run({ url: 'http://93.184.216.34:1633/' }, { marker: 1 })).toEqual({ marker: 1 })
    expect(tunnelled.resolveHost).not.toHaveBeenCalled()
  })
})

describe('a request the own node gate cannot judge', () => {
  it('is cancelled and said, never passed as "no opinion"', async () => {
    const { install, place } = await fresh()
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    place(LAN)
    install(quiet())
    const { run } = registered.all[0]!
    const unreadable = { get url (): string { throw new Error('url unreadable') } }
    expect(await run(unreadable, { marker: 1 })).toEqual({ marker: 1, cancel: true })
    expect(said).toHaveBeenCalledTimes(1)
    said.mockRestore()
  })
})
