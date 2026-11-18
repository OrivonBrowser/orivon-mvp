// A front with a provider and the `integration` option: a host on the integration path reaches the opener in place of the refusal it gets
// otherwise, and every other host goes through the provider. A front without the option (an app's, a temporary session's) refuses a host on the path.

import { createServer as createTcpServer, connect as netConnect } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import type { RouteProvider } from '../../../broker/route/provider.js'
import { NameRouter } from '../../../protocols/name-router.js'
import type { NamePath } from '../../../protocols/name-router.js'
import { EARLY_LIMIT_BYTES, FrontRefusal, startRouteFront } from '../front.js'
import type { FrontTarget, RouteFront, RouteFrontOptions } from '../front.js'

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
})

async function echoServer (): Promise<number> {
  const server: Server = createTcpServer((socket) => { socket.on('error', () => {}); socket.on('data', (chunk) => socket.write(chunk)) })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const open = new Set<Socket>()
  server.on('connection', (socket) => { open.add(socket); socket.on('close', () => open.delete(socket)) })
  cleanups.push(async () => {
    for (const socket of open) socket.destroy()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  })
  return (server.address() as AddressInfo).port
}

async function pausedTo (port: number): Promise<Socket> {
  return await new Promise((resolve, reject) => {
    const socket = netConnect({ host: '127.0.0.1', port })
    socket.once('connect', () => { socket.pause(); resolve(socket) })
    socket.once('error', reject)
  })
}

const INTEGRATION_HOSTS = new Set(['site.eth', 'site.eth.', 'Site.ETH'])
const pathOf = (host: string): NamePath => INTEGRATION_HOSTS.has(host) ? 'integration' : 'engine'

async function frontWith (extra: Partial<RouteFrontOptions>, provider: RouteProvider): Promise<RouteFront> {
  const started = await startRouteFront({ provider: () => provider, pathOf, ...extra })
  cleanups.push(async () => { await started.close() })
  return started
}

const basic = (f: RouteFront): string => `Basic ${Buffer.from(`${f.username}:${f.secret}`).toString('base64')}`

