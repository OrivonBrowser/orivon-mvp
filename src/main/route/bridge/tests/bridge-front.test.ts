// The bridge with real sockets: a fake verifier listener, a fake proxy the system names, and a resolver that gives what the test says. A name on the
// integration path never reaches the computer's proxy or DNS; any other host reaches the proxy as `CONNECT name:port`, or an address straight, and a
// proxy that answers 407 switches the sessions back once.

import dns from 'node:dns'
import { connect as netConnect } from 'node:net'
import type { Socket } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NameOutcome } from '../../../../protocols/name-outcome.js'
import { NameRouter } from '../../../../protocols/name-router.js'
import { closeAll, keep, readBytes, startConnectProxy, startEcho } from '../../name-relay/tests/upstream-fixtures.test-helpers.js'
import { createBridgeCounts } from '../bridge-counts.js'
import type { BridgeCounts } from '../bridge-counts.js'
import { startBridgeFront } from '../bridge-front.js'
import type { BridgeFront } from '../bridge-front.js'

const fronts: BridgeFront[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const front of fronts.splice(0)) await front.close()
  await closeAll()
})

interface Rig {
  readonly front: BridgeFront
  readonly counts: BridgeCounts
  readonly signedIn: number[]
  readonly systemAsked: string[]
  readonly directAsked: string[]
  readonly chainAsked: string[]
}

/** `answer` is what the system says for every URL, or a function of the URL. `direct` is what Chromium's resolver gives for a name sent straight. */
async function rig (options: { answer: string | ((url: string) => string), outcome?: NameOutcome, verifier?: number, direct?: readonly string[] }): Promise<Rig> {
  const router = new NameRouter()
  router.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
  const signedIn: number[] = []
  const systemAsked: string[] = []
  const directAsked: string[] = []
  const chainAsked: string[] = []
  const counts = createBridgeCounts(() => true)
  const answerFor = (url: string): string => typeof options.answer === 'function' ? options.answer(url) : options.answer
  const front = await startBridgeFront({
    shared: {
      router,
      askOutcome: async (host) => { chainAsked.push(host); return options.outcome ?? { kind: 'content' } },
      verifierPort: (port) => port === 443 ? options.verifier : undefined
    },
    systemAnswer: async (url) => { systemAsked.push(url); return answerFor(url) },
    engineAnswer: async (url) => { systemAsked.push(url); return answerFor(url) },
    lookupDirect: async (host) => { directAsked.push(host); return options.direct ?? [] },
    onSignIn: () => { signedIn.push(signedIn.length) },
    counts,
    held: (host) => host.endsWith('.mapped')
  })
  fronts.push(front)
  return { front, counts, signedIn, systemAsked, directAsked, chainAsked }
}

async function echoed (socket: Socket): Promise<string> {
  const back = readBytes(socket, 4)
  socket.write('ping')
  return await back
}

