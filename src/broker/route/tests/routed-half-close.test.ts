// A connection through a proxy whose far end stops sending first: our side stays open, as a direct one does
// (../../adapters/tests/socket-streams.test.ts), and what the far end sent in the same breath as the proxy's reply is kept.

import { createServer } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { TLSSocket, createSecureContext } from 'node:tls'
import { afterEach, describe, expect, it } from 'vitest'
import { generateSelfSignedFixture } from '../../adapters/tests/tls-adapter.test-helpers.js'
import type { DialedSocket } from '../../broker-contracts.js'
import type { RouteProvider } from '../provider.js'
import { connectThroughProxy } from '../proxy-upstream.js'
import type { ProxyEntry } from '../proxy-upstream.js'
import { dialSecureThroughRoute } from '../routed-secure.js'
import { dialThroughRoute } from '../routed-socket.js'
import { createSocks5Provider } from '../socks5.js'

const NEVER = new AbortController().signal
const closing: Array<() => void> = []
afterEach(() => { for (const close of closing.splice(0)) close() })

const text = (value: Uint8Array | undefined): string => Buffer.from(value ?? []).toString()

/** What the far end does once the proxy carries a connection: `reply` is still to be written, so that it can go out with the first words. */
type FarEnd = (socket: Socket, reply: Buffer) => void

interface Heard { readonly port: number, readonly all: Promise<string> }

/** A proxy that is its own far end. `heard` settles once the client has ended its side, with everything it sent. */
async function proxy (kind: 'socks5' | 'http', farEnd: FarEnd): Promise<Heard> {
  let settle: (all: string) => void = () => {}
  const all = new Promise<string>((resolve) => { settle = resolve })
  const server: Server = createServer({ allowHalfOpen: true }, (socket) => {
    closing.push(() => { socket.destroy() })
    socket.on('error', () => {})
    const carried = (reply: Buffer): void => {
      let heard = ''
      socket.on('data', (chunk) => { heard += chunk.toString() })
      socket.once('end', () => { settle(heard) })
      farEnd(socket, reply)
    }
    if (kind === 'http') { socket.once('data', () => { carried(Buffer.from('HTTP/1.1 200 OK\r\n\r\n')) }); return }
    socket.once('data', () => {
      socket.write(Buffer.from([5, 0]))
      socket.once('data', () => { carried(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])) })
    })
  })
  closing.push(() => { server.close() })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { port: (server.address() as AddressInfo).port, all }
}

function providerOf (kind: 'socks5' | 'http', port: number): RouteProvider {
  if (kind === 'socks5') return createSocks5Provider({ host: '127.0.0.1', port })
  const entry: ProxyEntry = { scheme: 'http', host: '127.0.0.1', port }
  return { connect: async (host, at, signal) => await connectThroughProxy(entry, host, at, signal) }
}

async function readAll (dialed: DialedSocket): Promise<string> {
  const reader = dialed.readable.getReader()
  let all = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return all
    all += text(value)
  }
}

async function answer (dialed: DialedSocket): Promise<void> {
  const writer = dialed.writable.getWriter()
  await writer.write(new TextEncoder().encode('after your end'))
  await writer.close()
}

describe.each(['socks5', 'http'] as const)('a connection through a proxy (%s) whose far end has ended', (kind) => {
  it('still carries what the app writes, and then its end', async () => {
    const heard = await proxy(kind, (socket, reply) => { socket.write(reply); setTimeout(() => { socket.end('hello') }, 30) })
    const dialed = await dialThroughRoute({ provider: providerOf(kind, heard.port) }, 'far.example', 80, NEVER)
    expect(await readAll(dialed)).toBe('hello')
    await answer(dialed)
    expect(await heard.all).toBe('after your end')
    await dialed.destroy('closed')
  })

  it.each(['hello', ''])('keeps %j and the end that came with the proxy\'s reply, and still carries what the app writes', async (first) => {
    const heard = await proxy(kind, (socket, reply) => { socket.end(Buffer.concat([reply, Buffer.from(first)])) })
    const dialed = await dialThroughRoute({ provider: providerOf(kind, heard.port) }, 'far.example', 80, NEVER)
    expect(await readAll(dialed)).toBe(first)
    await answer(dialed)
    expect(await heard.all).toBe('after your end')
    await dialed.destroy('closed')
  })
})

it('a secure connection through a proxy still carries what the app writes once the far end has ended', async () => {
  const { cert, key } = generateSelfSignedFixture()
  const secureContext = createSecureContext({ cert, key })
  let settle: (all: string) => void = () => {}
  const all = new Promise<string>((resolve) => { settle = resolve })
  const { port } = await proxy('socks5', (socket, reply) => {
    socket.removeAllListeners('data')
    socket.write(reply)
    const tls = new TLSSocket(socket, { isServer: true, secureContext })
    let heard = ''
    tls.on('error', () => {})
    tls.on('data', (chunk) => { heard += chunk.toString() })
    tls.once('end', () => { settle(heard) })
    tls.once('secure', () => { tls.end('hello') })
  })
  const dialed = await dialSecureThroughRoute({ provider: providerOf('socks5', port) }, { host: 'far.example', port: 443 }, { rejectUnauthorized: false }, NEVER)
  expect(await readAll(dialed)).toBe('hello')
  await answer(dialed)
  expect(await all).toBe('after your end')
  await dialed.destroy('closed')
})