async function connectThrough (f: RouteFront, target: string): Promise<{ status: string, socket: Socket }> {
  const socket = netConnect({ host: '127.0.0.1', port: f.port })
  cleanups.push(() => { socket.destroy() })
  await new Promise<void>((resolve) => { socket.once('connect', resolve) })
  socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\nProxy-Authorization: ${basic(f)}\r\n\r\n`)
  const head = await new Promise<string>((resolve) => {
    let text = ''
    const onData = (chunk: Buffer): void => {
      text += chunk.toString()
      if (text.includes('\r\n\r\n')) { socket.off('data', onData); resolve(text) }
    }
    socket.on('data', onData)
    socket.on('close', () => { resolve(text) })
  })
  return { status: head.split('\r\n')[0] ?? '', socket }
}

function providerAsking (asked: string[]): RouteProvider {
  return { connect: async (host, port) => { asked.push(`${host}:${String(port)}`); throw new Error('unreachable') } }
}

describe('a front that carries hosts on the integration path', () => {
  it('opens a host on that path through the integration option, and never through its provider', async () => {
    const asked: string[] = []
    const seen: FrontTarget[] = []
    const echo = await echoServer()
    const f = await frontWith({ integration: async (target) => { seen.push(target); return await pausedTo(echo) } }, providerAsking(asked))

    const { status, socket } = await connectThrough(f, 'site.eth:443')
    const echoed = new Promise<string>((resolve) => { socket.once('data', (chunk: Buffer) => { resolve(chunk.toString()) }) })
    socket.write('ping')

    expect(status).toBe('HTTP/1.1 200 Connection Established')
    expect(await echoed).toBe('ping')
    expect(seen.map(({ host, port, url }) => ({ host, port, url }))).toEqual([{ host: 'site.eth', port: 443, url: 'https://site.eth/' }])
    expect(asked).toEqual([])
  })

  it('refuses a host on the path when the front has no integration option', async () => {
    const asked: string[] = []
    const f = await frontWith({}, providerAsking(asked))
    expect((await connectThrough(f, 'site.eth:443')).status).toBe('HTTP/1.1 403 Forbidden')
    expect(asked).toEqual([])
  })

  it('still sends a name that is not on the path through the provider', async () => {
    const asked: string[] = []
    let opened = 0
    const f = await frontWith({ integration: async () => { opened += 1; throw new Error('unused') } }, providerAsking(asked))
    expect((await connectThrough(f, 'plain.test:443')).status).toBe('HTTP/1.1 502 Bad Gateway')
    expect({ opened, asked }).toEqual({ opened: 0, asked: ['plain.test:443'] })
  })

  it('answers with the status of the opener\'s refusal, and 502 for a failure that gave none', async () => {
    const outcomes: Array<() => never> = [
      () => { throw new FrontRefusal(504, 'Too slow.') },
      () => { throw new FrontRefusal(403, 'Not here.') },
      () => { throw new Error('connect ECONNREFUSED') }
    ]
    const f = await frontWith({ integration: async () => { outcomes.shift()?.(); throw new Error('unused') } }, providerAsking([]))
    const statuses: string[] = []
    for (let one = 0; one < 3; one += 1) statuses.push((await connectThrough(f, 'site.eth:443')).status)
    expect(statuses).toEqual(['HTTP/1.1 504 Gateway Timeout', 'HTTP/1.1 403 Forbidden', 'HTTP/1.1 502 Bad Gateway'])
  })

  it('refuses the root-dot spelling of a name a protocol serves, in its own words, before the option is called', async () => {
    let opened = 0
    const f = await frontWith({ pathOf: () => 'integration', integration: async () => { opened += 1; throw new Error('unused') } }, providerAsking([]))
    expect((await connectThrough(f, 'vitalik.eth.:443')).status).toBe('HTTP/1.1 403 Forbidden')
    expect(opened).toBe(0)
  })
})

// A domain whose row was revoked, or any name once every other name has a chain, is on the path and holds no row of its own. A front that has no way
// to carry such a host still must not hand it to its route, whose far end would look the name up.
describe('a front that cannot carry a host on the integration path', () => {
  const UNROWED = 'shop.foo'
  const table = new NameRouter()
  table.setGroups([{ key: '.foo', rows: [{ kind: 'integration', id: 'resolver', state: 'revoked' }] }])
  const ahead = { pathOf: (host: string): NamePath => table.pathOf(host) } as const

  it('refuses it though no row of its own holds it, and its route is never asked: an app\'s or a temporary session\'s front', async () => {
    const asked: string[] = []
    const f = await frontWith(ahead, providerAsking(asked))
    expect((await connectThrough(f, `${UNROWED}:443`)).status).toBe('HTTP/1.1 403 Forbidden')
    expect((await connectThrough(f, `SHOP.FOO.:443`)).status).toBe('HTTP/1.1 403 Forbidden')
    expect(asked).toEqual([])
  })

  it('refuses a plain http request for it with a page, and asks the route nothing', async () => {
    const asked: string[] = []
    const f = await frontWith(ahead, providerAsking(asked))
    const response = await new Promise<string>((resolve, reject) => {
      const socket = netConnect({ host: '127.0.0.1', port: f.port }, () => { socket.write(`GET http://${UNROWED}/ HTTP/1.1\r\nHost: ${UNROWED}\r\nProxy-Authorization: ${basic(f)}\r\nConnection: close\r\n\r\n`) })
      let text = ''
      socket.on('data', (chunk: Buffer) => { text += chunk.toString() })
      socket.on('close', () => { resolve(text) })
      socket.on('error', reject)
      cleanups.push(() => { socket.destroy() })
    })
    expect(response).toMatch(/^HTTP\/1\.1 403 /)
    expect(asked).toEqual([])
  })

  it('still carries a host that is on the engine path through the route', async () => {
    const asked: string[] = []
    const f = await frontWith(ahead, providerAsking(asked))
    expect((await connectThrough(f, 'plain.test:443')).status).toBe('HTTP/1.1 502 Bad Gateway')
    expect(asked).toEqual(['plain.test:443'])
  })

  it('carries a name under a found domain through the route though a group of every name puts the rest on the path: the chain is never asked about it', async () => {
    const asked: string[] = []
    let opened = 0
    const router = new NameRouter()
    router.setGroups([
      { key: '*', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] },
      { key: '.tunnelled', rows: [{ kind: 'engine', id: 'found:.tunnelled', state: 'on' }] }
    ])
    const foundPath = { pathOf: (host: string): NamePath => router.pathOf(host) }
    const withOption = await frontWith({ ...foundPath, integration: async () => { opened += 1; throw new Error('unused') } }, providerAsking(asked))
    expect((await connectThrough(withOption, 'shop.tunnelled:443')).status).toBe('HTTP/1.1 502 Bad Gateway')
    expect((await connectThrough(withOption, 'a.b.TUNNELLED:443')).status).toBe('HTTP/1.1 502 Bad Gateway')
    expect({ opened, asked }).toEqual({ opened: 0, asked: ['shop.tunnelled:443', 'a.b.TUNNELLED:443'] })
    const bare = await frontWith(foundPath, providerAsking(asked))
    expect((await connectThrough(bare, 'shop.tunnelled:443')).status).toBe('HTTP/1.1 502 Bad Gateway')
  })

  it('looks a name up like any name on the route when no domain is found for it: a group of every name decides it', async () => {
    const opened: string[] = []
    const everyName = { pathOf: (): NamePath => 'integration' } as const
    const withOption = await frontWith({ ...everyName, integration: async (target) => { opened.push(target.host); throw new Error('unused') } }, providerAsking([]))
    expect((await connectThrough(withOption, 'shop.tunnelled:443')).status).toBe('HTTP/1.1 502 Bad Gateway')
    expect(opened).toEqual(['shop.tunnelled'])
  })
})

