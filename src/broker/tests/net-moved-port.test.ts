import { describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, okListenedServer, okSocket } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import type { Broker, CreateBrokerOptions, Listen } from '../broker-contracts.js'
import { noFreePort } from '../errors.js'

// A port a package's declaration names as one fixed port, and dials itself, moves when a program outside the browser holds it: the listener takes a free port, the page
// is told the port it asked for, the package's own dials follow, and nobody else's dial changes. While the package declares the port and none of its principals
// listens there, its dial is answered as a closed port.

const NODE = 'integration:https://nodes.example#node'
const READER = 'integration:https://nodes.example#reader'
const PEER = 'integration:https://other.example#thing'
const PORT = 24_451
const FREE = 50_000

const nodeCaps = (listen: string[] = [String(PORT)], connect: string[] = [`localhost:${String(PORT)}`]): Parameters<typeof manifestWith>[0] => ({ net: { tcp: { listen: { local: listen }, connect } } })

/** A system where another program holds `PORT`: a bind of that port alone fails, any other range lands on `FREE`. */
function held (landsOn = FREE): Listen {
  return async (ranges) => {
    if (ranges.length === 1 && ranges[0]!.lo === PORT && ranges[0]!.hi === PORT) throw noFreePort('EADDRINUSE')
    return okListenedServer({ localAddress: '127.0.0.1', localPort: ranges.length === 1 && ranges[0]!.lo === ranges[0]!.hi ? ranges[0]!.lo : landsOn })
  }
}

interface World { readonly broker: Broker, readonly dial: ReturnType<typeof vi.fn> }

async function world (deps: Partial<CreateBrokerOptions> = {}, caps: Partial<Record<string, Parameters<typeof manifestWith>[0]>> = {}): Promise<World> {
  const dial = vi.fn(async (_addresses: readonly string[], port: number) => okSocket({ remoteAddress: '127.0.0.1', remotePort: port }))
  const broker = createBroker(baseDeps({ listen: held(), dial, resolve: async () => ['::1', '127.0.0.1'], ...deps }))
  const all: Partial<Record<string, Parameters<typeof manifestWith>[0]>> = { [NODE]: nodeCaps(), [READER]: { net: { tcp: { connect: [`localhost:${String(PORT)}`] } } }, [PEER]: { net: { tcp: { connect: ['localhost:*'], listen: { local: ['1024-65535'] } } } }, [APP]: { net: { tcp: { connect: ['localhost:*'], listen: { local: [String(PORT)] } } } }, ...caps }
  for (const [holder, capabilities] of Object.entries(all)) {
    broker.registerApp(holder, manifestWith(capabilities!))
    const tcp = capabilities!.net!.tcp!
    if (tcp.connect !== undefined) await broker.grant(holder, 'tcp.connect', tcp.connect as string[])
    if (tcp.listen?.local !== undefined) await broker.grant(holder, 'tcp.listen.local', tcp.listen.local as string[])
  }
  return { broker, dial }
}

const dialsOf = (dial: World['dial']): Array<[readonly string[], number]> => dial.mock.calls.map((call) => [call[0] as readonly string[], call[1] as number])

