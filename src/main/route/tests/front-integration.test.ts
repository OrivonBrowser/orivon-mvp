// A front with a provider and the `integration` option: a host on the integration path reaches the opener in place of the refusal a held
// name gets, and every other held name keeps it. A front without the option (an app's, a temporary session's) refuses both.

import { createServer as createTcpServer, connect as netConnect } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import type { RouteProvider } from '../../../broker/route/provider.js'
import type { NamePath } from '../../../protocols/name-router.js'
import { FrontRefusal, startRouteFront } from '../front.js'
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
const HELD = new Set(['site.eth', 'site.eth.', 'Site.ETH', 'held.test'])

async function frontWith (extra: Partial<RouteFrontOptions>, provider: RouteProvider): Promise<RouteFront> {
  const started = await startRouteFront({ provider: () => provider, held: (host) => HELD.has(host), pathOf, ...extra })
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

  it('refuses a held name that is not on the integration path as it always did, calling neither the option nor the provider', async () => {
    const asked: string[] = []
    let opened = 0
    const f = await frontWith({ integration: async () => { opened += 1; throw new Error('unused') } }, providerAsking(asked))
    expect((await connectThrough(f, 'held.test:443')).status).toBe('HTTP/1.1 403 Forbidden')
    expect({ opened, asked }).toEqual({ opened: 0, asked: [] })
  })

  it('refuses a host on the path, as a held name, when the front has no integration option', async () => {
    const asked: string[] = []
    const f = await frontWith({}, providerAsking(asked))
    expect((await connectThrough(f, 'site.eth:443')).status).toBe('HTTP/1.1 403 Forbidden')
    expect(asked).toEqual([])
  })

  it('still sends a name that is neither held nor on the path through the provider', async () => {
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
    const f = await frontWith({ pathOf: () => 'integration', held: () => true, integration: async () => { opened += 1; throw new Error('unused') } }, providerAsking([]))
    expect((await connectThrough(f, 'vitalik.eth.:443')).status).toBe('HTTP/1.1 403 Forbidden')
    expect(opened).toBe(0)
  })
})
