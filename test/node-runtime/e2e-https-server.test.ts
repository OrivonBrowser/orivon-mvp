// `https.createServer` and `tls.createServer` in a real app tab: the page's own HTTPS server listens on a
// loopback port through the broker (`orivon.net.listenSecure`, under a granted tcp.listen.local for that
// one port) with a certificate the spec made for the run, and answers real HTTPS requests from outside the
// browser: a GET, a POST body, the ALPN protocol and the name the client sent, as the handler saw them. A
// plain-HTTP request to the TLS port never reaches the handler, `tls.createServer` echoes raw TLS, an option the
// broker cannot honour (`SNICallback`) throws a named refusal where the server is built, and after `close()`
// the ports no longer answer.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-https-server.test.ts
import { afterAll, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { connect, createServer } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, runPhase, waitForPageGlobal } from '../support/e2e-helpers.js'
import { selfSigned } from '../support/self-signed.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { HttpsServerRefusal, HttpsServerSeen, HttpsServerSetup, HttpsServerStartResult } from './https-server-entry.js'
import type { Manifest } from '../../src/contracts/index.js'

const ORIGIN = 'https://https-server-e2e.orivon.test'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function freePort (): Promise<number> {
  return await new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() => { resolve(typeof address === 'object' && address !== null ? address.port : 0) })
    })
  })
}

async function portAnswers (port: number): Promise<boolean> {
  return await new Promise((resolve) => {
    const probe = connect(port, '127.0.0.1')
    const timer = setTimeout(() => { probe.destroy(); resolve(false) }, 2000)
    probe.once('connect', () => { clearTimeout(timer); probe.destroy(); resolve(true) })
    probe.once('error', () => { clearTimeout(timer); resolve(false) })
  })
}

interface Reply { readonly status: number | undefined, readonly headers: Record<string, string | string[] | undefined>, readonly text: string }

/** One HTTPS request from this process's own Node, trusting only `ca`, and sending `servername` (and the ALPN names) in its handshake. */
async function secureSend (port: number, ca: string, path: string, init: { method?: string, body?: string, servername?: string, trustAnyName?: boolean } = {}): Promise<Reply> {
  return await new Promise((resolve, reject) => {
    // ALPNProtocols belongs to tls.connect's options, which https.request passes on; its typings do not list it.
    const options = {
      host: '127.0.0.1',
      port,
      path,
      method: init.method ?? 'GET',
      ca,
      servername: init.servername ?? 'localhost',
      ALPNProtocols: ['http/1.1'],
      ...(init.trustAnyName === true ? { checkServerIdentity: () => undefined } : {}),
      agent: false
    }
    const outgoing = httpsRequest(options, (res) => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', (chunk: string) => { text += chunk })
      res.on('end', () => { resolve({ status: res.statusCode, headers: res.headers, text }) })
    })
    outgoing.on('error', reject)
    outgoing.end(init.body)
  })
}

/** A plain-HTTP request to the TLS port: what ended it. A reply would be a handler that spoke without TLS. */
async function plainSend (port: number): Promise<{ replied: boolean, ended: string }> {
  return await new Promise((resolve) => {
    const outgoing = httpRequest({ host: '127.0.0.1', port, path: '/plain', agent: false, timeout: 15_000 }, (res) => {
      res.resume()
      resolve({ replied: true, ended: `status ${String(res.statusCode)}` })
    })
    outgoing.on('timeout', () => { outgoing.destroy(); resolve({ replied: false, ended: 'timeout' }) })
    outgoing.on('error', (error: NodeJS.ErrnoException) => { resolve({ replied: false, ended: error.code ?? error.message }) })
    outgoing.end()
  })
}

/** Raw TLS: one write, one answer, and what the client's handshake said about the server's certificate. */
async function echoOnce (port: number, ca: string, text: string): Promise<{ reply: string, authorized: boolean }> {
  return await new Promise((resolve, reject) => {
    const socket = tlsConnect({ host: '127.0.0.1', port, ca, servername: 'localhost' }, () => { socket.write(`${text}\n`) })
    let reply = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      reply += chunk
      if (!reply.endsWith('\n')) return
      const authorized = socket.authorized
      socket.destroy()
      resolve({ reply: reply.slice(0, -1), authorized })
    })
    socket.once('error', reject)
  })
}