/** An `open` that waits to be handed its socket, and a promise that it was called. */
function heldOpen (): { open: () => Promise<Socket>, called: Promise<void>, release: (socket: Socket) => void } {
  let release: (socket: Socket) => void = () => {}
  let called: () => void = () => {}
  const wasCalled = new Promise<void>((resolve) => { called = resolve })
  return { open: async () => { called(); return await new Promise<Socket>((resolve) => { release = resolve }) }, called: wasCalled, release: (socket) => { release(socket) } }
}

describe('what a client sends before its tunnel is open', () => {
  it('is kept for the tunnel up to a bound, and the connection is ended beyond it', async () => {
    const held = heldOpen()
    const f = await frontWith({ open: held.open }, providerAsking([]))
    const socket = netConnect({ host: '127.0.0.1', port: f.port })
    cleanups.push(() => { socket.destroy() })
    socket.on('error', () => {})
    await new Promise<void>((resolve) => { socket.once('connect', resolve) })
    const closed = new Promise<void>((resolve) => { socket.once('close', () => { resolve() }) })
    socket.write(`CONNECT site.test:443 HTTP/1.1\r\nHost: site.test:443\r\nProxy-Authorization: ${basic(f)}\r\n\r\n`)
    await held.called
    socket.write(Buffer.alloc(EARLY_LIMIT_BYTES + 1))
    await closed
    expect(socket.destroyed).toBe(true)
  })

  it('reaches the target when it stays under the bound', async () => {
    const echo = await echoServer()
    const held = heldOpen()
    const f = await frontWith({ open: held.open }, providerAsking([]))
    const socket = netConnect({ host: '127.0.0.1', port: f.port })
    cleanups.push(() => { socket.destroy() })
    await new Promise<void>((resolve) => { socket.once('connect', resolve) })
    socket.write(`CONNECT site.test:443 HTTP/1.1\r\nHost: site.test:443\r\nProxy-Authorization: ${basic(f)}\r\n\r\n`)
    socket.write('early')
    await held.called
    const reply = new Promise<string>((resolve) => {
      let text = ''
      socket.on('data', (chunk: Buffer) => { text += chunk.toString(); if (text.endsWith('early')) resolve(text) })
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    held.release(await pausedTo(echo))
    expect(await reply).toContain('early')
  })
})
