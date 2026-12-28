// What a tunnel front's opener splices to the verifier's own listener on this computer answers nobody's wait: the first byte back on it is the listener's (its certificate, or the page that
// says why a name stopped), not the tunnel's. A request that reached a far end through the route still answers, whatever address that far end has.

import { createServer as createHttpServer, request as httpRequest } from 'node:http'
import { connect as netConnect, createServer as createTcpServer } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NameOutcome } from '../../../protocols/name-outcome.js'
import { NameRouter } from '../../../protocols/name-router.js'
import { DIRECT_ROUTE } from '../../../protocols/route-pace.js'
import { createAskLimit } from '../ask-limit.js'
import { startRouteFront } from '../front.js'
import type { RouteFront } from '../front.js'
import { createFrontCounts } from '../integration-counts.js'
import { createIntegrationOpener } from '../integration-opener.js'
import { RelayRefusal } from '../name-relay/relay-failures.js'

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
})

async function listening (server: Server): Promise<number> {
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const open = new Set<Socket>()
  server.on('connection', (socket) => { open.add(socket); socket.on('close', () => open.delete(socket)) })
  cleanups.push(async () => {
    for (const socket of open) socket.destroy()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  })
  return (server.address() as AddressInfo).port
}

/** A listener that says `hello` to whatever it is sent first: the verifier's TLS listener, or a far end of the tunnel. */
const sayingHello = async (): Promise<number> => await listening(createTcpServer((socket) => { socket.on('error', () => {}); socket.once('data', () => { socket.write('hello') }) }))
/** A listener of plain http, which answers every request with a page. */
const pageServer = async (): Promise<number> => await listening(createHttpServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }).end('the verifier page') }))

const open = async (port: number): Promise<Socket> => await new Promise((resolve, reject) => {
  const socket = netConnect({ host: '127.0.0.1', port })
  socket.once('connect', () => { socket.pause(); resolve(socket) })
  socket.once('error', reject)
})

interface Rig {
  readonly front: RouteFront
  readonly answered: ReturnType<typeof vi.fn>
}

/** A front whose `integration` is the opener every tunnel front shares, with the verifier's listeners on `tls` and `plain`, and a route that dials any address at `far`. */
async function rig (outcome: NameOutcome, listeners: { tls: number, plain: number, far?: number }, engine?: Error): Promise<Rig> {
  const router = new NameRouter()
  router.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
  const opener = createIntegrationOpener({
    router,
    askOutcome: async () => outcome,
    verifierPort: (port) => port === 443 ? listeners.tls : listeners.plain,
    dialVerifier: async (port) => await open(port),
    mayDial: () => true,
    portOf: (_address, port) => port
  })
  const counts = createFrontCounts('name')
  const answered = vi.fn()
  const front = await startRouteFront({
    pathOf: (host) => router.pathOf(host),
    onAnswered: answered,
    integration: async (target) => await opener(target, {
      counts,
      pace: DIRECT_ROUTE,
      tunnel: 'socks5',
      asks: createAskLimit(),
      dialAddress: async () => await open(listeners.far ?? 0),
      dialEngine: async () => { throw engine ?? new Error('the route has no engine') }
    })
  })
  cleanups.push(async () => { await front.close() })
  return { front, answered }
}

const basic = (front: RouteFront): string => `Basic ${Buffer.from(`${front.username}:${front.secret}`).toString('base64')}`

/** Opens a tunnel to `target` through the front, sends a byte, and returns what came back after the front's own status line. */
async function throughTunnel (front: RouteFront, target: string): Promise<string> {
  const socket = netConnect({ host: '127.0.0.1', port: front.port })
  cleanups.push(() => { socket.destroy() })
  await new Promise<void>((resolve) => { socket.once('connect', resolve) })
  socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\nProxy-Authorization: ${basic(front)}\r\n\r\n`)
  let text = ''
  await new Promise<void>((resolve) => {
    const onData = (chunk: Buffer): void => {
      text += chunk.toString()
      if (text.includes('\r\n\r\n') && !text.includes('hello')) socket.write('ping')
      if (text.includes('hello') || text.startsWith('HTTP/1.1 5') || text.startsWith('HTTP/1.1 4')) { socket.off('data', onData); resolve() }
    }
    socket.on('data', onData)
    socket.on('close', () => { resolve() })
  })
  return text
}

/** A plain http request for `url` through the front. */
async function plainThrough (front: RouteFront, url: string): Promise<{ status: number, body: string }> {
  return await new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port: front.port, method: 'GET', path: url, headers: { host: 'shop.orv', 'proxy-authorization': basic(front) } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString() }) })
    })
    req.on('error', reject)
    req.end()
  })
}

describe('what the verifier\'s own listener says on a tunnel front', () => {
  it('never answers the tunnel when a name is served as content, and the bytes still reach the client', async () => {
    const { front, answered } = await rig({ kind: 'content' }, { tls: await sayingHello(), plain: await pageServer() })
    expect(await throughTunnel(front, 'shop.orv:443')).toContain('hello')
    expect(answered).not.toHaveBeenCalled()
  })

  it('never answers the tunnel with the page of a name the chain stopped', async () => {
    const { front, answered } = await rig({ kind: 'stop', reason: 'stopped' }, { tls: await sayingHello(), plain: await pageServer() })
    expect(await throughTunnel(front, 'shop.orv:443')).toContain('hello')
    expect(answered).not.toHaveBeenCalled()
  })

  it('never answers the tunnel when the far end says there is no such name and the verifier words it', async () => {
    const { front, answered } = await rig({ kind: 'engine' }, { tls: await sayingHello(), plain: await pageServer() }, new RelayRefusal('not-found'))
    expect(await throughTunnel(front, 'shop.orv:443')).toContain('hello')
    expect(answered).not.toHaveBeenCalled()
  })

  it('never answers the tunnel with the verifier\'s page for a plain http request', async () => {
    const { front, answered } = await rig({ kind: 'content' }, { tls: await sayingHello(), plain: await pageServer() })
    expect(await plainThrough(front, 'http://shop.orv/')).toEqual({ status: 200, body: 'the verifier page' })
    expect(answered).not.toHaveBeenCalled()
  })
})

describe('what a far end of the tunnel says on a tunnel front', () => {
  it('answers the tunnel with the first byte of an address the route dialled, though that address is on this computer\'s loopback as a local proxy\'s is', async () => {
    const { front, answered } = await rig({ kind: 'address', addresses: ['93.184.216.34'] }, { tls: await sayingHello(), plain: await pageServer(), far: await sayingHello() })
    expect(await throughTunnel(front, 'shop.orv:443')).toContain('hello')
    expect(answered).toHaveBeenCalledTimes(1)
  })

  it('answers the tunnel with the first response of a plain http request the route carried', async () => {
    const { front, answered } = await rig({ kind: 'address', addresses: ['93.184.216.34'] }, { tls: await sayingHello(), plain: await pageServer(), far: await pageServer() })
    expect(await plainThrough(front, 'http://shop.orv/')).toEqual({ status: 200, body: 'the verifier page' })
    expect(answered).toHaveBeenCalledTimes(1)
  })
})
