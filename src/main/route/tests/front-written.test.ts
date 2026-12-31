// A plain http request for the host of a name written with a sign, through a real front over the integration opener: the server is asked by the written name,
// a redirect to another written name is followed to its host, and a name that holds content, or nothing, is sent on to https.

import { createServer, request as httpRequest } from 'node:http'
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http'
import { connect as netConnect } from 'node:net'
import type { AddressInfo, Socket } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NAME_FORMS } from '../../../protocols/name-forms.js'
import type { NameOutcome } from '../../../protocols/name-outcome.js'
import { NameRouter } from '../../../protocols/name-router.js'
import { DIRECT_ROUTE } from '../../../protocols/route-pace.js'
import { createAskLimit } from '../ask-limit.js'
import { startRouteFront } from '../front.js'
import type { FrontTarget, RouteFront } from '../front.js'
import { hostLocation } from '../front-written.js'
import { createFrontCounts } from '../integration-counts.js'
import { createIntegrationOpener } from '../integration-opener.js'
import { RelayRefusal } from '../name-relay/relay-failures.js'

const HOST = 'alice--place.ox'
const ADDRESS = '93.184.216.34'
const cleanups: Array<() => Promise<void> | void> = []

beforeEach(() => { NAME_FORMS.set([{ namespace: '.ox', sign: '@', places: ['between', 'before'], row: 'r', by: 'b' }]) })
afterEach(async () => {
  NAME_FORMS.set([])
  while (cleanups.length > 0) await cleanups.pop()?.()
})

async function server (location?: string): Promise<{ port: number, seen: IncomingHttpHeaders[] }> {
  const seen: IncomingHttpHeaders[] = []
  const made = createServer((req, res) => {
    seen.push(req.headers)
    res.writeHead(location === undefined ? 200 : 302, location === undefined ? {} : { Location: location }).end('served')
  })
  await new Promise<void>((resolve) => { made.listen(0, '127.0.0.1', resolve) })
  cleanups.push(async () => { made.closeAllConnections(); await new Promise<void>((resolve) => { made.close(() => { resolve() }) }) })
  return { port: (made.address() as AddressInfo).port, seen }
}

async function pausedTo (port: number): Promise<Socket> {
  return await new Promise((resolve, reject) => {
    const socket = netConnect({ host: '127.0.0.1', port })
    socket.once('connect', () => { socket.pause(); resolve(socket) })
    socket.once('error', reject)
  })
}

interface Rig { readonly front: RouteFront, readonly router: NameRouter, readonly verifier: number[], readonly dialled: FrontTarget[], readonly engine: FrontTarget[], readonly refused: string[] }

