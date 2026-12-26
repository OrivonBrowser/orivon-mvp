import { describe, expect, it, vi } from 'vitest'
import type { SocketNet } from 'orivon-shim/wasi-p2/addresses.js'
import type { Datagram, LookupAddress, SendRefusal, TcpServer, TcpSocket, UdpSocket } from '../../../contracts/index.js'
import { DNS_PORT, MAX_ACCEPTED, MAX_ANSWERS, MAX_LISTENERS, MAX_SOCKETS, NO_PEER_AFTER_MS, limitNet, resolversOnly, watchPeers } from '../node-net-policy.js'

/** A handle that ends when `end` is called, and counts `close()` calls. */
function ending (): { closed: Promise<void>, end: () => void, closes: () => number, close: () => Promise<void> } {
  let end: () => void = () => {}
  const closed = new Promise<void>((resolve) => { end = resolve })
  let closes = 0
  return { closed, end, closes: () => closes, close: async () => { closes += 1; end() } }
}

function socket (): TcpSocket & { end: () => void, closes: () => number } {
  const base = ending()
  return {
    id: 'tcp', closed: base.closed, close: base.close, end: base.end, closes: base.closes,
    readable: new ReadableStream<Uint8Array>({ start () {} }), writable: new WritableStream<Uint8Array>(),
    remoteAddress: '1.1.1.1', remotePort: 1, localAddress: '10.0.0.2', localPort: 2,
    setNoDelay: async () => {}, setKeepAlive: async () => {}
  }
}

function server (incoming: readonly TcpSocket[] = []): TcpServer {
  const base = ending()
  let next = 0
  return {
    id: 'server', closed: base.closed, close: base.close, localAddress: '127.0.0.1', localPort: 4001,
    connections: new ReadableStream<TcpSocket>({ pull: async (controller) => { const one = incoming[next]; next += 1; if (one === undefined) await new Promise(() => {}); else controller.enqueue(one) } }, { highWaterMark: 0 })
  }
}

function datagramSocket (inbound: readonly Datagram[] = []): UdpSocket & { sent: Datagram[], end: () => void } {
  const base = ending()
  const sent: Datagram[] = []
  let queue: ReadableStreamDefaultController<SendRefusal> | undefined
  return {
    id: 'udp', closed: base.closed, close: base.close, end: base.end, sent,
    readable: new ReadableStream<Datagram>({ start (controller) { for (const datagram of inbound) controller.enqueue(datagram); } }),
    writable: new WritableStream<Datagram>({ write (datagram) { sent.push(datagram) } }),
    localAddress: '0.0.0.0', localPort: 40_000, droppedInbound: 0, droppedOutbound: 0,
    refusals: new ReadableStream<SendRefusal>({ start (controller) { queue = controller; void queue } })
  }
}

interface Rig { readonly net: SocketNet, readonly opened: { connects: number, listens: number, binds: number }, readonly lookups: string[] }

function rig (parts: { connect?: () => TcpSocket, listen?: () => TcpServer, bind?: () => UdpSocket, answers?: number } = {}): Rig {
  const opened = { connects: 0, listens: 0, binds: 0 }
  const lookups: string[] = []
  const inner: SocketNet = {
    connect: async () => { opened.connects += 1; return (parts.connect ?? socket)() },
    listen: async () => { opened.listens += 1; return (parts.listen ?? server)() },
    udpBind: async () => { opened.binds += 1; return (parts.bind ?? datagramSocket)() },
    lookup: async (options) => {
      lookups.push(options.hostname)
      return Array.from({ length: parts.answers ?? 1 }, (_, index): LookupAddress => ({ address: `8.8.8.${String(index)}`, family: 'IPv4' }))
    }
  }
  return { net: limitNet(inner), opened, lookups }
}

