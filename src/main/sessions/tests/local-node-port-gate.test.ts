import { beforeEach, describe, expect, it, vi } from 'vitest'
import { chosenVerifierPorts, loopbackPort, nodePort, routePort } from '../../verifier/loopback-port.js'
import { reachesLocalNode, requestsHeldPort } from '../local-node-ports.js'

interface Registered {
  readonly filter: { urls: string[] }
  readonly matches: (url: string) => boolean
  readonly run: (details: { url: string }, current: object) => Promise<object>
}
const registered = vi.hoisted(() => ({ runs: [] as Registered[] }))

vi.mock('electron', () => ({ app: { on: vi.fn() }, session: { defaultSession: {} } }))
vi.mock('../../../loader/electron/serve.js', () => ({ forEachAppSession: vi.fn() }))
vi.mock('../web-request-owner.js', () => ({
  webRequestOwnerFor: () => ({
    onBeforeRequest: (_order: number, filter: Registered['filter'], matches: Registered['matches'], run: Registered['run']) => { registered.runs.push({ filter, matches, run }); return { remove: vi.fn() } }
  })
}))

beforeEach(() => {
  registered.runs.length = 0
})

const PORTS: ReadonlySet<number> = new Set([20_123, 20_456])

/** Every way a URL can name 127.0.0.1, where Orivon's own nodes listen, or 0.0.0.0, which reaches it, or `::1`, the other address of `localhost`. */
const REACHING = [
  '127.0.0.1', '127.1', '127.0.1', '0x7f.1', '0x7f000001', '0177.0.0.1', '2130706433', '017700000001', '127.0.0.1.',
  'localhost', 'LOCALHOST', 'localhost.', 'LOCALHOST.', 'node.localhost', 'a.b.localhost', 'sub.localhost.', 'SUB.Localhost.',
  '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[0:0:0:0:0:ffff:7f00:1]', '[0000:0000:0000:0000:0000:ffff:7f00:0001]',
  '0.0.0.0', '0', '0x0', '[::ffff:0.0.0.0]', '[::ffff:0:0]', '[0:0:0:0:0:ffff:0:0]',
  '[::1]', '[0:0:0:0:0:0:0:1]', '[0000:0000:0000:0000:0000:0000:0000:0001]'
]

/** Addresses no listener of Orivon's own nodes answers at: the rest of 127.0.0.0/8 and the unspecified IPv6 address, which are other listeners' to answer. */
const NOT_REACHING = ['127.0.0.2', '127.255.255.254', '[::]', '[::ffff:7f00:2]', '[::ffff:1:2]', '10.0.0.1', '[2001:db8::1]', 'example.com', 'localhost.example.com', 'notlocalhost', 'localhostx', 'sub.localhost.example', 'xlocalhost.com']

describe('reachesLocalNode', () => {
  it.each(REACHING.flatMap((host) => ['http', 'https', 'ws', 'wss'].map((scheme) => `${scheme}://${host}:20123/ipfs/bafy?format=raw`)))('is true for %s', (url) => {
    expect(reachesLocalNode(url, PORTS)).toBe(true)
  })

  it.each(['http://127.0.0.1:20456/', 'ws://[::ffff:0:0]:20456/health', 'http://user:pw@localhost.:20123/', 'http://localhost.:020123/', 'http://LOCALHOST.:20123/#frag', 'custom://LOCALHOST.:20123/'])('is true for the second port, the rest of a URL and a scheme whose host is not lowercased by the parser: %s', (url) => {
    expect(reachesLocalNode(url, PORTS)).toBe(true)
  })

  it.each(NOT_REACHING.map((host) => `http://${host}:20123/`))('is false for %s, which no listener of a node answers', (url) => {
    expect(reachesLocalNode(url, PORTS)).toBe(false)
  })

  it.each([
    'http://127.0.0.1:20124/',
    'http://127.0.0.1/',
    'https://127.0.0.1/',
    'http://localhost./',
    'http://localhost.:20124/',
    'http://[::ffff:0:0]:3000/',
    'https://ipfs.orbitor.dev/ipfs/bafy',
    'http://example.com:20123/',
    'not a url',
    ''
  ])('is false for %s', (url) => {
    expect(reachesLocalNode(url, PORTS)).toBe(false)
  })

  it('is false for everything while no node holds a port', () => {
    expect(reachesLocalNode('http://127.0.0.1:20123/', new Set())).toBe(false)
    expect(reachesLocalNode('http://[::ffff:0:0]:20123/', new Set())).toBe(false)
  })
})

