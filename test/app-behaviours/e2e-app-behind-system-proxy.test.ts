// What an app that runs a server of its own, or a peer, may do on a computer whose system names a proxy: `orivon.net` fails
// closed for everything that leaves this computer or is reached from another (security-model.md, T20), and the app still serves
// and shows a page of its own on loopback, which no proxy would carry. `routed-app-keeps-its-loopback-listens` is the same app on a tunnel.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-behind-system-proxy.test.ts
import { connect } from 'node:net'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { appManifest, grantApp, pageCall, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'
import type { Orivon } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { launchWithoutDesktop, proxyEnvironment, startLoggingProxy, type LoggingProxy } from '../web3/system-proxy-support.js'

const RANGE = '47200-47300'
/** Where the system names its proxy for plain addresses, with no program there: a person's own proxy that is not running. */
const DOWN = 47_290
/** The pages the app serves itself on loopback. */
const OWN_PAGES = 'http://*.localhost:47200'

let app: ElectronApplication
let proxy: LoggingProxy
let server: AppServer
let view: Page

beforeAll(async () => {
  proxy = await startLoggingProxy()
  // A desktop's own settings come before the environment: with them in the way nothing here is behind a proxy.
  const launched = await launchWithoutDesktop(async () => await launchShell({ env: proxyEnvironment(proxy.url, { http_proxy: `http://127.0.0.1:${String(DOWN)}`, HTTP_PROXY: `http://127.0.0.1:${String(DOWN)}` }) }))
  app = launched.app
  server = await startAppServer()
  await grantApp(app, server.origin, appManifest('behind-system-proxy', {
    net: { tcp: { connect: ['*:*', '127.0.0.1:47200'], listen: { local: [RANGE], network: [RANGE] } }, udp: { bind: { network: [RANGE] } } },
    web: { embed: { origins: [OWN_PAGES] } }
  }), [
    { capability: 'tcp.connect', patterns: ['*:*', '127.0.0.1:47200'] },
    { capability: 'tcp.listen.local', patterns: [RANGE] },
    { capability: 'tcp.listen.network', patterns: [RANGE] },
    { capability: 'udp.bind.network', patterns: [RANGE] },
    { capability: 'web.embed', patterns: [OWN_PAGES] }
  ])
  view = await visit(app, launched.chrome, `${server.origin}/`)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await server.close()
  await proxy.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it.skipIf(process.platform !== 'linux')('[app:system-proxy-refuses-sockets-and-hides-addresses] behind a system proxy an app may not listen on the network, bind a UDP port, open a connection or learn an address, and is told why', async () => {
  const told = await pageCall(server, view, async () => {
    const { net } = (globalThis as unknown as { orivon: Orivon }).orivon
    const refusal = async (call: Promise<unknown>): Promise<string> => await call.then(() => 'opened', (error: { code?: string, message?: string }) => `${String(error.code)}: ${String(error.message)}`)
    return {
      network: await refusal(net.listen({ port: 47201, scope: 'network' })),
      udp: await refusal(net.udpBind({ port: 47202, scope: 'network' })),
      connect: await refusal(net.connect({ host: '192.0.32.10', port: 80 })),
      addresses: await net.localAddresses()
    }
  })
  for (const call of ['network', 'udp', 'connect'] as const) expect(told[call], call).toMatch(/^denied: .*system proxy/)
  expect(told.addresses).toEqual([])
  expect(proxy.seen.filter((line) => line.includes('192.0.32.10')), 'the refused connection never reached the proxy').toEqual([])
}, QA_TEST_TIMEOUT_MS)

it.skipIf(process.platform !== 'linux')('[app:system-proxy-leaves-an-apps-own-page] behind a system proxy an app serves a page on loopback, connects to it and shows it in a frame, and the proxy hears of none of it', async () => {
  const served = await pageCall(server, view, async () => {
    const { net } = (globalThis as unknown as { orivon: Orivon }).orivon
    const beyond = await net.listen({ port: 47203, scope: 'network' }).then(() => 'opened', (error: { code?: string }) => String(error.code))
    const own = await net.listen({ port: 47200, scope: 'local' })
    const body = '<!doctype html><title>its own page</title><p>served by the app'
    const page = new TextEncoder().encode(`HTTP/1.1 200 OK\r\ncontent-type: text/html\r\ncontent-length: ${String(body.length)}\r\nconnection: close\r\n\r\n${body}`)
    void (async () => {
      const incoming = own.connections.getReader()
      for (;;) {
        const { value: socket, done } = await incoming.read()
        if (done) return
        void (async () => {
          await socket.readable.getReader().read()
          const writer = socket.writable.getWriter()
          await writer.write(page)
          await writer.close()
        })().catch(() => {})
      }
    })().catch(() => {})
    const socket = await net.connect({ host: '127.0.0.1', port: 47200 })
    const writer = socket.writable.getWriter()
    await writer.write(new TextEncoder().encode('GET / HTTP/1.1\r\nhost: 127.0.0.1\r\n\r\n'))
    const { value } = await socket.readable.getReader().read()
    return { beyond, address: own.localAddress, answer: new TextDecoder().decode(value).split('\r\n')[0] }
  })
  expect(served).toEqual({ beyond: 'denied', address: '127.0.0.1', answer: 'HTTP/1.1 200 OK' })

  const shown = await view.evaluate(async () => {
    interface View extends HTMLElement { loadURL: (url: string) => Promise<void>, executeJavaScript: (code: string) => Promise<unknown> }
    const frame = document.createElement('webview') as View
    frame.setAttribute('src', 'about:blank')
    const ready = new Promise<void>((resolve) => { frame.addEventListener('did-finish-load', () => { resolve() }, { once: true }) })
    document.body.appendChild(frame)
    await ready
    await frame.loadURL('http://app.localhost:47200/')
    return await frame.executeJavaScript('document.title')
  })
  expect(shown).toBe('its own page')
  expect(proxy.seen.filter((line) => /47200|localhost/.test(line)), 'nothing of the app\'s own page went to the proxy').toEqual([])
}, QA_TEST_TIMEOUT_MS)

it.skipIf(process.platform !== 'linux')('[app:system-proxy-port-is-taken] the port of a proxy that is not running is a port in use to a site, and the one beside it is free', async () => {
  const nobody = await new Promise<string>((resolve) => {
    const socket = connect(DOWN, '127.0.0.1', () => { socket.destroy(); resolve('somebody listens') })
    socket.on('error', (error: NodeJS.ErrnoException) => { resolve(String(error.code)) })
  })
  expect(nobody, 'no program listens on the port').toBe('ECONNREFUSED')
  const told = await pageCall(server, view, async (down: number) => {
    const { net } = (globalThis as unknown as { orivon: Orivon }).orivon
    const outcome = async (port: number): Promise<string> => await net.listen({ port, scope: 'local' }).then(async (own) => { await own.close(); return 'opened' }, (error: { code?: string, platformCode?: string }) => `${String(error.code)} ${String(error.platformCode)}`)
    return { proxy: await outcome(down), beside: await outcome(down + 1) }
  }, DOWN)
  expect(told).toEqual({ proxy: 'limit EADDRINUSE', beside: 'opened' })
}, QA_TEST_TIMEOUT_MS)
