import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SocketNet } from 'orivon-shim/wasi-p2/addresses.js'
import type { TcpServer, TcpSocket } from '../../../../contracts/index.js'
import { NODE_NET_LIMITS } from '../../../../protocols/local-node/node-net-policy.js'
import { createNodeLifecycle } from '../lifecycle.js'
import type { NodeRun } from '../lifecycle.js'

const API_PORT = 24_451

function socket (): TcpSocket & { end: () => void, closes: () => number } {
  let end: () => void = () => {}
  const closed = new Promise<void>((resolve) => { end = resolve })
  let closes = 0
  return {
    id: 'tcp', closed, end, closes: () => closes, close: async () => { closes += 1; end() },
    readable: new ReadableStream<Uint8Array>({ start () {} }), writable: new WritableStream<Uint8Array>(),
    remoteAddress: '127.0.0.1', remotePort: 5, localAddress: '127.0.0.1', localPort: API_PORT, setNoDelay: async () => {}, setKeepAlive: async () => {}
  }
}

/** A network whose listener on the API port hands out the connections pushed to it. */
function rig (options: { refuse?: 'denied' | 'taken' } = {}): { net: SocketNet, arrive: (connection: TcpSocket) => void, listens: number[], connects: Array<ReturnType<typeof socket>>, listener: () => TcpServer | undefined, serverCloses: () => number, lose: (error?: Error) => void } {
  let push: (connection: TcpSocket) => void = () => {}
  let lose: (error?: Error) => void = () => {}
  const listens: number[] = []
  const connects: Array<ReturnType<typeof socket>> = []
  let made: TcpServer | undefined
  let serverCloses = 0
  const net: SocketNet = {
    connect: async () => { const one = socket(); connects.push(one); return one },
    udpBind: async () => { throw new Error('no datagrams') },
    lookup: async () => [],
    listen: async ({ port }) => {
      listens.push(port)
      if (options.refuse !== undefined) throw Object.assign(new Error('refused'), { code: options.refuse === 'denied' ? 'denied' : 'unreachable' })
      let end: () => void = () => {}
      const closed = new Promise<void>((resolve) => { end = resolve })
      made = {
        id: 'api', closed, close: async () => { serverCloses += 1; end() }, localAddress: '127.0.0.1', localPort: port,
        connections: new ReadableStream<TcpSocket>({ start (controller) { push = (connection) => { controller.enqueue(connection) }; lose = (error) => { if (error === undefined) controller.close(); else controller.error(error) } } }, { highWaterMark: 0 })
      }
      return made
    }
  }
  return { net, arrive: (connection) => { push(connection) }, listens, connects, listener: () => made, serverCloses: () => serverCloses, lose: (error) => { lose(error) } }
}

function node (): NodeRun & { stops: () => number, end: (code: number) => void } {
  let stops = 0
  let end: (code: number) => void = () => {}
  const finished = new Promise<number>((resolve) => { end = resolve })
  return { finished, stop: () => { stops += 1 }, stops: () => stops, end }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }

describe('when the node runs', () => {
  it('holds the API port from the start and runs no component until a connection arrives', async () => {
    const world = rig()
    const start = vi.fn(async () => node())
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, start, idleMs: 1_000, condition: () => {} })
    expect(await lifecycle.hold()).toBe(true)
    await settle()
    expect(world.listens).toEqual([API_PORT])
    expect(start).not.toHaveBeenCalled()
    expect(lifecycle.running()).toBe(false)
    await lifecycle.close()
  })

  it('starts the component when the page asks for it with no connection, once, and runs it as it runs for a connection', async () => {
    const world = rig()
    const start = vi.fn(async () => node())
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, start, idleMs: 1_000, condition: () => {} })
    await lifecycle.hold()
    await Promise.all([lifecycle.start(), lifecycle.start()])
    expect(start).toHaveBeenCalledTimes(1)
    expect(lifecycle.running()).toBe(true)
    await lifecycle.start()
    expect(start).toHaveBeenCalledTimes(1)
    await lifecycle.close()
    expect(lifecycle.running()).toBe(false)
  })

  it('starts the component at the first connection and hands that connection to the node\'s own listener first', async () => {
    const world = rig()
    const first = socket()
    let nodeNet: SocketNet | undefined
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, idleMs: 1_000, condition: () => {}, start: async (net) => { nodeNet = net; return node() } })
    await lifecycle.hold()
    world.arrive(first)
    await settle()
    expect(lifecycle.running()).toBe(true)
    const listener = await nodeNet?.listen({ port: API_PORT, scope: 'local' })
    const reader = listener?.connections.getReader()
    expect((await reader?.read())?.value).toBe(first)
    const second = socket()
    world.arrive(second)
    expect((await reader?.read())?.value).toBe(second)
    expect(world.listens).toEqual([API_PORT])
    await lifecycle.close()
  })

  it('leaves the API port held when the node closes its listener, and passes any other listen to the network', async () => {
    const world = rig()
    let nodeNet: SocketNet | undefined
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, idleMs: 1_000, condition: () => {}, start: async (net) => { nodeNet = net; return node() } })
    await lifecycle.hold()
    world.arrive(socket())
    await settle()
    await (await nodeNet?.listen({ port: API_PORT, scope: 'local' }))?.close()
    expect(world.serverCloses()).toBe(0)
    await nodeNet?.listen({ port: 0, scope: 'local' })
    expect(world.listens).toEqual([API_PORT, 0])
    await lifecycle.close()
    expect(world.serverCloses()).toBe(2)
  })

  it('holds the node to the limits of a node, whatever the network allows', async () => {
    const world = rig()
    let nodeNet: SocketNet | undefined
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, idleMs: 1_000, condition: () => {}, start: async (net) => { nodeNet = net; return node() } })
    await lifecycle.hold()
    world.arrive(socket())
    await settle()
    for (let index = 0; index < NODE_NET_LIMITS.sockets; index++) await nodeNet?.connect({ host: '8.8.8.8', port: 4001 })
    await expect(nodeNet?.connect({ host: '8.8.8.8', port: 4001 })).rejects.toMatchObject({ code: 'limit' })
    await lifecycle.close()
  })

  it('stops the component and closes every socket it opened when no connection has been open for the idle time, and starts it again at the next', async () => {
    const world = rig()
    const runs: Array<ReturnType<typeof node>> = []
    let nodeNet: SocketNet | undefined
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, idleMs: 1_000, condition: () => {}, start: async (net) => { nodeNet = net; const run = node(); runs.push(run); return run } })
    await lifecycle.hold()
    const connection = socket()
    world.arrive(connection)
    await settle()
    const reader = (await nodeNet?.listen({ port: API_PORT, scope: 'local' }))?.connections.getReader()
    await reader?.read()
    await nodeNet?.connect({ host: '8.8.8.8', port: 4001 })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(lifecycle.running()).toBe(true)
    connection.end()
    await vi.advanceTimersByTimeAsync(999)
    expect(lifecycle.running()).toBe(true)
    await vi.advanceTimersByTimeAsync(2)
    expect(lifecycle.running()).toBe(false)
    expect(runs[0]?.stops()).toBe(1)
    expect(world.connects[0]?.closes()).toBe(1)
    expect((await reader?.read())?.done).toBe(true)
    world.arrive(socket())
    await settle()
    expect(runs).toHaveLength(2)
    expect(lifecycle.running()).toBe(true)
    await lifecycle.close()
  })

  it('reports why when the API port cannot be listened on, and starts nothing', async () => {
    for (const [refuse, words] of [['taken', new RegExp(`its API port ${String(API_PORT)} is taken by another program or integration$`, 'u')], ['denied', new RegExp(`did not give it its API port ${String(API_PORT)}$`, 'u')]] as const) {
      const said: Array<[string, string | undefined]> = []
      const start = vi.fn(async () => node())
      const lifecycle = createNodeLifecycle({ net: rig({ refuse }).net, apiPort: API_PORT, start, idleMs: 1_000, condition: (id, text) => { said.push([id, text]) } })
      expect(await lifecycle.hold()).toBe(false)
      expect(said).toEqual([['port', expect.stringMatching(words) as string]])
      expect(lifecycle.portTaken()).toBe(true)
      expect(start).not.toHaveBeenCalled()
    }
  })

  it.each([['closes', undefined], ['fails', new Error('the listener failed')]])('reports that the API port is gone when the listener the page held %s on its own, and nothing when the page gives the port back', async (_how, error) => {
    const said: Array<[string, string | undefined]> = []
    const world = rig()
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, start: vi.fn(async () => node()), idleMs: 1_000, condition: (id, text) => { said.push([id, text]) } })
    expect(await lifecycle.hold()).toBe(true)
    world.lose(error)
    await settle()
    expect(said).toEqual([['port', undefined], ['port', `its API port ${String(API_PORT)} is taken by another program or integration`]])
    const given = rig()
    const back: Array<[string, string | undefined]> = []
    const other = createNodeLifecycle({ net: given.net, apiPort: API_PORT, start: vi.fn(async () => node()), idleMs: 1_000, condition: (id, text) => { back.push([id, text]) } })
    await other.hold()
    await other.close()
    await settle()
    expect(back).toEqual([['port', undefined]])
  })

  it('closes the connections that waited for a node that could not start, and tries again no sooner than the backoff', async () => {
    const world = rig()
    let attempts = 0
    let now = 0
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, idleMs: 60_000, now: () => now, condition: () => {}, start: async () => { attempts += 1; if (attempts === 1) throw new Error('compile failed'); return node() } })
    await lifecycle.hold()
    const first = socket()
    world.arrive(first)
    await settle()
    expect(first.closes()).toBe(1)
    expect(lifecycle.running()).toBe(false)
    now = 1_000
    world.arrive(socket())
    await vi.advanceTimersByTimeAsync(3_000)
    expect(attempts).toBe(1)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(attempts).toBe(2)
    expect(lifecycle.running()).toBe(true)
    await lifecycle.close()
  })

  it('treats a component that ends by itself as stopped, and waits before running it for the next connection', async () => {
    const world = rig()
    const runs: Array<ReturnType<typeof node>> = []
    let now = 0
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, idleMs: 60_000, now: () => now, condition: () => {}, start: async () => { const run = node(); runs.push(run); return run } })
    await lifecycle.hold()
    world.arrive(socket())
    await settle()
    runs[0]?.end(1)
    await settle()
    expect(lifecycle.running()).toBe(false)
    world.arrive(socket())
    await settle()
    expect(runs).toHaveLength(1)
    now = 6_000
    await vi.advanceTimersByTimeAsync(6_000)
    expect(runs).toHaveLength(2)
    await lifecycle.close()
  })
})