describe('requestsHeldPort', () => {
  it.each([
    'http://127.0.0.1:20123/',
    'https://example.com:20456/',
    'ws://[::1]:20123/',
    'http://anything.example:20123/x',
    'foo://localhost:20123/'
  ])('is true for %s, whatever the host: the host is the gate\'s to judge', (url) => {
    expect(requestsHeldPort(url, PORTS)).toBe(true)
  })

  it.each([
    'http://127.0.0.1:20124/',
    'http://127.0.0.1/',
    'https://example.com/',
    'http://127.0.0.1:2012/',
    'file:///etc/passwd',
    'data:text/plain,hello',
    'orivon://settings/',
    'not a url',
    ''
  ])('is false for %s', (url) => {
    expect(requestsHeldPort(url, PORTS)).toBe(false)
  })

  it('is false for everything while no node holds a port', () => {
    expect(requestsHeldPort('http://127.0.0.1:20123/', new Set())).toBe(false)
  })
})

describe('the ports the gate keeps pages from', () => {
  it('are the ports of Orivon\'s own nodes and of every listener an integration holds, read at each request', async () => {
    const { gatedPorts, seatIntegrationListenPorts } = await import('../local-node-port-gate.js')
    expect([...gatedPorts()]).toEqual([])
    const held = new Set([30_001, 30_002])
    seatIntegrationListenPorts(() => held)
    expect(gatedPorts()).toEqual(new Set([30_001, 30_002]))
    held.add(30_003)
    expect(gatedPorts()).toEqual(new Set([30_001, 30_002, 30_003]))
    held.clear()
    expect([...gatedPorts()]).toEqual([])
    seatIntegrationListenPorts(() => new Set())
  })

  it('cancel a request to the port of an integration\'s listener on any spelling of 127.0.0.1, and let the port of a site\'s own listener through', async () => {
    const { installLocalNodePortGate, seatIntegrationListenPorts } = await import('../local-node-port-gate.js')
    const principalPorts = new Set([30_123])
    seatIntegrationListenPorts(() => principalPorts)
    installLocalNodePortGate({} as never)
    const { matches, run } = registered.runs.at(-1)!
    for (const host of ['127.0.0.1', 'localhost', '[::1]', '0x7f.1', '[::ffff:127.0.0.1]']) {
      const url = `http://${host}:30123/`
      expect(matches(url), url).toBe(true)
      expect(await run({ url }, {}), url).toEqual({ cancel: true })
    }
    // A site's own listener is in no principal's list: the broker lists integrations' listeners only, so a page may reach it.
    expect(matches('http://127.0.0.1:30124/')).toBe(false)
    principalPorts.clear()
    expect(matches('http://127.0.0.1:30123/')).toBe(false)
    seatIntegrationListenPorts(() => new Set())
  })
})