describe('limitNet', () => {
  it('refuses a connect past the sockets limit before the adapter is asked, and gives a place back when a socket ends', async () => {
    const sockets: Array<ReturnType<typeof socket>> = []
    const { net, opened } = rig({ connect: () => { const one = socket(); sockets.push(one); return one } })
    for (let index = 0; index < MAX_SOCKETS; index++) await net.connect({ host: '8.8.8.8', port: 80 })
    await expect(net.connect({ host: '8.8.8.8', port: 80 })).rejects.toMatchObject({ code: 'limit' })
    expect(opened.connects).toBe(MAX_SOCKETS)
    sockets[0]?.end()
    await vi.waitFor(async () => { await expect(net.connect({ host: '8.8.8.8', port: 80 })).resolves.toBeDefined() })
  })

  it('has each connection the node opens send at once, and gives the node one that cannot be told', async () => {
    const asked: boolean[] = []
    const { net } = rig({ connect: () => ({ ...socket(), setNoDelay: async (on: boolean) => { asked.push(on); if (asked.length > 1) throw new Error('closed') } }) })
    await net.connect({ host: '8.8.8.8', port: 4001 })
    expect(asked).toEqual([true])
    await expect(net.connect({ host: '8.8.8.8', port: 4001 })).resolves.toBeDefined()
    expect(asked).toEqual([true, true])
  })

  it('gives the place back when the adapter refuses the open', async () => {
    let refuse = true
    const inner: SocketNet = {
      connect: async () => { if (refuse) throw Object.assign(new Error('refused'), { code: 'denied' }); return socket() },
      listen: async () => server(), udpBind: async () => datagramSocket(), lookup: async () => []
    }
    const net = limitNet(inner)
    for (let index = 0; index < MAX_SOCKETS + 5; index++) await expect(net.connect({ host: 'x.test', port: 1 })).rejects.toMatchObject({ code: 'denied' })
    refuse = false
    await expect(net.connect({ host: 'x.test', port: 1 })).resolves.toBeDefined()
  })

  it('counts datagram sockets among the sockets', async () => {
    const { net, opened } = rig()
    for (let index = 0; index < MAX_SOCKETS; index++) await net.udpBind({ port: 0 })
    await expect(net.connect({ host: '8.8.8.8', port: 80 })).rejects.toMatchObject({ code: 'limit' })
    await expect(net.udpBind({ port: 0 })).rejects.toMatchObject({ code: 'limit' })
    expect(opened.binds).toBe(MAX_SOCKETS)
  })

  it('holds the listeners to their limit apart from the sockets', async () => {
    const { net, opened } = rig()
    const held = []
    for (let index = 0; index < MAX_LISTENERS; index++) held.push(await net.listen({ port: 0 }))
    await expect(net.listen({ port: 0 })).rejects.toMatchObject({ code: 'limit' })
    expect(opened.listens).toBe(MAX_LISTENERS)
    await expect(net.connect({ host: '8.8.8.8', port: 80 })).resolves.toBeDefined()
    await held[0]?.close()
    await vi.waitFor(async () => { await expect(net.listen({ port: 0 })).resolves.toBeDefined() })
  })

  it('closes a connection accepted past the accepted limit at once, and never hands it to the reader', async () => {
    const incoming = Array.from({ length: MAX_ACCEPTED + 1 }, () => socket())
    const { net } = rig({ listen: () => server(incoming) })
    const listener = await net.listen({ port: 0 })
    const reader = listener.connections.getReader()
    for (let index = 0; index < MAX_ACCEPTED; index++) expect((await reader.read()).done).toBe(false)
    const waiting = reader.read()
    await vi.waitFor(() => { expect(incoming[MAX_ACCEPTED]?.closes()).toBe(1) })
    expect(incoming.slice(0, MAX_ACCEPTED).every((one) => one.closes() === 0)).toBe(true)
    incoming[0]?.end()
    void waiting
  })

  it('keeps a place for each listener: a listener that is full takes none of another\'s', async () => {
    const peers = Array.from({ length: MAX_ACCEPTED }, () => socket())
    const api = [socket()]
    const queued = [peers, api]
    const { net } = rig({ listen: () => server(queued.shift() ?? []) })
    const published = (await net.listen({ port: 0 })).connections.getReader()
    const own = (await net.listen({ port: 0 })).connections.getReader()
    for (let index = 0; index < MAX_ACCEPTED; index++) await published.read()
    expect((await own.read()).done).toBe(false)
    expect(api[0]?.closes()).toBe(0)
  })

  it('counts accepted connections apart from the sockets the node opens', async () => {
    const incoming = Array.from({ length: MAX_ACCEPTED }, () => socket())
    const { net } = rig({ listen: () => server(incoming) })
    const listener = await net.listen({ port: 0 })
    const reader = listener.connections.getReader()
    for (let index = 0; index < MAX_ACCEPTED; index++) await reader.read()
    for (let index = 0; index < MAX_SOCKETS; index++) await net.connect({ host: '8.8.8.8', port: 80 })
    await expect(net.connect({ host: '8.8.8.8', port: 80 })).rejects.toMatchObject({ code: 'limit' })
  })

  it('answers a lookup with at most the answers limit', async () => {
    const { net } = rig({ answers: MAX_ANSWERS + 30 })
    expect(await net.lookup({ hostname: 'many.test' })).toHaveLength(MAX_ANSWERS)
  })

  it('hands the net the options it was given, and passes what the net refuses on as it refused it: a connect, a listen, a datagram bind and a lookup', async () => {
    const refusal = Object.assign(new Error('refused'), { code: 'denied' })
    const given: unknown[] = []
    const refusing = async (options: unknown): Promise<never> => { given.push(options); throw refusal }
    const net = limitNet({ connect: refusing, listen: refusing, udpBind: refusing, lookup: refusing })
    await expect(net.connect({ host: '8.8.8.8', port: 80 })).rejects.toBe(refusal)
    await expect(net.listen({ port: 24_242, scope: 'local' })).rejects.toBe(refusal)
    await expect(net.udpBind({ port: 0, scope: 'network' })).rejects.toBe(refusal)
    await expect(net.lookup({ hostname: 'peer.test' })).rejects.toBe(refusal)
    expect(given).toEqual([{ host: '8.8.8.8', port: 80 }, { port: 24_242, scope: 'local' }, { port: 0, scope: 'network' }, { hostname: 'peer.test' }])
  })

  it('passes the source-port rule of the adapter through, and has none when the adapter has none', () => {
    const rule = vi.fn(() => true)
    const base: SocketNet = { connect: async () => socket(), listen: async () => server(), udpBind: async () => datagramSocket(), lookup: async () => [] }
    expect(limitNet({ ...base, bindSource: rule }).bindSource).toBe(rule)
    expect('bindSource' in limitNet(base)).toBe(false)
  })
})