/** A CONNECT through the front: the status line, and the socket once it is tunnelled. */
async function connectThrough (front: BridgeFront, target: string, secret: string | null = front.secret): Promise<{ status: string, socket: Socket }> {
  const socket = keep(netConnect({ host: '127.0.0.1', port: front.port }))
  await new Promise<void>((resolve) => { socket.once('connect', resolve) })
  const authorization = secret === null ? '' : `Proxy-Authorization: Basic ${Buffer.from(`${front.username}:${secret}`).toString('base64')}\r\n`
  socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${authorization}\r\n`)
  const head = await new Promise<string>((resolve) => {
    let text = ''
    const onData = (chunk: Buffer): void => {
      text += chunk.toString()
      if (text.includes('\r\n\r\n')) { socket.off('data', onData); resolve(text) }
    }
    socket.on('data', onData)
    socket.once('close', () => { resolve(text) })
  })
  return { status: head.split('\r\n')[0] ?? '', socket }
}

const watchDns = () => vi.spyOn(dns, 'lookup')

describe('the bridge\'s listener', () => {
  it('answers 407 to a caller without its secret before it asks anyone anything, and answers the challenge of its own port alone', async () => {
    const { front, systemAsked, chainAsked } = await rig({ answer: 'DIRECT' })
    expect((await connectThrough(front, 'shop.example:443', null)).status).toBe('HTTP/1.1 407 Proxy Authentication Required')
    expect((await connectThrough(front, 'shop.example:443', 'not the secret')).status).toBe('HTTP/1.1 407 Proxy Authentication Required')
    expect(systemAsked).toEqual([])
    expect(chainAsked).toEqual([])
    expect(front.credentials({ isProxy: true, host: '127.0.0.1', port: front.port })).toEqual({ username: front.username, password: front.secret })
    expect(front.credentials({ isProxy: true, host: '127.0.0.1', port: front.port + 1 })).toBeUndefined()
    expect(front.credentials({ isProxy: false, host: '127.0.0.1', port: front.port })).toBeUndefined()
  })
})

describe('a host on the integration path', () => {
  it('is spliced to the verifier\'s listener, and neither the computer\'s proxy, its resolver nor DNS is asked', async () => {
    const verifier = await startEcho()
    const proxy = await startConnectProxy({ byName: true })
    const spy = watchDns()
    const { front, systemAsked, directAsked, counts } = await rig({ answer: `PROXY 127.0.0.1:${String(proxy.port)}`, verifier: verifier.port })
    const { status, socket } = await connectThrough(front, 'shop.orv:443')
    expect(status).toBe('HTTP/1.1 200 Connection Established')
    expect(await echoed(socket)).toBe('ping')
    expect(proxy.seen).toEqual([])
    expect(systemAsked).toEqual([])
    expect(directAsked).toEqual([])
    expect(spy.mock.calls.map(([host]) => String(host)).filter((host) => host.includes('orv'))).toEqual([])
    expect(counts.reading().integration).toMatchObject({ content: 1, refused: 0 })
    expect(counts.reading().ordinary).toEqual({ carried: 0, direct: 0 })
  })
})

describe('any other host', () => {
  it('reaches the computer\'s proxy as a name, with the system asked about the URL it would have been sent to', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ byName: true, targets: { 'shop.example:443': echo.port } })
    const { front, systemAsked, directAsked, counts } = await rig({ answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
    const { status, socket } = await connectThrough(front, 'shop.example:443')
    expect(status).toBe('HTTP/1.1 200 Connection Established')
    expect(await echoed(socket)).toBe('ping')
    expect(proxy.seen.map((one) => one.requestLine)).toEqual(['CONNECT shop.example:443 HTTP/1.1'])
    expect(systemAsked).toEqual(['https://shop.example/'])
    expect(directAsked).toEqual([])
    expect(counts.reading().ordinary).toEqual({ carried: 1, direct: 0 })
  })

  it('goes straight to an address Chromium\'s resolver gave when the computer sends it direct, and counts it', async () => {
    const echo = await startEcho()
    const { front, directAsked, counts } = await rig({ answer: 'DIRECT', direct: ['127.0.0.1'] })
    // A single label is the computer's own: its loopback address is dialled, as Chromium would.
    const { status, socket } = await connectThrough(front, `intranet:${String(echo.port)}`)
    expect(status).toBe('HTTP/1.1 200 Connection Established')
    expect(await echoed(socket)).toBe('ping')
    expect(directAsked).toEqual(['intranet'])
    expect(counts.reading().ordinary).toEqual({ carried: 1, direct: 1 })
  })

  it('connects a loopback address straight whatever the system answers, as Chromium would have, and does not ask the system about it', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ byName: true })
    const { front, systemAsked, counts } = await rig({ answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
    const { status, socket } = await connectThrough(front, `127.0.0.1:${String(echo.port)}`)
    expect(status).toBe('HTTP/1.1 200 Connection Established')
    expect(await echoed(socket)).toBe('ping')
    expect(proxy.seen).toEqual([])
    expect(systemAsked).toEqual([])
    expect(counts.reading().ordinary).toEqual({ carried: 1, direct: 1 })
  })

  it('refuses a name that is not the computer\'s own when every address it resolves to is this computer\'s, and dials nothing', async () => {
    const echo = await startEcho()
    const { front, counts } = await rig({ answer: 'DIRECT', direct: ['127.0.0.1'] })
    const { status } = await connectThrough(front, `rebind.example:${String(echo.port)}`)
    expect(status).toBe('HTTP/1.1 403 Forbidden')
    expect(echo.connections()).toBe(0)
    expect(counts.reading().refused.inside).toBe(1)
  })

  it('refuses a name Orivon opens itself that no row puts on the integration path, and an onion address, without asking the system', async () => {
    const { front, systemAsked } = await rig({ answer: 'DIRECT' })
    expect((await connectThrough(front, 'page.mapped:443')).status).toBe('HTTP/1.1 403 Forbidden')
    expect((await connectThrough(front, 'hidden.onion:443')).status).toBe('HTTP/1.1 403 Forbidden')
    expect(systemAsked).toEqual([])
  })
})

describe('a proxy of the computer\'s that answers a sign-in', () => {
  it('is told once per connection that met it, and the connection is refused with the bridge\'s own words and never a 407', async () => {
    const proxy = await startConnectProxy({ byName: true, status: 407 })
    const { front, signedIn, counts } = await rig({ answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
    const first = await connectThrough(front, 'shop.example:443')
    const second = await connectThrough(front, 'other.example:443')
    expect(first.status).toBe('HTTP/1.1 502 Bad Gateway')
    expect(second.status).toBe('HTTP/1.1 502 Bad Gateway')
    expect(signedIn).toHaveLength(2)
    expect(counts.reading().signIns).toBe(2)
    expect(counts.reading().refused['sign-in']).toBe(2)
  })
})