describe('a declared port another program holds is moved', () => {
  it('opens the listener on a free port and tells the page the port it asked for', async () => {
    const { broker } = await world()
    const server = await broker.net.listen(NODE, { port: PORT, scope: 'local' })
    expect(server.localPort).toBe(PORT)
    expect(broker.app.movedPortSync(NODE, PORT)).toBe(FREE)
    expect([...broker.app.listenPortsSync(NODE)]).toEqual([FREE])
    expect([...broker.app.integrationListenPortsSync()]).toEqual([FREE])
    expect(broker.app.movedPortSync(READER, PORT), 'the package follows').toBe(FREE)
    expect(broker.app.movedPortSync(PEER, PORT)).toBeUndefined()
    await server.close()
    expect(broker.app.movedPortSync(NODE, PORT), 'forgotten with its listener').toBeUndefined()
  })

  it('does so for a node on a tunnel too, whose package reaches it on this computer and not through the tunnel', async () => {
    const throughRoute = vi.fn(async () => await Promise.reject(new Error('not used')))
    const { broker, dial } = await world({ routeFor: () => ({ kind: 'test', connect: throughRoute }) as never })
    expect((await broker.net.listen(NODE, { port: PORT, scope: 'local' })).localPort).toBe(PORT)
    expect(broker.app.movedPortSync(NODE, PORT)).toBe(FREE)
    await broker.net.connect(READER, { host: 'localhost', port: PORT })
    expect(dialsOf(dial)).toEqual([[['127.0.0.1'], FREE]])
    expect(throughRoute).not.toHaveBeenCalled()
  })

  it.each([
    ['a range', nodeCaps([`${String(PORT)}-${String(PORT + 1)}`])],
    ['a port no principal of the package dials, which outsiders reach by its number', nodeCaps([String(PORT)], ['localhost:11434'])]
  ])('does not move %s', async (_what, caps) => {
    const { broker } = await world({}, { [NODE]: caps, [READER]: { net: { tcp: { connect: ['localhost:1'] } } } })
    expect((await rejection(broker.net.listen(NODE, { port: PORT, scope: 'local' }))).code).toBe('limit')
  })

  it('does not move a site\'s port', async () => {
    const { broker } = await world()
    expect((await rejection(broker.net.listen(APP, { port: PORT, scope: 'local' }))).code).toBe('limit')
  })

  it('does not move around a listener of this browser', async () => {
    const { broker } = await world({ listen: async (ranges) => okListenedServer({ localPort: ranges[0]!.lo }) })
    await broker.net.listen(PEER, { port: PORT, scope: 'local' })
    expect((await rejection(broker.net.listen(NODE, { port: PORT, scope: 'local' }))).code).toBe('limit')
    expect(broker.app.movedPortSync(NODE, PORT)).toBeUndefined()
  })

  it('refuses a second listen on the moved port, as a port in use', async () => {
    const { broker } = await world()
    await broker.net.listen(NODE, { port: PORT, scope: 'local' })
    expect((await rejection(broker.net.listen(NODE, { port: PORT, scope: 'local' }))).code).toBe('limit')
  })

  it('has recorded the move by the time the listeners are told of a new one, and has forgotten it when they are told it went', async () => {
    const { broker } = await world()
    const seen: Array<number | undefined> = []
    broker.app.onListenersChanged(() => { seen.push(broker.app.movedPortSync(NODE, PORT)) })
    const server = await broker.net.listen(NODE, { port: PORT, scope: 'local' })
    await server.close()
    expect(seen).toEqual([FREE, undefined])
  })

  it('picks a port that is held for nobody', async () => {
    const listen = vi.fn(held())
    const { broker } = await world({ listen, ownLoopbackPort: (port) => port === 50_001 })
    await broker.net.listen(NODE, { port: PORT, scope: 'local' })
    const taken = listen.mock.calls[1]![3] as (port: number) => boolean
    expect(taken(50_001), 'a port the browser holds').toBe(true)
    expect(taken(PORT), 'the port asked for').toBe(true)
    expect(taken(FREE)).toBe(false)
  })
})

describe('a dial by the package', () => {
  it('follows the moved port, over IPv4 alone, and tells the port asked for', async () => {
    const { broker, dial } = await world()
    await broker.net.listen(NODE, { port: PORT, scope: 'local' })
    const socket = await broker.net.connect(READER, { host: 'localhost', port: PORT })
    expect(dialsOf(dial)).toEqual([[['127.0.0.1'], FREE]])
    expect(socket.remotePort).toBe(PORT)
  })

  it('leaves everybody else\'s dial as asked, and holds the moved port from them', async () => {
    const { broker, dial } = await world()
    await broker.net.listen(NODE, { port: PORT, scope: 'local' })
    await broker.net.connect(PEER, { host: 'localhost', port: PORT })
    expect(dialsOf(dial).map(([, port]) => port)).toEqual([PORT])
    expect((await rejection(broker.net.connect(PEER, { host: 'localhost', port: FREE }))).code).toBe('unreachable')
    expect(broker.app.ownsLoopbackPort(FREE, PEER)).toBe(true)
    expect(broker.app.ownsLoopbackPort(FREE, READER)).toBe(false)
  })

  it('is answered as a closed port while the package does not listen there yet, whoever does', async () => {
    const { broker, dial } = await world()
    expect((await rejection(broker.net.connect(READER, { host: 'localhost', port: PORT }))).code).toBe('unreachable')
    expect(dial).not.toHaveBeenCalled()
  })

  it('reaches only the package\'s own IPv4 listener once it holds the declared port', async () => {
    const { broker, dial } = await world({ listen: async (ranges) => okListenedServer({ localPort: ranges[0]!.lo }) })
    await broker.net.listen(NODE, { port: PORT, scope: 'local' })
    await broker.net.connect(READER, { host: 'localhost', port: PORT })
    expect(dialsOf(dial)).toEqual([[['127.0.0.1'], PORT]])
  })

  it('keeps the test stand-in first', async () => {
    const { broker, dial } = await world({ testServer: (server) => server === `localhost:${String(PORT)}` ? 40_000 : undefined })
    await broker.net.connect(READER, { host: 'localhost', port: PORT })
    expect(dialsOf(dial)).toEqual([[['127.0.0.1'], 40_000]])
  })
})