describe('resolversOnly', () => {
  const resolver = (port: number, address = '8.8.8.8'): Datagram => ({ data: new Uint8Array([1]), address, port, family: 'IPv4' })

  it('sends to a public resolver on the DNS port, and drops, counts and refuses every other destination', async () => {
    const inner = datagramSocket()
    const udp = resolversOnly(inner)
    const writer = udp.writable.getWriter()
    await writer.write(resolver(DNS_PORT))
    await writer.write(resolver(443))
    await writer.write(resolver(DNS_PORT, '10.0.0.1'))
    await writer.write(resolver(DNS_PORT, '127.0.0.1'))
    expect(inner.sent.map((one) => `${one.address}:${String(one.port)}`)).toEqual([`8.8.8.8:${String(DNS_PORT)}`])
    expect(udp.droppedOutbound).toBe(3)
    const refusals = udp.refusals.getReader()
    expect((await refusals.read()).value).toMatchObject({ address: '8.8.8.8', port: 443, code: 'denied' })
  })

  it('reports a refusal feed that cannot be read instead of leaving an unhandled rejection', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const inner = datagramSocket()
      inner.refusals.getReader()
      const udp = resolversOnly(inner)
      await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
      expect(report).toHaveBeenCalledWith(expect.stringContaining('refusals'), expect.any(TypeError))
      expect(udp.droppedOutbound).toBe(0)
    } finally { report.mockRestore() }
  })

  it('reads only what a public resolver sent from its port, and counts the rest as dropped', async () => {
    const udp = resolversOnly(datagramSocket([resolver(443), resolver(DNS_PORT, '192.168.0.1'), resolver(DNS_PORT, '1.1.1.1')]))
    const reader = udp.readable.getReader()
    const first = await reader.read()
    expect(first.value).toMatchObject({ address: '1.1.1.1', port: DNS_PORT })
    expect(udp.droppedInbound).toBe(2)
  })
})

describe('a node none of whose peers answer', () => {
  /** What a node that dials `ports` in turn is heard to say by `NO_PEER_AFTER_MS`, and after one more dial of 4001 that opens. */
  async function heard (ports: readonly number[], opens: (port: number) => boolean = () => false): Promise<{ first: boolean[], later: boolean[] }> {
    vi.useFakeTimers()
    try {
      const said: boolean[] = []
      let open = opens
      const net = watchPeers({ connect: async ({ port }) => { if (!open(port)) throw new Error('refused'); return socket() }, listen: async () => server(), udpBind: async () => datagramSocket(), lookup: async () => [] }, (none) => { said.push(none) })
      for (const port of ports) await net.connect({ host: '8.8.8.8', port }).catch(() => {})
      await vi.advanceTimersByTimeAsync(NO_PEER_AFTER_MS)
      const first = [...said]
      open = () => true
      await net.connect({ host: '8.8.8.8', port: 4001 })
      await vi.advanceTimersByTimeAsync(NO_PEER_AFTER_MS)
      return { first, later: said }
    } finally {
      vi.useRealTimers()
    }
  }

  it('says so once, a while after the first was dialled, and takes it back when one answers later', async () => {
    expect(await heard([1634, 1635, 4001])).toEqual({ first: [true], later: [true, false] })
  })

  it('says nothing when one opened, when only one was tried, and of the servers of the web and of DNS', async () => {
    expect((await heard([1634, 1635, 4001], (port) => port === 4001)).later).toEqual([])
    expect((await heard([1634])).first).toEqual([])
    expect((await heard([443, 80, 53])).first).toEqual([])
  })
})
