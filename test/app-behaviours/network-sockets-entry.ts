// Bundled against the shim by ./e2e-app-network-sockets.test.ts into a fixture page's script: what a
// torrent client's DHT and tracker code does with sockets, written as ordinary Node. A `dgram` socket
// bound with no address and port 0 sends a datagram and reads the reply on the same socket, and a
// `net` server listens with no host and port 0. The test calls these functions from outside the page.

import dgram from 'dgram'
import net from 'net'

export interface UdpRoundTrip {
  readonly bound?: { readonly address: string, readonly port: number }
  readonly sendErrors?: readonly (string | null)[]
  readonly reply?: { readonly text: string, readonly address: string, readonly port: number, readonly size: number }
  readonly error?: string
}

export interface UdpRefusal {
  readonly localAddress?: string
  readonly refusal?: { readonly address: string, readonly port: number, readonly code: string }
  readonly error?: string
}

export interface UdpBurst {
  readonly received?: number
  readonly error?: string
}

export interface TcpListen {
  readonly address?: { readonly address: string, readonly port: number }
  readonly error?: string
}

const TIMEOUT_MS = 10_000
/** How long after a datagram no other means the rest of a burst was lost. */
const QUIET_MS = 2_000

/** Binds with no address and port 0, sends `text` to each of `targets` in order, and resolves with the first reply. */
async function roundTrip (targets: readonly number[], text: string): Promise<UdpRoundTrip> {
  const socket = dgram.createSocket('udp4')
  try {
    const reply = new Promise<NonNullable<UdpRoundTrip['reply']>>((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error('no reply')) }, TIMEOUT_MS)
      socket.once('error', reject)
      socket.once('message', (message: Buffer, rinfo: { address: string, port: number, size: number }) => {
        clearTimeout(timer)
        resolve({ text: message.toString(), address: rinfo.address, port: rinfo.port, size: rinfo.size })
      })
    })
    reply.catch(() => {})
    await new Promise<void>((resolve, reject) => { socket.once('error', reject); socket.bind(); socket.once('listening', () => { resolve() }) })
    const bound = socket.address()
    const sendErrors: (string | null)[] = []
    for (const port of targets) {
      sendErrors.push(await new Promise<string | null>((resolve) => {
        socket.send(text, port, '127.0.0.1', (error) => { resolve(error === null ? null : String(error)) })
      }))
    }
    return { bound: { address: bound.address, port: bound.port }, sendErrors, reply: await reply }
  } catch (error) {
    return { error: String((error as Error)?.message ?? error) }
  } finally {
    try { socket.close() } catch { /* already closed */ }
  }
}

/** The raw contract's refusal report for a send the grant does not cover, which the `dgram` shim has no event for. */
async function refusal (port: number): Promise<UdpRefusal> {
  try {
    const orivon = (globalThis as unknown as { orivon: { net: { udpBind: (o: { port: number, scope: 'local' | 'network' }) => Promise<{ localAddress: string, writable: WritableStream<unknown>, refusals: ReadableStream<{ address: string, port: number, code: string }>, close: () => Promise<void> }> } } }).orivon
    const socket = await orivon.net.udpBind({ port: 0, scope: 'local' })
    const writer = socket.writable.getWriter()
    await writer.write({ data: new TextEncoder().encode('nope'), address: '127.0.0.1', port, family: 'IPv4' })
    const first = await socket.refusals.getReader().read()
    await socket.close()
    return { localAddress: socket.localAddress, ...(first.value === undefined ? {} : { refusal: first.value }) }
  } catch (error) {
    return { error: String((error as Error)?.message ?? error) }
  }
}

let burst: { readonly socket: dgram.Socket, readonly count: Promise<number> } | undefined

/** Binds on loopback and starts counting: `burstReceived` answers once `expected` datagrams came, or none has for `QUIET_MS`. */
async function bindForBurst (expected: number): Promise<number> {
  const socket = dgram.createSocket('udp4')
  const count = new Promise<number>((resolve) => {
    let received = 0
    let quiet = setTimeout(() => { resolve(received) }, TIMEOUT_MS)
    socket.on('message', () => {
      received += 1
      clearTimeout(quiet)
      if (received === expected) resolve(received)
      else quiet = setTimeout(() => { resolve(received) }, QUIET_MS)
    })
  })
  await new Promise<void>((resolve, reject) => { socket.once('error', reject); socket.bind(0, '127.0.0.1', () => { resolve() }) })
  burst = { socket, count }
  return socket.address().port
}