describe('a node that stopped with no connection to ask for it again', () => {
  it('is read from the port and started again after a failed start, however many connections waited', async () => {
    const world = rig()
    let attempts = 0
    let now = 0
    let fail: () => void = () => {}
    const first = new Promise<never>((_resolve, reject) => { fail = () => { reject(new Error('no memory')) } })
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, idleMs: 60_000, now: () => now, condition: () => {}, start: async () => { attempts += 1; return attempts === 1 ? await first : node() } })
    await lifecycle.hold()
    for (let index = 0; index < 20; index++) { world.arrive(socket()); await settle() }
    now = 10_000
    fail()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(attempts).toBe(2)
    expect(lifecycle.running()).toBe(true)
    await lifecycle.close()
  })

  it('is run again while it is to stay up, after a pause that grows while it keeps ending, and not otherwise', async () => {
    const world = rig()
    const runs: Array<ReturnType<typeof node>> = []
    let held = true
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, idleMs: 60_000, now: () => Date.now(), keepAwake: () => held, condition: () => {}, start: async () => { const run = node(); runs.push(run); return run } })
    await lifecycle.hold()
    await lifecycle.start()
    runs[0]?.end(1)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(runs).toHaveLength(2)
    runs[1]?.end(1)
    await vi.advanceTimersByTimeAsync(9_000)
    expect(runs).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(runs).toHaveLength(3)
    held = false
    runs[2]?.end(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(runs).toHaveLength(3)
    await lifecycle.close()
  })

  it('is tried again when the start that was to bring it back fails', async () => {
    const world = rig()
    const runs: Array<ReturnType<typeof node>> = []
    let attempts = 0
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, idleMs: 60_000, keepAwake: () => true, condition: () => {}, start: async () => { attempts += 1; if (attempts === 2) throw new Error('compile failed'); const run = node(); runs.push(run); return run } })
    await lifecycle.hold()
    await lifecycle.start()
    runs[0]?.end(1)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(attempts).toBe(3)
    expect(lifecycle.running()).toBe(true)
    await lifecycle.close()
  })
})