async function rig (outcome: NameOutcome, serverPort = 0, engineMissing = false): Promise<Rig> {
  const router = new NameRouter()
  router.setGroups([{ key: '.ox', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
  const verifier: number[] = []
  const dialled: FrontTarget[] = []
  const engine: FrontTarget[] = []
  const refused: string[] = []
  const opener = createIntegrationOpener({ router, askOutcome: async () => outcome, verifierPort: (port) => port === 443 ? 4443 : undefined, dialVerifier: async (port) => { verifier.push(port); return await pausedTo(serverPort) }, refused: (host, _port, reason) => { refused.push(`${host}:${reason}`) } })
  const front = await startRouteFront({
    open: async (target) => await opener(target, {
      counts: createFrontCounts('name'),
      pace: DIRECT_ROUTE,
      tunnel: undefined,
      asks: createAskLimit(),
      dialAddress: async (asked) => { dialled.push(asked); return await pausedTo(serverPort) },
      dialEngine: async (asked) => {
        engine.push(asked)
        if (engineMissing) throw new RelayRefusal('not-found')
        return await pausedTo(serverPort)
      }
    })
  })
  cleanups.push(async () => { await front.close() })
  return { front, router, verifier, dialled, engine, refused }
}

async function ask (front: RouteFront, url: string, method = 'GET'): Promise<IncomingMessage> {
  return await new Promise((resolve, reject) => {
    const made = httpRequest({ host: '127.0.0.1', port: front.port, method, path: url, agent: false, headers: { 'proxy-authorization': `Basic ${Buffer.from(`${front.username}:${front.secret}`).toString('base64')}`, host: new URL(url).host } }, (res) => { res.resume(); resolve(res) })
    made.on('error', reject)
    made.end()
  })
}

const ADDRESSED: NameOutcome = { kind: 'address', addresses: [ADDRESS] }

describe('a plain request to the server of a written name', () => {
  it('names the written name in Host, and asks the road about the address with no path', async () => {
    const at = await server()
    const { front, dialled } = await rig(ADDRESSED, at.port)
    expect((await ask(front, `http://${HOST}/page?q=1`)).statusCode).toBe(200)
    expect(at.seen.map((headers) => headers.host)).toEqual(['alice@place'])
    expect(dialled.map(({ url }) => url)).toEqual([`http://${HOST}/`])
  })

  it.each([
    ['http://bob@place/x?y#z', 'http://bob--place.ox/x?y#z'],
    ['//@place/x', '//place.ox/x'],
    ['https://bob@place', 'https://bob--place.ox'],
    ['http://bob.example/x', 'http://bob.example/x'],
    ['/relative@place', '/relative@place']
  ])('turns the redirect %s into %s', async (given, expected) => {
    const at = await server(given)
    const { front } = await rig(ADDRESSED, at.port)
    expect((await ask(front, `http://${HOST}/`)).headers.location).toBe(expected)
  })

  it('leaves the Host and the redirect of a server that stands for no written name as they are', async () => {
    const at = await server('http://bob@place/x')
    const { front } = await rig(ADDRESSED, at.port)
    const answer = await ask(front, 'http://www.alice.ox/')
    expect(answer.headers.location).toBe('http://bob@place/x')
    expect(at.seen.map((headers) => headers.host)).toEqual(['www.alice.ox'])
  })

  it.each([
    ['content', { kind: 'content' } as NameOutcome],
    ['nothing', { kind: 'stop', reason: 'not-found' } as NameOutcome]
  ])('sends a GET or HEAD for a name that holds %s on to https, without asking a server', async (_name, outcome) => {
    const { front, dialled, engine, refused } = await rig(outcome)
    for (const method of ['GET', 'HEAD']) {
      const answer = await ask(front, `http://${HOST}/a/b?c=1`, method)
      expect(answer.statusCode).toBe(307)
      expect(answer.headers.location).toBe(`https://${HOST}/a/b?c=1`)
      expect(answer.headers['cache-control']).toBe('no-store')
    }
    expect([...dialled, ...engine]).toEqual([])
    expect(refused).toEqual([])
  })

  it('carries the plain request of a name that had no answer a moment ago, at the first try', async () => {
    const at = await server()
    const { front, router } = await rig(ADDRESSED, at.port)
    router.record(HOST, 'content', undefined)
    expect((await ask(front, `http://${HOST}/`)).statusCode).toBe(200)
  })

  it('hands an https connection for a name at a server to the verifier, and never dials the server for it', async () => {
    const at = await server()
    const { front, verifier, dialled } = await rig(ADDRESSED, at.port)
    const connectTo = async (host: string): Promise<string> => {
      const socket = netConnect({ host: '127.0.0.1', port: front.port })
      cleanups.push(() => { socket.destroy() })
      socket.write(`CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}:443\r\nProxy-Authorization: Basic ${Buffer.from(`${front.username}:${front.secret}`).toString('base64')}\r\n\r\n`)
      return await new Promise<string>((resolve) => { socket.once('data', (chunk: Buffer) => { resolve(chunk.toString()) }) })
    }
    expect(await connectTo(HOST)).toMatch(/^HTTP\/1\.1 200/)
    expect([verifier, dialled]).toEqual([[4443], []])
    expect(await connectTo('www.alice.ox')).toMatch(/^HTTP\/1\.1 200/)
    expect([verifier.length, dialled.length]).toEqual([1, 1])
  })

  it('refuses any other method for such a name, never redirecting a body', async () => {
    const { front } = await rig({ kind: 'content' })
    const answer = await ask(front, `http://${HOST}/`, 'POST')
    expect(answer.statusCode).toBe(403)
    expect(answer.headers.location).toBeUndefined()
  })

  it('sends on to https a name the engine order finds nowhere', async () => {
    const { front } = await rig({ kind: 'engine' }, 0, true)
    expect((await ask(front, `http://${HOST}/`)).statusCode).toBe(307)
  })

  it('keeps refusing a tunnel to port 80 of content, and a plain request for a host that is no written name', async () => {
    const { front } = await rig({ kind: 'content' })
    const socket = netConnect({ host: '127.0.0.1', port: front.port })
    cleanups.push(() => { socket.destroy() })
    socket.write(`CONNECT ${HOST}:80 HTTP/1.1\r\nHost: ${HOST}:80\r\nProxy-Authorization: Basic ${Buffer.from(`${front.username}:${front.secret}`).toString('base64')}\r\n\r\n`)
    const head = await new Promise<string>((resolve) => { socket.once('data', (chunk: Buffer) => { resolve(chunk.toString()) }) })
    expect(head).toMatch(/^HTTP\/1\.1 403/)
    NAME_FORMS.set([])
    const answer = await ask(front, `http://${HOST}/`)
    expect(answer.statusCode).toBe(403)
    expect(answer.headers.location).toBeUndefined()
  })
})

describe('a redirect value', () => {
  it('is rewritten only when its authority is a written name in force', () => {
    expect(hostLocation('HTTP://bob@place/x', HOST)).toBe('HTTP://bob--place.ox/x')
    for (const value of ['http://user:pw@place/', 'http://bob@place:8080/', 'http://bob@place.example/', 'bob@place', 'ftp://bob@place/']) expect(hostLocation(value, HOST)).toBe(value)
  })
})

describe('a redirect where two resolvers write their names with one sign', () => {
  const second = { namespace: '.fox', sign: '@', places: ['between'], row: 's', by: 's' } as const

  it('stays in the name system of the server that answered', () => {
    NAME_FORMS.set([...NAME_FORMS.all(), second])
    expect(hostLocation('http://bob@place/x', 'alice--place.ox')).toBe('http://bob--place.ox/x')
    expect(hostLocation('http://bob@place/x', 'alice--place.fox')).toBe('http://bob--place.fox/x')
  })

  it('goes to another name system by that one\'s own sign', () => {
    NAME_FORMS.set([...NAME_FORMS.all(), { ...second, sign: '~' }])
    expect(hostLocation('http://bob~place/x', 'alice--place.ox')).toBe('http://bob--place.fox/x')
  })
})
