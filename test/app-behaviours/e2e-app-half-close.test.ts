// A connection whose peer has ended its own side first, as `nc -N` and every protocol that marks the end of a request that way
// does: what the app writes after that still arrives, on a connection it made and on one it took, plain and secure. And what
// ends such a connection: the app's close, though the peer never leaves, and a withdrawn grant. Beside them, what a port nobody
// listens on answers. The far end is this process.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-half-close.test.ts
import { connect, createServer } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { connect as tlsConnect, createServer as createTlsServer } from 'node:tls'
import type { ConnectionOptions } from 'node:tls'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { generateSelfSignedFixture } from '../../src/broker/adapters/tests/tls-adapter.test-helpers.js'
import type { Orivon, TcpServer, TcpSocket } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { appManifest, grantApp, pageCall, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'

const RANGE = '47600-47700'
const certificate = generateSelfSignedFixture()

let app: ElectronApplication
let chrome: Page
let server: AppServer
let view: Page
let connectGrant: string
/** Two ports of this computer nobody listens on: the grant names the first alone. */
let closedPorts: number[]
const taken: Socket[] = []
/** What each connection the app made heard from it, once the app has ended its side too. */
const heard: string[] = []

/** Says `question` and ends its side at once, then hears the app out. */
function ask (socket: Socket): void {
  taken.push(socket)
  socket.on('error', () => {})
  let all = ''
  socket.on('data', (chunk) => { all += String(chunk) })
  socket.on('end', () => { heard.push(all) })
  socket.end('question')
}
const plain = createServer({ allowHalfOpen: true }, ask)
const secure = createTlsServer({ ...certificate, allowHalfOpen: true }, ask)

const portOf = (of: Server): number => (of.address() as AddressInfo).port

beforeAll(async () => {
  for (const one of [plain, secure]) await new Promise<void>((resolve) => { one.listen(0, '127.0.0.1', resolve) })
  const launched = await launchShell({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'] })
  app = launched.app
  chrome = launched.chrome
  server = await startAppServer()
  const probes = [createServer(), createServer()]
  for (const one of probes) await new Promise<void>((resolve) => { one.listen(0, '127.0.0.1', resolve) })
  closedPorts = probes.map(portOf)
  for (const one of probes) one.close()
  // The blanket pattern beside them: it covers no address of this computer.
  const tcp = ['*:*', `127.0.0.1:${String(portOf(plain))}`, `127.0.0.1:${String(closedPorts[0])}`]
  const https = [`localhost:${String(portOf(secure))}`]
  const manifest = appManifest('half-close', { net: { tcp: { listen: { local: [RANGE] }, connect: tcp }, https: { connect: https } } })
  await grantApp(app, server.origin, manifest, [{ capability: 'tcp.listen.local', patterns: [RANGE] }, { capability: 'https.connect', patterns: https }])
  connectGrant = await app.evaluate(async (_electron, request) => {
    return (await (globalThis as unknown as { __orivonDevGrant: (request: unknown) => Promise<{ id: string }> }).__orivonDevGrant(request)).id
  }, { origin: server.origin, manifest, capability: 'tcp.connect', patterns: tcp })
  view = await visit(app, chrome, `${server.origin}/`)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await server.close()
  for (const socket of taken) socket.destroy()
  plain.close()
  secure.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Dials, reads the peer to its end, then answers it in two writes with a pause between. */
async function dialAndAnswer (secured: boolean, port: number): Promise<string> {
  return await pageCall(server, view, async (withTls: boolean, to: number) => {
    const { net } = (globalThis as unknown as { orivon: Orivon }).orivon
    const socket = withTls ? await net.connectSecure({ host: 'localhost', port: to, rejectUnauthorized: false }) : await net.connect({ host: '127.0.0.1', port: to })
    const reader = socket.readable.getReader()
    let read = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      read += new TextDecoder().decode(value)
    }
    const writer = socket.writable.getWriter()
    await writer.write(new TextEncoder().encode('an answer '))
    await new Promise((resolve) => { setTimeout(resolve, 200) })
    await writer.write(new TextEncoder().encode('after your end'))
    await writer.close()
    await socket.closed
    return read
  }, secured, port)
}

it('[app:tcp-answer-after-the-peer-has-ended] connections made and taken, plain and secure, carry what the app writes once the peer has ended its side', async () => {
  const before = heard.length
  for (const secured of [false, true]) expect(await dialAndAnswer(secured, portOf(secured ? secure : plain)), secured ? 'secure' : 'plain').toBe('question')
  await expect.poll(() => heard.length).toBe(before + 2)
  expect(heard.slice(before)).toEqual(['an answer after your end', 'an answer after your end'])

  for (const secured of [false, true]) {
    const port = await pageCall(server, view, async (withTls: boolean, identity: { cert: string, key: string }) => {
      const { net } = (globalThis as unknown as { orivon: Orivon }).orivon
      const listener = withTls ? await net.listenSecure({ port: 0, scope: 'local', ...identity }) : await net.listen({ port: 0, scope: 'local' })
      const connections = (listener.connections as ReadableStream<TcpSocket>).getReader()
      void (async () => {
        const { value: socket } = await connections.read()
        if (socket === undefined) return
        const reader = socket.readable.getReader()
        let read = ''
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          read += new TextDecoder().decode(value)
        }
        const writer = socket.writable.getWriter()
        await writer.write(new TextEncoder().encode(`you said ${read}`))
        await writer.close()
      })()
      ;(globalThis as unknown as { listener: unknown }).listener = listener
      return listener.localPort
    }, secured, { cert: certificate.cert, key: certificate.key })

    const answer = await new Promise<string>((resolve, reject) => {
      const client = secured
        ? tlsConnect({ host: '127.0.0.1', port, rejectUnauthorized: false, allowHalfOpen: true } as ConnectionOptions, () => { client.end('everything') })
        : connect({ host: '127.0.0.1', port, allowHalfOpen: true }, () => { client.end('everything') })
      let all = ''
      client.on('data', (chunk) => { all += String(chunk) })
      client.once('end', () => { resolve(all) })
      client.once('error', reject)
    })
    expect(answer, secured ? 'secure' : 'plain').toBe('you said everything')
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:tcp-closed-port-refuses-where-granted] a port of this computer nobody listens on is refused as the system refuses it where the grant names it, and denied where it does not, `*:*` included', async () => {
  const answers = await pageCall(server, view, async (ports: number[]) => {
    const { net } = (globalThis as unknown as { orivon: Orivon }).orivon
    return await Promise.all(ports.map(async (port) => await net.connect({ host: '127.0.0.1', port }).then(() => 'connected', ({ code, platformCode }: { code: string, platformCode?: string }) => ({ code, platformCode }))))
  }, closedPorts)
  expect(answers).toEqual([{ code: 'unreachable', platformCode: 'ECONNREFUSED' }, { code: 'denied', platformCode: undefined }])
}, QA_TEST_TIMEOUT_MS)

it('closing a listener ends the half closed connection it took, and the app is told at once', async () => {
  const port = await pageCall(server, view, async () => {
    const { net } = (globalThis as unknown as { orivon: Orivon }).orivon
    const listener = await net.listen({ port: 0, scope: 'local' })
    const next = (listener.connections as ReadableStream<TcpSocket>).getReader().read()
    ;(globalThis as unknown as { held: unknown }).held = { listener, next }
    return listener.localPort
  })
  const client = connect({ host: '127.0.0.1', port, allowHalfOpen: true })
  taken.push(client)
  const ended = new Promise<string>((resolve) => { client.once('end', () => { resolve('end') }); client.once('error', (error: NodeJS.ErrnoException) => { resolve(String(error.code)) }) })
  client.resume()
  client.end('question')
  const told = await pageCall(server, view, async () => {
    const { listener, next } = (globalThis as unknown as { held: { listener: TcpServer, next: Promise<{ value: TcpSocket }> } }).held
    const { value: socket } = await next
    const reader = socket.readable.getReader()
    while (!(await reader.read()).done);
    const within = async (what: Promise<string>): Promise<string> => await Promise.race([what, new Promise<string>((resolve) => { setTimeout(() => { resolve('still waiting') }, 5000) })])
    const listening = await within(listener.close().then(() => 'closed'))
    const connection = await within(socket.closed.then(() => 'closed', (error: { code: string }) => error.code))
    const write = await within(socket.writable.getWriter().write(new Uint8Array(1)).then(() => 'taken', (error: { code: string }) => error.code))
    return { listening, connection, write }
  })
  expect(told).toEqual({ listening: 'closed', connection: 'closed', write: 'closed' })
  expect(await ended).toBe('end')
}, QA_TEST_TIMEOUT_MS)

/** Reads `socket` to its end, then goes on sending: how the system answers, and whether it did so within a second and a half. */
async function sendsOn (socket: Socket): Promise<string> {
  const refused = new Promise<string>((resolve) => { socket.once('error', (error: NodeJS.ErrnoException) => { resolve(String(error.code)) }) })
  await new Promise<void>((resolve) => { socket.once('end', () => { resolve() }); socket.resume() })
  const more = setInterval(() => { if (socket.writable) socket.write('more') }, 20)
  const late = new Promise<string>((resolve) => { setTimeout(() => { resolve('still taken') }, 1500) })
  const how = await Promise.race([refused, late])
  clearInterval(more)
  socket.destroy()
  return how === 'EPIPE' || how === 'ECONNRESET' ? 'refused' : how
}

it('[app:tcp-close-refuses-what-the-peer-goes-on-sending] an app that closes a connection has its peer refused what it sends after that, and everything written before arrives', async () => {
  for (const secured of [false, true]) {
    // The far end listens, and does not end when the app does.
    const taking = secured ? createTlsServer({ ...certificate, allowHalfOpen: true }) : createServer({ allowHalfOpen: true })
    const arrives = new Promise<Socket>((resolve) => { taking.once(secured ? 'secureConnection' : 'connection', resolve) })
    // The port of the server that asks first is the one the grant names.
    const asking = secured ? secure : plain
    const port = portOf(asking)
    await new Promise<void>((resolve) => { asking.close(() => { resolve() }); for (const socket of taken) socket.destroy() })
    await new Promise<void>((resolve) => { taking.listen(port, '127.0.0.1', resolve) })
    let got = 0
    const closing = pageCall(server, view, async (withTls: boolean, to: number) => {
      const { net } = (globalThis as unknown as { orivon: Orivon }).orivon
      const socket = withTls ? await net.connectSecure({ host: 'localhost', port: to, rejectUnauthorized: false }) : await net.connect({ host: '127.0.0.1', port: to })
      const writer = socket.writable.getWriter()
      await writer.write(new Uint8Array(700_000))
      await socket.close()
    }, secured, port)
    const socket = await arrives
    socket.on('data', (chunk: Buffer) => { got += chunk.length })
    const how = await sendsOn(socket)
    await closing
    expect([got, how], secured ? 'secure' : 'plain').toEqual([700_000, 'refused'])
    await new Promise<void>((resolve) => { taking.close(() => { resolve() }) })
    await new Promise<void>((resolve) => { asking.listen(port, '127.0.0.1', resolve) })
  }

  const port = await pageCall(server, view, async () => {
    const { net } = (globalThis as unknown as { orivon: Orivon }).orivon
    const listener = await net.listen({ port: 0, scope: 'local' })
    void (async () => {
      const { value: socket } = await (listener.connections as ReadableStream<TcpSocket>).getReader().read()
      if (socket === undefined) return
      await socket.writable.getWriter().write(new TextEncoder().encode('goodbye'))
      await socket.close()
    })()
    ;(globalThis as unknown as { listener: unknown }).listener = listener
    return listener.localPort
  })
  const client = connect({ host: '127.0.0.1', port, allowHalfOpen: true })
  let all = ''
  client.on('data', (chunk) => { all += String(chunk) })
  expect([await sendsOn(client), all]).toEqual(['refused', 'goodbye'])
}, QA_TEST_TIMEOUT_MS)

it('a half closed connection ends when the app closes it, though the peer never does, and at once when the grant is withdrawn', async () => {
  /** Dials and reads the peer to its end, and keeps the connection. */
  const half = async (): Promise<Socket> => {
    const before = taken.length
    await pageCall(server, view, async (to: number) => {
      const { net } = (globalThis as unknown as { orivon: Orivon }).orivon
      const socket = await net.connect({ host: '127.0.0.1', port: to })
      const reader = socket.readable.getReader()
      while (!(await reader.read()).done);
      ;(globalThis as unknown as { half: TcpSocket }).half = socket
    }, portOf(plain))
    return taken[before] as Socket
  }

  const first = await half()
  const ended = new Promise<string>((resolve) => { first.once('end', () => { resolve('end') }); first.once('error', (error: NodeJS.ErrnoException) => { resolve(String(error.code)) }) })
  await pageCall(server, view, async () => { await (globalThis as unknown as { half: TcpSocket }).half.close() })
  expect(await ended).toBe('end')

  const second = await half()
  const cut = new Promise<string>((resolve) => { second.once('end', () => { resolve('end') }); second.once('error', (error: NodeJS.ErrnoException) => { resolve(String(error.code)) }) })
  await app.evaluate(async (_electron, { origin, id }) => {
    await (globalThis as unknown as { __orivonDevRevoke: (origin: string, id: string) => Promise<void> }).__orivonDevRevoke(origin, id)
  }, { origin: server.origin, id: connectGrant })
  expect(await cut).toBe('ECONNRESET')
  const after = await pageCall(server, view, async () => await (globalThis as unknown as { half: TcpSocket }).half.closed.then(() => 'closed', (error: { code: string }) => error.code))
  expect(after).toBe('revoked')
  const write = await pageCall(server, view, async () => await (globalThis as unknown as { half: TcpSocket }).half.writable.getWriter().write(new Uint8Array(1)).then(() => 'taken', (error: { code: string }) => error.code))
  expect(write).toBe('revoked')
}, QA_TEST_TIMEOUT_MS)