it('[app:https-server-serves-over-tls] [app:tls-server-serves-over-tls] [app:tls-server-refuses-sni-callback-by-name] a page runs https.createServer and tls.createServer on loopback ports under its own certificate, and real clients outside the browser are answered over TLS', async () => {
  const port = await freePort()
  let rawPort = await freePort()
  while (rawPort === port) rawPort = await freePort()
  const dir = mkdtempSync(join(tmpdir(), 'orivon-https-server-'))
  const { cert, key } = selfSigned(dir, ['localhost'])
  const manifest: Manifest = {
    orivonApiVersion: 0,
    id: 'app.orivon.https-server-e2e',
    name: 'https server e2e fixture',
    version: '1.0.0',
    entry: 'index.html',
    assets: ['app.js'],
    capabilities: { net: { tcp: { listen: { local: [String(port), String(rawPort)] } } } }
  }
  const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  try {
    await runPhase('https server', async (check) => {
      const html = '<!doctype html><html><head><title>https server fixture</title><script src="/app.js"></script></head><body><h1>https server fixture</h1></body></html>'
      const served = await serveApp(app, ORIGIN, manifest, 'tcp.listen.local', {
        '/index.html': new TextEncoder().encode(html),
        '/app.js': await bundleForApp(fileURLToPath(new URL('./https-server-entry.ts', import.meta.url)))
      }, [String(port), String(rawPort)])
      check('the fixture is granted tcp.listen.local for two ports, and registered', served.granted && served.registered, JSON.stringify(served))

      const view = await navigateToFixture(app, `${ORIGIN}/`, 'https server fixture')
      await view.evaluate((setup: HttpsServerSetup) => { (globalThis as unknown as { httpsServerSetup: HttpsServerSetup }).httpsServerSetup = setup }, { port, rawPort, cert, key })
      await waitForPageGlobal(view, 'httpsServerE2e')
      const started = await evaluateRetrying(view, async () => await (globalThis as unknown as { httpsServerE2e: { start: () => Promise<HttpsServerStartResult> } }).httpsServerE2e.start(), 30_000)
      const detail = JSON.stringify(started)
      check('the page listened with https.createServer and tls.createServer without throwing', started.error === undefined && started.listening === true && started.rawListening === true, detail)
      check(`the server reports the port it was granted, ${port}`, (started.address as { port?: number } | null)?.port === port, detail)

      const get = await secureSend(port, cert, '/outside?y=2')
      const got = JSON.parse(get.text) as HttpsServerSeen
      check('a client that trusts only the page\'s own certificate gets 200, the handler\'s header and its JSON body over TLS', get.status === 200 && get.headers['x-served-by'] === 'orivon-shim' && got.method === 'GET' && got.url === '/outside?y=2', JSON.stringify(get))
      check('the handler saw an encrypted socket (req.socket.encrypted)', got.encrypted === true, JSON.stringify(got))
      check('the handler saw the ALPN protocol the client offered, http/1.1', got.alpnProtocol === 'http/1.1', JSON.stringify(got))
      check('the handler saw the name the client sent in its handshake, localhost', got.servername === 'localhost', JSON.stringify(got))

      const post = await secureSend(port, cert, '/post', { method: 'POST', body: 'hello over tls' })
      const posted = JSON.parse(post.text) as HttpsServerSeen
      check('a POST body arrives whole in the handler', post.status === 200 && posted.method === 'POST' && posted.body === 'hello over tls', JSON.stringify(post))

      const other = await secureSend(port, cert, '/other-name', { servername: 'other.test', trustAnyName: true })
      const sawOther = JSON.parse(other.text) as HttpsServerSeen
      check('a different name in the handshake is the name the handler saw, not a constant', sawOther.servername === 'other.test', JSON.stringify(sawOther))

      const plain = await plainSend(port)
      check('a plain-HTTP request to the TLS port gets no answer from the page, and the connection is ended, not left open', !plain.replied && plain.ended !== 'timeout', JSON.stringify(plain))
      await secureSend(port, cert, '/after-plain')
      const seen: HttpsServerSeen[] = await evaluateRetrying(view, async () => await (globalThis as unknown as { httpsServerE2e: { seen: () => HttpsServerSeen[] } }).httpsServerE2e.seen(), 10_000)
      const urls = seen.map((entry) => entry.url)
      check('the handler saw the requests that came over TLS, and the plain one never reached it', urls.includes('/after-plain') && !urls.includes('/plain'), JSON.stringify(urls))

      const echoed = await echoOnce(rawPort, cert, 'ping')
      check('tls.createServer answers raw TLS: its secureConnection handler saw an encrypted socket and the name sent, and the client verified the certificate', echoed.reply === 'PING|encrypted=true|servername=localhost' && echoed.authorized, JSON.stringify(echoed))

      const refusals: HttpsServerRefusal[] = await evaluateRetrying(view, async () => await (globalThis as unknown as { httpsServerE2e: { refusals: () => HttpsServerRefusal[] } }).httpsServerE2e.refusals(), 10_000)
      const refusedBy = (entry: HttpsServerRefusal): boolean => entry.name === 'OrivonShimError' && entry.message.includes(entry.api.split(/[ #]/).pop() ?? '')
      const refusedOptions = refusals.filter((entry) => entry.api.includes('.createServer '))
      const refusedMethods = refusals.filter((entry) => entry.api.includes('Server#'))
      check('each of SNICallback, ALPNCallback, secureContext, sessionTimeout and ticketKeys refuses by name where the server is built, for https.createServer and for tls.createServer', refusedOptions.length === 10 && refusedOptions.every(refusedBy), JSON.stringify(refusedOptions))
      check('addContext, setSecureContext, setTicketKeys and getTicketKeys refuse by name when called, on an https server and on a tls server', refusedMethods.length === 8 && refusedMethods.every(refusedBy), JSON.stringify(refusedMethods))

      const stopped = await evaluateRetrying(view, async () => await (globalThis as unknown as { httpsServerE2e: { stop: () => Promise<{ closed: boolean, listening: boolean, rawListening: boolean }> } }).httpsServerE2e.stop(), 15_000)
      check('close() ended both servers in the page', stopped.closed && !stopped.listening && !stopped.rawListening, JSON.stringify(stopped))
      check('after close() neither port answers', !await portAnswers(port) && !await portAnswers(rawPort))
    })
  } finally {
    await closeElectronApp(app)
    rmSync(dir, { recursive: true, force: true })
  }
}, 180_000)