async function burstReceived (): Promise<UdpBurst> {
  if (burst === undefined) return { error: 'no socket is bound for a burst' }
  const received = await burst.count
  burst.socket.close()
  return { received }
}

export interface TtlSends {
  readonly refusal?: { readonly address: string, readonly port: number, readonly code: string }
  readonly replies?: readonly string[]
  readonly error?: string
}

interface RawUdp {
  readonly writable: WritableStream<unknown>
  readonly readable: ReadableStream<{ data: Uint8Array }>
  readonly refusals: ReadableStream<{ address: string, port: number, code: string }>
  readonly close: () => Promise<void>
}

interface RawNet {
  readonly udpBind: (o: { port: number, scope: 'local' }) => Promise<RawUdp>
  readonly localAddresses: () => Promise<readonly object[]>
}

const rawNet = (): RawNet => (globalThis as unknown as { orivon: { net: RawNet } }).orivon.net

/** A datagram with a TTL outside 1 to 255, then one with a low TTL and one with none, to the same echo peer. */
async function ttlSends (port: number): Promise<TtlSends> {
  try {
    const socket = await rawNet().udpBind({ port: 0, scope: 'local' })
    const writer = socket.writable.getWriter()
    const send = async (text: string, extra: object): Promise<void> => {
      await writer.write({ data: new TextEncoder().encode(text), address: '127.0.0.1', port, family: 'IPv4', ...extra })
    }
    await send('refused', { ttl: 0 })
    const refused = await socket.refusals.getReader().read()
    await send('low', { ttl: 5 })
    await send('plain', {})
    const reader = socket.readable.getReader()
    const replies: string[] = []
    while (replies.length < 2) replies.push(new TextDecoder().decode((await reader.read()).value?.data))
    await socket.close()
    return { ...(refused.value === undefined ? {} : { refusal: refused.value }), replies }
  } catch (error) {
    return { error: String((error as Error)?.message ?? error) }
  }
}

export interface LocalAddresses {
  readonly addresses?: readonly object[]
  readonly code?: string
}

/** What the page is told of this computer's addresses, or the code it is refused with. */
async function localAddresses (): Promise<LocalAddresses> {
  try {
    return { addresses: await rawNet().localAddresses() }
  } catch (error) {
    return { code: String((error as { code?: unknown }).code) }
  }
}

let server: net.Server | undefined

/** Listens with no host and port 0, and greets each connection. */
async function listenAnywhere (): Promise<TcpListen> {
  try {
    const created = net.createServer((socket) => { socket.end('hello from the page') })
    server = created
    await new Promise<void>((resolve, reject) => { created.once('error', reject); created.listen(0, () => { resolve() }) })
    const address = created.address() as { address: string, port: number }
    return { address: { address: address.address, port: address.port } }
  } catch (error) {
    return { error: String((error as Error)?.message ?? error) }
  }
}

/** Past the 15 s of silence after which the page's side of a datagram port gives up. */
const STEADY_MS = 19_000

/** Writes as fast as the socket takes it, so that something is always on its way, then says how the socket stands. */
async function steadySends (port: number): Promise<{ sent?: boolean, error?: string }> {
  try {
    const socket = await rawNet().udpBind({ port: 0, scope: 'local' })
    const writer = socket.writable.getWriter()
    void socket.readable.pipeTo(new WritableStream()).catch(() => {})
    const datagram = { data: new Uint8Array(16), address: '127.0.0.1', port, family: 'IPv4' }
    const until = performance.now() + STEADY_MS
    while (performance.now() < until) await writer.write(datagram)
    await writer.write(datagram)
    await socket.close()
    return { sent: true }
  } catch (error) {
    return { error: String((error as Error)?.message ?? error) }
  }
}

/** Binds `port` and keeps the socket, as an app that stays on one port does: 'bound', or why it could not. */
async function bindFixed (port: number): Promise<string> {
  const socket = dgram.createSocket('udp4')
  return await new Promise((resolve) => {
    socket.once('error', (error: Error) => { resolve(error.message) })
    socket.once('listening', () => { resolve('bound') })
    socket.bind(port)
  })
}

;(globalThis as unknown as { networkSocketsE2e: unknown }).networkSocketsE2e = {
  roundTrip,
  refusal,
  bindForBurst,
  burstReceived,
  ttlSends,
  localAddresses,
  steadySends,
  bindFixed,
  listenAnywhere,
  close: async () => { const current = server; if (current !== undefined) await new Promise<void>((resolve) => { current.close(() => { resolve() }) }) }
}
