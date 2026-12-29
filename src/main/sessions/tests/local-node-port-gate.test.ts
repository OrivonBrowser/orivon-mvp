import { beforeEach, describe, expect, it, vi } from 'vitest'
import { chosenVerifierPorts, loopbackPort, nodePort, routePort } from '../../verifier/loopback-port.js'
import { namesThisComputerAt, reachesLocalNode, reachesLocalNodeByName, requestsHeldPort } from '../local-node-ports.js'
import { gatedFrontPort, gatedPorts, nameLeadsToOwnNode, nameLeadsToOwnPort, refusesOwnPort, seatIntegrationListenPorts, seatRouteFrontPorts } from '../own-port-question.js'

interface Registered {
  readonly filter: { urls: string[] }
  readonly matches: (url: string) => boolean
  readonly run: (details: { url: string }, current: object) => Promise<object>
}
const computer = vi.hoisted(() => ({ addresses: {} as Record<string, Array<{ address: string }>> }))
vi.mock('node:os', async (original) => ({ ...await original<typeof import('node:os')>(), networkInterfaces: () => computer.addresses }))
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

/** The names the hosts files Fedora, RHEL, CentOS and Debian ship give to 127.0.0.1 and `::1`: the system answers them with loopback with no DNS. */
const HOSTS_FILE_NAMES = ['localhost4', 'localhost6', 'localhost.localdomain', 'localhost4.localdomain4', 'localhost6.localdomain6', 'ip6-localhost', 'ip6-loopback']

/** Every way a URL can name this computer: the loopback and unspecified classes, `localhost` and the names a system gives it. */
const REACHING = [
  '127.0.0.1', '127.1', '127.0.1', '0x7f.1', '0x7f000001', '0177.0.0.1', '2130706433', '017700000001', '127.0.0.1.',
  '127.0.0.2', '127.255.255.254', '[::]', '[::ffff:7f00:2]', '[::ffff:1:2]',
  'localhost', 'LOCALHOST', 'localhost.', 'LOCALHOST.', 'node.localhost', 'a.b.localhost', 'sub.localhost.', 'SUB.Localhost.',
  '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[0:0:0:0:0:ffff:7f00:1]', '[0000:0000:0000:0000:0000:ffff:7f00:0001]',
  '0.0.0.0', '0', '0x0', '[::ffff:0.0.0.0]', '[::ffff:0:0]', '[0:0:0:0:0:ffff:0:0]',
  '[::1]', '[0:0:0:0:0:0:0:1]', '[0000:0000:0000:0000:0000:0000:0000:0001]',
  ...HOSTS_FILE_NAMES, ...HOSTS_FILE_NAMES.map((name) => `${name}.`), ...HOSTS_FILE_NAMES.map((name) => name.toUpperCase()), 'Localhost.LocalDomain.'
]

/** Hosts that name no address of this computer that a held port is refused at. */
const NOT_REACHING = ['10.0.0.1', '[2001:db8::1]', 'example.com', 'localhost.example.com', 'notlocalhost', 'localhostx', 'sub.localhost.example', 'xlocalhost.com',
  'ip6-localnet', 'ip6-allnodes', 'localhost5', 'localhost4.localdomain6', 'localhost.localdomain.example.com', 'my-localhost4', 'ip6-loopback.example', 'xlocalhost.localdomain']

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