describe('the local node port gate', () => {
  it('cancels a request to a held port on any spelling of 127.0.0.1, lets every other request through, and registers once per session', async () => {
    const { installLocalNodePortGate } = await import('../local-node-port-gate.js')
    const target = {} as never
    installLocalNodePortGate(target, () => PORTS)
    installLocalNodePortGate(target, () => PORTS)
    expect(registered.runs).toHaveLength(1)
    const { run } = registered.runs[0]!
    expect(await run({ url: 'http://127.0.0.1:20123/ipfs/x' }, { marker: 1 })).toEqual({ marker: 1, cancel: true })
    expect(await run({ url: 'ws://[::ffff:0:0]:20456/' }, { marker: 2 })).toEqual({ marker: 2, cancel: true })
    expect(await run({ url: 'http://127.0.0.1:3000/' }, { marker: 3 })).toEqual({ marker: 3 })
    expect(await run({ url: 'http://127.0.0.2:20123/' }, { marker: 4 })).toEqual({ marker: 4 })
  })

  it('takes every URL, so that no spelling depends on a match pattern, and asks first only whether the request is to a held port', async () => {
    const { installLocalNodePortGate } = await import('../local-node-port-gate.js')
    installLocalNodePortGate({} as never, () => PORTS)
    const { filter, matches } = registered.runs.at(-1)!
    expect(filter.urls).toEqual(['<all_urls>'])
    expect(matches('http://[::ffff:0:0]:20123/')).toBe(true)
    expect(matches('https://example.com:20456/')).toBe(true)
    expect(matches('http://127.0.0.1:3000/')).toBe(false)
    expect(matches('http://127.0.0.1/')).toBe(false)
    expect(matches('file:///tmp/a')).toBe(false)
  })

  it('has the owner call the gate for every spelling that reaches a node, and for no request to another port', async () => {
    const { installLocalNodePortGate } = await import('../local-node-port-gate.js')
    installLocalNodePortGate({} as never, () => PORTS)
    const { matches, run } = registered.runs.at(-1)!
    for (const host of REACHING) {
      const url = `http://${host}:20123/`
      expect(matches(url), url).toBe(true)
      expect(await run({ url }, {}), url).toEqual({ cancel: true })
      const other = `http://${host}:20999/`
      expect(matches(other), other).toBe(false)
    }
  })

  it('reads the ports at each request, so a node started later is covered', async () => {
    const { installLocalNodePortGate } = await import('../local-node-port-gate.js')
    const held = new Set<number>()
    installLocalNodePortGate({} as never, () => held)
    const { matches, run } = registered.runs.at(-1)!
    expect(matches('http://127.0.0.1:20999/')).toBe(false)
    expect(await run({ url: 'http://127.0.0.1:20999/' }, {})).toEqual({})
    held.add(20_999)
    expect(matches('http://127.0.0.1:20999/')).toBe(true)
    expect(await run({ url: 'http://127.0.0.1:20999/' }, {})).toEqual({ cancel: true })
  })
})

/** The spellings of the computer's own address a page's request names one of Orivon's ports by. */
const SPELLINGS = ['127.0.0.1', 'localhost', '[::1]', '0x7f.1', '[::ffff:127.0.0.1]', '0.0.0.0']

