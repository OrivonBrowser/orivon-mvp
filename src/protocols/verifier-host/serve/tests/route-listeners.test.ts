// The verifier's loopback listeners answer the browser's own fronts, which send the run's key ahead of the TLS bytes, and no other connection.
import { createServer, request } from 'node:https'
import { connect, createServer as createRelay } from 'node:net'
import type { AddressInfo, Socket } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { afterEach, describe, expect, it } from 'vitest'
import { createRunCertificate } from '../certificate.js'
import { listenOnRoutes, requireKey } from '../route-listeners.js'
import { ListenerRoutes } from '../route-of.js'

const KEY = 'a'.repeat(64)
const closing: Array<() => void> = []
afterEach(() => { for (const close of closing.splice(0)) close() })

async function serving (key: string | undefined): Promise<{ own: number, routed: number }> {
  const certificate = createRunCertificate()
  const server = createServer({ key: certificate.keyPem, cert: certificate.certPem }, (_req, res) => { res.end('served') })
  requireKey(server, key)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const ports = await listenOnRoutes(server, new ListenerRoutes(), { nym: 0 })
  closing.push(() => { server.closeAllConnections(); server.close() })
  return { own: (server.address() as AddressInfo).port, routed: ports['nym'] as number }
}

/** What a GET over a connection to `port` answers, `first` being sent ahead of the handshake; undefined when the connection is ended unanswered. */
async function get (port: number, first: string | undefined): Promise<string | undefined> {
  const raw: Socket = connect(port, '127.0.0.1')
  raw.on('error', () => {})
  await new Promise<void>((resolve) => { raw.once('connect', resolve) })
  if (first !== undefined) raw.write(first)
  const socket = tlsConnect({ socket: raw, rejectUnauthorized: false })
  return await new Promise((resolve) => {
    const req = request({ createConnection: () => socket, path: '/' }, (res) => {
      let text = ''
      res.on('data', (chunk) => { text += String(chunk) })
      res.on('end', () => { resolve(text); socket.destroy() })
    })
    socket.once('error', () => { resolve(undefined) })
    req.on('error', () => { resolve(undefined) })
    req.end()
  })
}

describe('a loopback listener with a key', () => {
  it('serves a connection that sends the key first, on the own road\'s port and on a tunnel\'s', async () => {
    const { own, routed } = await serving(KEY)
    expect(await get(own, KEY)).toBe('served')
    expect(await get(routed, KEY)).toBe('served')
  })

  it('serves a connection whose key and first bytes arrive together', async () => {
    const { own } = await serving(KEY)
    const relay = createRelay((from) => {
      const to = connect(own, '127.0.0.1')
      from.once('data', (first) => { to.write(Buffer.concat([Buffer.from(KEY), first])); from.pipe(to) })
      to.pipe(from)
      from.on('error', () => {})
      to.on('error', () => {})
      closing.push(() => { from.destroy(); to.destroy() })
    })
    await new Promise<void>((resolve) => { relay.listen(0, '127.0.0.1', resolve) })
    closing.push(() => { relay.close() })
    expect(await get((relay.address() as AddressInfo).port, undefined)).toBe('served')
  })

  it('ends a connection that sends no key, or another', async () => {
    const { own, routed } = await serving(KEY)
    for (const port of [own, routed]) {
      expect(await get(port, undefined)).toBeUndefined()
      expect(await get(port, 'b'.repeat(64))).toBeUndefined()
    }
  })

  it('takes every connection when it was given no key', async () => {
    const { own } = await serving(undefined)
    expect(await get(own, undefined)).toBe('served')
  })
})