describe('namesThisComputerAt', () => {
  it.each(REACHING.map((host) => `http://${host}:20123/`))('is true for every address reachesLocalNode cancels, so a gate that cannot read its ports loses none of them: %s', (url) => {
    expect(reachesLocalNode(url, PORTS)).toBe(true)
    expect(namesThisComputerAt(url)).toBe(true)
  })

  it.each(['https://example.com/', 'http://10.0.0.1:20123/', 'http://[2001:db8::1]/', 'not a url', ''])('is false for a host that is no name of this computer, and for an address that does not parse: %s', (url) => {
    expect(namesThisComputerAt(url)).toBe(false)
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

describe('a request the local node port gate cannot judge, to a host that is no name of this computer', () => {
  it('passes as the gate would have passed it, whatever the ports are, so a source that fails takes no page offline', async () => {
    const { installLocalNodePortGate } = await import('../local-node-port-gate.js')
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    installLocalNodePortGate({} as never, () => { throw new Error('ports unread') })
    const { run } = registered.runs.at(-1)!
    for (const url of ['https://example.com/', 'http://10.0.0.1:20123/', 'wss://relay.example/socket', 'not a url']) {
      const current = { marker: url }
      expect(await run({ url }, current), url).toBe(current)
    }
    expect(said).not.toHaveBeenCalled()
    said.mockRestore()
  })

  it('writes few lines and one count for the requests past them, when it cancels every request to this computer', async () => {
    const { installLocalNodePortGate } = await import('../local-node-port-gate.js')
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    installLocalNodePortGate({} as never, () => { throw new Error('ports unread') })
    const { run } = registered.runs.at(-1)!
    for (let index = 0; index < 200; index += 1) expect(await run({ url: `http://127.0.0.1:${String(3000 + index)}/` }, {})).toEqual({ cancel: true })
    expect(said.mock.calls.length).toBeLessThanOrEqual(3)
    said.mockRestore()
  })
})

describe('the ports the gate keeps pages from', () => {
  it('are the ports of Orivon\'s own nodes and of every listener an integration holds, read at each request', () => {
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
    const { installLocalNodePortGate } = await import('../local-node-port-gate.js')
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
    expect(await run({ url: 'http://10.0.0.1:20123/' }, { marker: 4 })).toEqual({ marker: 4 })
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
    const { installLocalNodePortGate } = await import('../local-node-port-gate.js')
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
    const { installLocalNodePortGate } = await import('../local-node-port-gate.js')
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

  it('lets a load through a front go on: it names the site and never the front\'s port, so no site is asked of the fronts, and a front\'s port at another host is not this computer', async () => {
    const { installLocalNodePortGate } = await import('../local-node-port-gate.js')
    const front = 41_003
    const asked: number[] = []
    seatRouteFrontPorts((port) => { asked.push(port); return port === front })
    seatIntegrationListenPorts(() => new Set([41_004]))
    installLocalNodePortGate({ resolveProxy: async () => 'DIRECT', resolveHost: async () => ({ endpoints: [{ address: '203.0.113.7' }] }) } as never)
    const { matches, run } = registered.runs.at(-1)!
    // What a page loaded through a front asks Chromium for: the address of the site or the name, on its own port or none. The front is the proxy the request travels by, so no webRequest URL names it.
    for (const url of ['https://vitalik.eth/', 'https://name.eth/index.html', 'http://example.com/', 'wss://relay.example.org/socket', 'http://127.0.0.1/', 'https://localhost/', 'orivon://settings/', 'data:text/plain,hi']) {
      expect(matches(url), url).toBe(false)
      expect(await run({ url }, { marker: 2 }), url).toEqual({ marker: 2 })
    }
    expect(asked, 'a URL that names no port asks the fronts nothing').toEqual([])
    // A site that names a port of its own, or the front's port at a host that is not this computer, is no request to the front: the fronts are not asked about them at all.
    for (const url of ['https://example.com:8443/', `https://example.com:${String(front)}/`, `http://10.0.0.1:${String(front)}/`, 'https://name.eth:8545/', `https://my-localhost4:${String(front)}/`, `wss://sub.localhost.example:${String(front)}/`]) {
      expect(matches(url), url).toBe(false)
      expect(await run({ url }, { marker: 3 }), url).toEqual({ marker: 3 })
    }
    // Another host at the port of a listener an integration holds: the host decision is the gate's, and this is not this computer.
    expect(await run({ url: 'http://example.com:41004/' }, { marker: 3 })).toEqual({ marker: 3 })
    expect(asked, 'a host that is not this computer asks the fronts nothing').toEqual([])
    // A loopback page of a developer or an app on a port that is no front's goes on, and is the one request that asks.
    for (const url of ['http://127.0.0.1:3000/', 'http://localhost:5173/', 'http://[::1]:41999/']) {
      expect(matches(url), url).toBe(false)
      expect(await run({ url }, { marker: 4 }), url).toEqual({ marker: 4 })
    }
    expect(asked).toEqual([3000, 3000, 5173, 5173, 41_999, 41_999])
    seatRouteFrontPorts(() => false)
    seatIntegrationListenPorts(() => new Set())
  })

  it('refuses a front\'s port at every name of this computer, the names a hosts file ships among them, and asks the fronts only for those', async () => {
    const { installLocalNodePortGate } = await import('../local-node-port-gate.js')
    const front = 41_008
    const asked: number[] = []
    seatRouteFrontPorts((port) => { asked.push(port); return port === front })
    installLocalNodePortGate({} as never)
    const { matches, run } = registered.runs.at(-1)!
    for (const host of [...SPELLINGS, ...HOSTS_FILE_NAMES, 'sub.localhost.']) {
      const url = `http://${host}:${String(front)}/`
      expect(matches(url), url).toBe(true)
      expect(await run({ url }, {}), url).toEqual({ cancel: true })
    }
    expect(asked.length).toBe(2 * ([...SPELLINGS, ...HOSTS_FILE_NAMES, 'sub.localhost.'].length))
    asked.length = 0
    for (const host of ['example.com', '10.0.0.1', 'my-localhost4', 'ip6-localnet']) {
      const url = `http://${host}:${String(front)}/`
      expect(matches(url), url).toBe(false)
      expect(await run({ url }, {}), url).toEqual({})
    }
    expect(asked).toEqual([])
    seatRouteFrontPorts(() => false)
  })

  it('refuses a request to this computer when the question about the fronts cannot be answered, and still never asks it for another host', async () => {
    const { installLocalNodePortGate } = await import('../local-node-port-gate.js')
    const asked: number[] = []
    seatRouteFrontPorts((port) => { asked.push(port); throw new Error('the route controller is not there') })
    installLocalNodePortGate({} as never)
    const { matches, run } = registered.runs.at(-1)!
    for (const host of SPELLINGS) {
      const url = `http://${host}:41009/`
      expect(matches(url), url).toBe(true)
      expect(await run({ url }, { marker: 5 }), url).toEqual({ marker: 5, cancel: true })
    }
    expect(asked.length).toBeGreaterThan(0)
    asked.length = 0
    for (const url of ['https://example.com:41009/', 'http://10.0.0.1:41009/', 'https://vitalik.eth/']) {
      expect(matches(url), url).toBe(false)
      expect(await run({ url }, { marker: 6 }), url).toEqual({ marker: 6 })
    }
    expect(asked).toEqual([])
    // The pure functions answer the same without the gate around them.
    const throwing = (): boolean => { throw new Error('no answer') }
    expect(reachesLocalNode('http://127.0.0.1:41009/', new Set(), throwing)).toBe(true)
    expect(requestsHeldPort('http://localhost4:41009/', new Set(), throwing)).toBe(true)
    expect(reachesLocalNode('http://example.com:41009/', new Set(), throwing)).toBe(false)
    seatRouteFrontPorts(() => false)
  })

  it('asks the route fronts at each request, so a front that begins to listen is covered and one that stops is let go', async () => {
    const { installLocalNodePortGate } = await import('../local-node-port-gate.js')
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
    const { localNodePortGateSubsystem } = await import('../local-node-port-gate.js')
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

  it('is the question the embedded-page session asks first: a port Orivon holds at a name of this computer is refused, a failing question refuses, and a site is not', () => {
    const front = 41_011
    seatRouteFrontPorts((port) => port === front)
    seatIntegrationListenPorts(() => new Set([41_012]))
    const node = nodePort('own-question-node')
    try {
      for (const host of ['127.0.0.1', 'localhost', '[::1]', 'localhost4', 'ip6-loopback']) {
        for (const port of [front, 41_012, node]) expect(refusesOwnPort(`http://${host}:${String(port)}/`), `${host}:${String(port)}`).toBe(true)
      }
      for (const url of ['https://example.com:41011/', 'http://127.0.0.1:3000/', 'https://vitalik.eth/', 'not a url', '']) expect(refusesOwnPort(url), url).toBe(false)
      seatIntegrationListenPorts(() => { throw new Error('the broker is not there') })
      expect(refusesOwnPort('https://example.com/')).toBe(true)
    } finally {
      seatRouteFrontPorts(() => false)
      seatIntegrationListenPorts(() => new Set())
    }
  })
})

describe('a request the local node port gate cannot judge', () => {
  it('is cancelled and said, where the ports cannot be read, and the composed chain cancels it though the predicate throws', async () => {
    const { installLocalNodePortGate } = await import('../local-node-port-gate.js')
    const { composeWebRequest } = await import('../web-request-compose.js')
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    installLocalNodePortGate({} as never, () => { throw new Error('ports unread') })
    const { matches, run } = registered.runs.at(-1)!
    expect(() => matches('http://127.0.0.1:20123/')).toThrow('ports unread')
    expect(await run({ url: 'http://127.0.0.1:20123/' }, { marker: 1 })).toEqual({ marker: 1, cancel: true })
    expect(await run({ url: 'http://localhost:3000/' }, { marker: 2 })).toEqual({ marker: 2, cancel: true })
    expect(await run({ url: 'http://[::1]/' }, { marker: 3 })).toEqual({ marker: 3, cancel: true })
    expect(said).toHaveBeenCalledTimes(3)
    expect(String(said.mock.calls[0]?.[0])).toContain('Error')
    expect(String(said.mock.calls[0]?.[0])).not.toContain('ports unread')
    said.mockClear()
    const url = 'http://127.0.0.1:20123/ipfs/x'
    const reported = vi.fn()
    const composed = await composeWebRequest([{ order: 0, matches, run }], { url }, url, {}, (result) => (result as { cancel?: boolean }).cancel === true, reported)
    expect(composed).toEqual({ cancel: true })
    expect(reported).toHaveBeenCalledTimes(1)
    said.mockRestore()
  })
})

describe('a port an integration listens on, at this computer\'s network addresses', () => {
  it('is refused there too, since a listener may be open to the network, and no other port or host is', () => {
    computer.addresses = { eth0: [{ address: '192.168.1.17' }, { address: 'fe80::1%eth0' }] }
    seatIntegrationListenPorts(() => new Set([41_022]))
    try {
      for (const url of ['http://192.168.1.17:41022/', 'ws://[::ffff:192.168.1.17]:41022/', 'http://[fe80::1]:41022/']) expect(refusesOwnPort(url), url).toBe(true)
      for (const url of ['http://192.168.1.18:41022/', 'http://192.168.1.17:41023/', 'http://example.com:41022/']) expect(refusesOwnPort(url), url).toBe(false)
    } finally {
      computer.addresses = {}
      seatIntegrationListenPorts(() => new Set())
    }
  })
})

describe('a name that leads to this computer', () => {
  const answers = (...addresses: string[]) => async () => addresses

  it.each([['127.0.0.1'], ['0.0.0.0'], ['::1'], ['::ffff:127.0.0.1'], ['203.0.113.7', '127.0.0.1']])('is refused on a held port when it answers %s', async (...addresses) => {
    expect(await reachesLocalNodeByName('http://node.example:20123/', PORTS, answers(...addresses))).toBe(true)
  })

  it('is let through when every answer is another machine\'s, and refused when the name cannot be looked up', async () => {
    expect(await reachesLocalNodeByName('http://node.example:20123/', PORTS, answers('203.0.113.7', '2001:db8::1'))).toBe(false)
    expect(await reachesLocalNodeByName('http://node.example:20123/', PORTS, async () => { throw new Error('no such name') })).toBe(true)
  })

  it('is left to the proxy that looks it up, and never looked up for another port or an address', async () => {
    const resolve = vi.fn(async () => undefined)
    expect(await reachesLocalNodeByName('http://node.example:20123/', PORTS, resolve)).toBe(false)
    resolve.mockClear()
    expect(await reachesLocalNodeByName('http://node.example:3000/', PORTS, resolve)).toBe(false)
    expect(await reachesLocalNodeByName('http://203.0.113.7:20123/', PORTS, resolve)).toBe(false)
    expect(await reachesLocalNodeByName('http://127.0.0.1:20123/', PORTS, resolve)).toBe(true)
    expect(resolve).not.toHaveBeenCalled()
  })

  it('is judged by the gate with what the session itself resolves, and not looked up when a proxy would resolve it', async () => {
    const { installLocalNodePortGate } = await import('../local-node-port-gate.js')
    const session = (proxy: string) => ({ resolveProxy: async () => proxy, resolveHost: vi.fn(async () => ({ endpoints: [{ address: '127.0.0.1' }] })) })
    const direct = session('DIRECT')
    installLocalNodePortGate(direct as never, () => PORTS)
    expect(await registered.runs.at(-1)!.run({ url: 'http://node.example:20123/' }, {})).toEqual({ cancel: true })
    const proxied = session('SOCKS5 127.0.0.1:9050')
    installLocalNodePortGate(proxied as never, () => PORTS)
    expect(await registered.runs.at(-1)!.run({ url: 'http://node.example:20123/' }, {})).toEqual({})
    expect(proxied.resolveHost).not.toHaveBeenCalled()
  })

  it('is refused at a listener an integration holds, also when it answers an address of one of this computer\'s interfaces', async () => {
    const session = (address: string) => ({ resolveProxy: async () => 'DIRECT', resolveHost: async () => ({ endpoints: [{ address }] }) }) as never
    computer.addresses = { eth0: [{ address: '192.168.1.17' }] }
    seatIntegrationListenPorts(() => new Set([41_023]))
    try {
      expect(await nameLeadsToOwnPort(session('192.168.1.17'), 'http://box.example:41023/')).toBe(true)
      expect(await nameLeadsToOwnPort(session('127.0.0.1'), 'http://box.example:41023/')).toBe(true)
      expect(await nameLeadsToOwnPort(session('192.168.1.18'), 'http://box.example:41023/')).toBe(false)
      expect(await nameLeadsToOwnPort(session('192.168.1.17'), 'http://box.example:41024/')).toBe(false)
    } finally {
      computer.addresses = {}
      seatIntegrationListenPorts(() => new Set())
    }
  })

  it('is refused at the port of the node the person runs, and looked up for no other port', async () => {
    const target = { resolveProxy: async () => 'DIRECT', resolveHost: vi.fn(async () => ({ endpoints: [{ address: '127.0.0.1' }] })) }
    const place = { host: '127.0.0.1', port: 1633 }
    expect(await nameLeadsToOwnNode(target as never, 'http://box.example:1633/', place)).toBe(true)
    target.resolveHost.mockClear()
    expect(await nameLeadsToOwnNode(target as never, 'http://box.example:1634/', place)).toBe(false)
    expect(await nameLeadsToOwnNode(target as never, 'http://box.example:1633/', undefined)).toBe(false)
    expect(target.resolveHost).not.toHaveBeenCalled()
  })
})
