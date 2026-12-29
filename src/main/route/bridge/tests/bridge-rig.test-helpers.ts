// The bridge started over fakes, for the tests of its listener: what the system answers, what Chromium's resolver gives and what the name chain
// says are the test's, and every question the bridge asked is kept. Not *.test.ts, so vitest does not collect it as a suite.

import { connect as netConnect } from 'node:net'
import type { Socket } from 'node:net'
import { createServer } from 'node:http'
import type { IncomingHttpHeaders } from 'node:http'
import type { NameOutcome } from '../../../../protocols/name-outcome.js'
import { NameRouter } from '../../../../protocols/name-router.js'
import { keep, listening, readBytes } from '../../../../broker/route/tests/proxy-upstream-fixtures.test-helpers.js'
import { createBridgeCounts } from '../bridge-counts.js'
import type { BridgeCounts } from '../bridge-counts.js'
import { startBridgeFront } from '../bridge-front.js'
import type { BridgeFront } from '../bridge-front.js'

const fronts: BridgeFront[] = []

/** Closes every bridge started since the last call. */
export async function closeFronts (): Promise<void> {
  for (const front of fronts.splice(0)) await front.close()
}

export interface Rig {
  readonly front: BridgeFront
  readonly counts: BridgeCounts
  /** One entry per sign-in the bridge met: whether the proxy's challenge was one only a connection can answer. */
  readonly signedIn: boolean[]
  readonly systemAsked: string[]
  readonly directAsked: string[]
  readonly chainAsked: string[]
}

/** `answer` is what the system says for every URL, or a function of the URL. `direct` is what Chromium's resolver gives for a name sent straight. */
export async function rig (options: { answer: string | ((url: string) => string), outcome?: NameOutcome, verifier?: number, direct?: readonly string[], found?: (host: string) => boolean }): Promise<Rig> {
  const router = new NameRouter()
  router.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
  const signedIn: boolean[] = []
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
    onSignIn: (connectionBased) => { signedIn.push(connectionBased) },
    counts,
    ...(options.found === undefined ? {} : { found: options.found })
  })
  fronts.push(front)
  return { front, counts, signedIn, systemAsked, directAsked, chainAsked }
}

export async function echoed (socket: Socket): Promise<string> {
  const back = readBytes(socket, 4)
  socket.write('ping')
  return await back
}

const authorizationOf = (front: BridgeFront, secret: string | null): string => secret === null ? '' : `Proxy-Authorization: Basic ${Buffer.from(`${front.username}:${secret}`).toString('base64')}\r\n`

/** A CONNECT through the front: the status line, and the socket once it is tunnelled. */
export async function connectThrough (front: BridgeFront, target: string, secret: string | null = front.secret): Promise<{ status: string, socket: Socket }> {
  const socket = keep(netConnect({ host: '127.0.0.1', port: front.port }))
  await new Promise<void>((resolve) => { socket.once('connect', resolve) })
  socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${authorizationOf(front, secret)}\r\n`)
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

/** A plain http request through the front, in absolute form as Chromium sends one to a proxy: the whole answer, as text. */
export async function getThrough (front: BridgeFront, url: string, secret: string | null = front.secret): Promise<{ status: string, text: string }> {
  const socket = keep(netConnect({ host: '127.0.0.1', port: front.port }))
  await new Promise<void>((resolve) => { socket.once('connect', resolve) })
  socket.write(`GET ${url} HTTP/1.1\r\nHost: ${new URL(url).host}\r\n${authorizationOf(front, secret)}Connection: close\r\n\r\n`)
  const text = await new Promise<string>((resolve) => {
    let received = ''
    socket.on('data', (chunk: Buffer) => { received += chunk.toString('latin1') })
    socket.once('close', () => { resolve(received) })
  })
  return { status: text.split('\r\n')[0] ?? '', text }
}

export interface PlainProxy {
  readonly port: number
  /** Each plain request as the proxy was sent it: its request line and its headers (names in lower case). */
  readonly requests: Array<{ readonly line: string, readonly headers: IncomingHttpHeaders }>
  /** The target of each `CONNECT` it was asked for, which it refuses. */
  readonly connects: string[]
}

/** An HTTP proxy that carries plain http as a stock one does: it answers a plain request with `status`, `body` and one `Proxy-Authenticate` header for each of `challenges`, and refuses a `CONNECT` to any port but 443. */
export async function startPlainProxy (answer: { readonly status: number, readonly body: string, readonly challenges?: readonly string[], readonly connectAsks?: boolean } = { status: 200, body: 'from the proxy' }): Promise<PlainProxy> {
  const requests: PlainProxy['requests'] = []
  const connects: string[] = []
  const server = createServer((request, response) => {
    requests.push({ line: `${request.method ?? ''} ${request.url ?? ''} HTTP/${request.httpVersion}`, headers: request.headers })
    response.writeHead(answer.status, { 'content-type': 'text/plain', connection: 'close', ...(answer.challenges === undefined ? {} : { 'proxy-authenticate': [...answer.challenges] }) }).end(answer.body)
  })
  server.on('connect', (request, socket) => {
    socket.on('error', () => {})
    connects.push(request.url ?? '')
    // A proxy that asks for a sign-in asks it of a `CONNECT` too; `connectAsks: false` is a 407 that only the plain request met.
    const asks = answer.status === 407 && answer.connectAsks !== false
    const challenges = (answer.challenges ?? []).map((challenge) => `Proxy-Authenticate: ${challenge}\r\n`).join('')
    socket.end(`HTTP/1.1 ${asks ? `407 Proxy Authentication Required\r\n${challenges}` : '403 Forbidden\r\n'}Content-Length: 0\r\n\r\n`)
  })
  return { port: await listening(server), requests, connects }
}