describe('the ports of every kind of Orivon listener', () => {
  it('asking for the verifier\'s ports chooses none, and the ports chosen are refused to a page on every spelling', async () => {
    const { gatedPorts, installLocalNodePortGate, seatRouteFrontPorts } = await import('../local-node-port-gate.js')
    seatRouteFrontPorts(() => false)
    expect(chosenVerifierPorts().size).toBe(0)
    expect(gatedPorts().size).toBe(0)
    expect(chosenVerifierPorts().size).toBe(0)
    const own = loopbackPort()
    const tunnels = [routePort('nym'), routePort('socks5'), routePort('integration')]
    expect(chosenVerifierPorts()).toEqual(new Set([own, ...tunnels]))
    expect(gatedPorts()).toEqual(new Set([own, ...tunnels]))
    installLocalNodePortGate({} as never)
    const { matches, run } = registered.runs.at(-1)!
    for (const port of [own, ...tunnels]) {
      for (const host of SPELLINGS) {
        const url = `http://${host}:${String(port)}/`
        expect(matches(url), url).toBe(true)
        expect(await run({ url }, {}), url).toEqual({ cancel: true })
      }
    }
  })

  it('refuses a local node\'s port, the verifier\'s, a route front\'s and an integration listener\'s to a page, each on its own', async () => {
    const { installLocalNodePortGate, seatIntegrationListenPorts, seatRouteFrontPorts } = await import('../local-node-port-gate.js')
    const node = nodePort('gate-test-node')
    const verifier = loopbackPort()
    const front = 41_001
    const listener = 41_002
    seatRouteFrontPorts((port) => port === front)
    seatIntegrationListenPorts(() => new Set([listener]))
    installLocalNodePortGate({} as never)
    const { matches, run } = registered.runs.at(-1)!
    for (const [kind, port] of [['a local node', node], ['the verifier', verifier], ['a route front', front], ['an integration\'s listener', listener]] as const) {
      for (const host of SPELLINGS) {
        const url = `http://${host}:${String(port)}/x`
        expect(matches(url), `${kind}: ${url}`).toBe(true)
        expect(await run({ url }, { marker: 1 }), `${kind}: ${url}`).toEqual({ marker: 1, cancel: true })
      }
      for (const scheme of ['https', 'ws', 'wss']) expect(await run({ url: `${scheme}://127.0.0.1:${String(port)}/` }, {}), `${kind}: ${scheme}`).toEqual({ cancel: true })
    }
    seatRouteFrontPorts(() => false)
    seatIntegrationListenPorts(() => new Set())
  })

  it('lets a load through a front go on: it names the site, never the front\'s port, and a front\'s port at another host is not this computer', async () => {
    const { installLocalNodePortGate, seatIntegrationListenPorts, seatRouteFrontPorts } = await import('../local-node-port-gate.js')
    const front = 41_003
    const asked: number[] = []
    seatRouteFrontPorts((port) => { asked.push(port); return port === front })
    seatIntegrationListenPorts(() => new Set([41_004]))
    installLocalNodePortGate({} as never)
    const { matches, run } = registered.runs.at(-1)!
    // What a page loaded through a front asks Chromium for: the address of the site or the name, on its own port or none. The front is the proxy the request travels by, so no webRequest URL names it.
    for (const url of ['https://vitalik.eth/', 'https://name.eth/index.html', 'http://example.com/', 'https://example.com:8443/', 'wss://relay.example.org/socket', 'http://127.0.0.1/', 'https://localhost/', 'http://[::1]:41999/', 'orivon://settings/', 'data:text/plain,hi']) {
      expect(matches(url), url).toBe(false)
      expect(await run({ url }, { marker: 2 }), url).toEqual({ marker: 2 })
    }
    // A front's port at a host that is not this computer is no request to the front, whatever port a site names.
    for (const url of [`https://example.com:${String(front)}/`, `http://10.0.0.1:${String(front)}/`, `http://example.com:41004/`]) {
      expect(await run({ url }, { marker: 3 }), url).toEqual({ marker: 3 })
    }
    expect(asked.length).toBeGreaterThan(0)
    seatRouteFrontPorts(() => false)
    seatIntegrationListenPorts(() => new Set())
  })

  it('asks the route fronts at each request, so a front that begins to listen is covered and one that stops is let go', async () => {
    const { installLocalNodePortGate, seatRouteFrontPorts } = await import('../local-node-port-gate.js')
    const fronts = new Set<number>()
    seatRouteFrontPorts((port) => fronts.has(port))
    installLocalNodePortGate({} as never)
    const { matches, run } = registered.runs.at(-1)!
    const url = 'http://127.0.0.1:41005/'
    expect(matches(url)).toBe(false)
    expect(await run({ url }, {})).toEqual({})
    fronts.add(41_005)
    expect(matches(url)).toBe(true)
    expect(await run({ url }, {})).toEqual({ cancel: true })
    fronts.clear()
    expect(matches(url)).toBe(false)
    seatRouteFrontPorts(() => false)
  })

  it('asks the route controller the question its own-port check puts to every front: a proxy challenge from 127.0.0.1 at the port', async () => {
    const { gatedFrontPort, localNodePortGateSubsystem } = await import('../local-node-port-gate.js')
    const asked: Array<{ isProxy: boolean, host: string, port: number }> = []
    const credentials = { username: 'u', password: 'p' }
    const ctx = { broker: undefined, routes: { controller: { challengeCredentials: (info: { isProxy: boolean, host: string, port: number }) => { asked.push(info); return info.port === 41_006 ? credentials : undefined } } } }
    await localNodePortGateSubsystem.afterReady?.(ctx as never)
    expect(gatedFrontPort(41_006)).toBe(true)
    expect(gatedFrontPort(41_007)).toBe(false)
    expect(asked).toEqual([{ isProxy: true, host: '127.0.0.1', port: 41_006 }, { isProxy: true, host: '127.0.0.1', port: 41_007 }])
    // Before the routes are published, no front is held.
    await localNodePortGateSubsystem.afterReady?.({ broker: undefined, routes: undefined } as never)
    expect(gatedFrontPort(41_006)).toBe(false)
  })
})