describe('stopping the node while its store is worked on', () => {
  it('stops a running node, starts none while the work runs, and runs the node again afterwards', async () => {
    const world = rig()
    const runs: Array<ReturnType<typeof node>> = []
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, idleMs: 60_000, condition: () => {}, start: async () => { const run = node(); runs.push(run); return run } })
    await lifecycle.hold()
    world.arrive(socket())
    await settle()
    expect(lifecycle.running()).toBe(true)
    const during: boolean[] = []
    await lifecycle.whileStopped(async () => {
      during.push(lifecycle.running())
      world.arrive(socket())
      await settle()
      during.push(lifecycle.running())
    })
    expect(during).toEqual([false, false])
    expect(runs[0]?.stops()).toBe(1)
    await settle()
    expect(lifecycle.running()).toBe(true)
    expect(runs).toHaveLength(2)
    await lifecycle.close()
  })

  it('starts nothing for a node that was not running, until a connection comes', async () => {
    const world = rig()
    const start = vi.fn(async () => node())
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, idleMs: 60_000, condition: () => {}, start })
    await lifecycle.hold()
    await lifecycle.whileStopped(async () => {})
    await settle()
    expect(start).not.toHaveBeenCalled()
    world.arrive(socket())
    await settle()
    expect(start).toHaveBeenCalledOnce()
    await lifecycle.close()
  })

  it('lets the node start again, and passes the failure on, when the work fails', async () => {
    const world = rig()
    const start = vi.fn(async () => node())
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, idleMs: 60_000, condition: () => {}, start })
    await lifecycle.hold()
    world.arrive(socket())
    await settle()
    await expect(lifecycle.whileStopped(async () => { throw new Error('the store could not be deleted') })).rejects.toThrow('could not be deleted')
    await settle()
    expect(lifecycle.running()).toBe(true)
    expect(start).toHaveBeenCalledTimes(2)
    await lifecycle.close()
  })

  it('waits for a start under way, then stops what it started', async () => {
    const world = rig()
    const runs: Array<ReturnType<typeof node>> = []
    let release: () => void = () => {}
    const slow = new Promise<void>((resolve) => { release = resolve })
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, idleMs: 60_000, condition: () => {}, start: async () => { await slow; const run = node(); runs.push(run); return run } })
    await lifecycle.hold()
    world.arrive(socket())
    await settle()
    expect(lifecycle.running()).toBe(false)
    const work = vi.fn(async () => {})
    const stopped = lifecycle.whileStopped(work)
    await settle()
    expect(work).not.toHaveBeenCalled()
    release()
    await stopped
    expect(runs[0]?.stops()).toBe(1)
    expect(work).toHaveBeenCalledOnce()
    await lifecycle.close()
  })
})


describe('what a stopped component leaves behind', () => {
  it('is let go of once the component has ended, before the work a stop was made for runs', async () => {
    const world = rig()
    const events: string[] = []
    const runs: Array<ReturnType<typeof node>> = []
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, idleMs: 60_000, condition: () => {}, released: async () => { events.push('released') }, start: async () => { const run = node(); runs.push(run); return run } })
    await lifecycle.hold()
    world.arrive(socket())
    await settle()
    const stopped = lifecycle.whileStopped(async () => { events.push('work') })
    await settle()
    expect(events).toEqual([])
    runs[0]?.end(0)
    await stopped
    expect(events).toEqual(['released', 'work'])
    await lifecycle.close()
  })

  it('is let go of when the component has not ended within the wait, which a component that never ends cannot hold back', async () => {
    const world = rig()
    const released = vi.fn(async () => {})
    const runs: Array<ReturnType<typeof node>> = []
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, idleMs: 60_000, condition: () => {}, released, start: async () => { const run = node(); runs.push(run); return run } })
    await lifecycle.hold()
    world.arrive(socket())
    await settle()
    const stopped = lifecycle.whileStopped(async () => {})
    await vi.advanceTimersByTimeAsync(9_000)
    expect(released).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2_000)
    await stopped
    expect(released).toHaveBeenCalledOnce()
    for (const run of runs) run.end(0)
    await lifecycle.close()
  })

  it('is let go of when the node ends on its own and when it idles out, and a node started after waits for it', async () => {
    const world = rig()
    const events: string[] = []
    let letGo: () => void = () => {}
    const holding = new Promise<void>((resolve) => { letGo = resolve })
    const runs: Array<ReturnType<typeof node>> = []
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, idleMs: 1_000, condition: () => {}, released: async () => { events.push('released'); await holding }, start: async () => { events.push('start'); const run = node(); runs.push(run); return run } })
    await lifecycle.hold()
    const first = socket()
    world.arrive(first)
    await settle()
    first.end()
    await vi.advanceTimersByTimeAsync(1_500)
    runs[0]?.end(0)
    await settle()
    world.arrive(socket())
    await vi.advanceTimersByTimeAsync(6_000)
    expect(events).toEqual(['start', 'released'])
    letGo()
    await vi.advanceTimersByTimeAsync(0)
    await settle()
    expect(events).toEqual(['start', 'released', 'start'])
    for (const run of runs) run.end(0)
    await lifecycle.close()
  })

  it('is not asked for when nothing ran', async () => {
    const world = rig()
    const released = vi.fn(async () => {})
    const lifecycle = createNodeLifecycle({ net: world.net, apiPort: API_PORT, idleMs: 60_000, condition: () => {}, released, start: async () => node() })
    await lifecycle.hold()
    await lifecycle.whileStopped(async () => {})
    await lifecycle.close()
    expect(released).not.toHaveBeenCalled()
  })
})
