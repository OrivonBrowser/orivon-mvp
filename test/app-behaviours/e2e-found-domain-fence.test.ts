// A top-level domain that the person's own SOCKS5 proxy is found to resolve (one DNS does not serve) is looked up by that proxy and by no other route: a lookup anywhere
// else tells a resolver that cannot hold the name what the person is about to open, or sends the tab to whatever it answers. The launch maps the test names to a server on
// loopback with Chromium's own resolver rules, which stands in for the system resolver answering an unknown name (this computer's resolver answers every unknown name with
// 127.0.0.1): a request that reaches it was resolved. A session that is not the proxy's must therefore stop the request before it resolves anything, and the sheet over the
// tab says which proxy opens the domain and where to choose it. The SOCKS5 fixture stands in for the proxy; the domain is recorded for it as discovery will (the test build's
// seam, `test/support/found-domains-support.ts`). A domain switched off opens nowhere, the proxy's own tab included.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-found-domain-fence.test.ts
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { EMPTY_WASM, FAKE_NYM_MODULE } from './nym-stand-in.js'
import { shoot } from '../support/auth-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { foundDomainsSeamReady, seedFoundDomains, setFoundDomainState } from '../support/found-domains-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { popoverShown, waitFor, waitForTab } from '../support/smoke-helpers.mjs'

/** Names under the domain the proxy resolves, which exist nowhere but in the launch's resolver rules and the SOCKS5 fixture. */
const PLAIN = 'shop.tunnelled'
const SECURE = 'secure.tunnelled'
const SUBRESOURCE = 'assets.tunnelled'
const SWITCHED_OFF = 'closed.tunnelled'
const ON_NYM = 'on-nym.tunnelled'

/** A server standing for whatever answers when a name is looked up: it counts every connection made to it. */
interface Resolved {
  readonly port: number
  connections: () => number
  close: () => Promise<void>
}

async function resolvedServer (): Promise<Resolved> {
  const sockets = new Set<Socket>()
  let count = 0
  const server: Server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>reached-by-resolving-the-name</title><body>resolved</body>')
  })
  server.on('connection', (socket) => { count += 1; sockets.add(socket); socket.on('close', () => { sockets.delete(socket) }) })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    port: (server.address() as AddressInfo).port,
    connections: () => count,
    close: async () => { for (const socket of sockets) socket.destroy(); await new Promise<void>((resolve) => { server.close(() => { resolve() }) }) }
  }
}

const resolverRules = (resolved: Resolved, ...names: string[]): string =>
  `--host-resolver-rules=${names.map((name) => `MAP ${name} 127.0.0.1:${String(resolved.port)}`).join(', ')}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`

const sheetShown = async (app: ElectronApplication): Promise<boolean> => await popoverShown(app, 'overlay=load-error')

/** The words on the sheet over the tab; under load the sheet is shown before its words are filled in, so they are read until there are some. */
async function sheetText (app: ElectronApplication): Promise<string> {
  let text = ''
  await waitFor(async () => {
    const overlay = app.windows().find((w) => w.url().includes('overlay=load-error') && !w.isClosed())
    text = (await overlay?.locator('.load-error').innerText().catch(() => '')) ?? ''
    return text !== ''
  }, 15_000)
  return text
}

const windowShowing = (app: ElectronApplication, part: string): Page | undefined => app.windows().find((w) => w.url().includes(part) && !w.isClosed())

describe('with the proxy set, a domain found for it and no tunnel on', () => {
  let app: ElectronApplication
  let chrome: Page
  let resolved: Resolved
  let socks: Socks5Fixture
  let carried: Server

  beforeAll(async () => {
    resolved = await resolvedServer()
    carried = createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>carried-unresolved</title><body>carried</body>') })
    await new Promise<void>((resolve) => { carried.listen(0, '127.0.0.1', resolve) })
    socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true, names: { [`${PLAIN}:80`]: { host: '127.0.0.1', port: (carried.address() as AddressInfo).port } } })
    const address = `127.0.0.1:${String(socks.port)}`
    const launched = await launchShell({
      args: [resolverRules(resolved, PLAIN, SECURE, SUBRESOURCE, SWITCHED_OFF)],
      seedProfile: async (userDataDir) => {
        // The proxy is set, and no site uses it yet; the domain was found for it.
        writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 2, values: { 'network.route.proxy': address } }))
        seedFoundDomains(userDataDir, [{ domain: '.tunnelled', carrier: { kind: 'socks5', address } }])
      }
    })
    app = launched.app
    chrome = launched.chrome
    expect(await waitFor(async () => await foundDomainsSeamReady(app))).toBe(true)
  }, 240_000)

  afterAll(async () => {
    await app?.close().catch(() => {})
    await socks?.close()
    await resolved?.close()
    await new Promise<void>((resolve) => { carried?.close(() => { resolve() }) })
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it('[app:found-domain-opens-only-through-its-proxy] a name under the domain, opened in a tab with no tunnel, is stopped before its name is looked up, and the sheet says the proxy opens it', async () => {
    await clickAddressBarRetrying(chrome, `http://${PLAIN}/`)
    expect(await waitFor(async () => resolved.connections() > 0 || await sheetShown(app), 60_000), 'the load ended one way or the other').toBe(true)
    expect(resolved.connections(), 'the name was looked up and the page was asked for').toBe(0)
    expect(socks.requests, 'nothing went to the proxy').toEqual([])
    expect(await sheetShown(app), 'the sheet over the tab says the page could not load').toBe(true)
    // The sheet is on screen before its page has drawn the words.
    expect(await waitFor(async () => (await sheetText(app)) !== ''), 'the sheet says something').toBe(true)
    const text = await sheetText(app)
    expect(text, 'the sheet names the domain and the proxy that opens it').toMatch(/Names ending \.tunnelled open through your proxy, which this tab does not use/)
    expect(text, 'the sheet says where to choose it').toMatch(/Choose it from the tunnel button to open this site/)
    expect(text, 'the sheet does not blame an extension or a filter').not.toMatch(/extension|content filter/i)
    await shoot(app, chrome, windowShowing(app, 'overlay=load-error') as Page, 'found-domain-sheet-proxy')
  }, 4 * QA_TEST_TIMEOUT_MS)

  it('[app:found-domain-opens-only-through-its-proxy] a name under the domain opened over https is stopped just the same', async () => {
    await clickAddressBarRetrying(chrome, `https://${SECURE}/`)
    expect(await waitFor(async () => resolved.connections() > 0 || await sheetShown(app), 60_000)).toBe(true)
    expect(resolved.connections(), 'the name was looked up and a connection was made').toBe(0)
    expect(socks.requests, 'nothing went to the proxy').toEqual([])
    expect(await waitForTab(chrome, { address: `https://${SECURE}/` }, 30_000), 'the tab still names the address').toMatchObject({ ok: true })
  }, 4 * QA_TEST_TIMEOUT_MS)

  it('[app:found-domain-opens-only-through-its-proxy] a name under the domain that a page asks for as a picture, a script, a WebSocket and a fetch is never looked up', async () => {
    const page = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>names-a-found-domain</title><body>
<img src="http://${SUBRESOURCE}/a.png"><script src="http://${SUBRESOURCE}/a.js"></script>
<script>try { new WebSocket('ws://${SUBRESOURCE}/socket') } catch (e) {} fetch('http://${SUBRESOURCE}/data').catch(() => {})</script></body>`)
    })
    await new Promise<void>((resolve) => { page.listen(0, '127.0.0.1', resolve) })
    try {
      const address = `http://127.0.0.1:${String((page.address() as AddressInfo).port)}/`
      await clickAddressBarRetrying(chrome, address)
      expect((await waitForTab(chrome, { address, title: 'names-a-found-domain' }, 60_000)).ok, 'the page itself loaded').toBe(true)
      // A refusal is an absence: the page has asked for all four by the time it has finished loading, and the answer is read once.
      await new Promise<void>((resolve) => { setTimeout(resolve, 3_000) })
      expect(resolved.connections(), 'a name the page asked for was looked up').toBe(0)
      expect(socks.requests, 'a name the page asked for went to the proxy').toEqual([])
    } finally {
      page.closeAllConnections()
      await new Promise<void>((resolve) => { page.close(() => { resolve() }) })
    }
  }, 4 * QA_TEST_TIMEOUT_MS)

  it('[app:found-domain-opens-only-through-its-proxy] a domain switched off, asked for over plain http in a tab with no tunnel, says it is switched off in Name resolution and not that the name opens only over https', async () => {
    // A domain switched off is on the integration path, and a tab that follows the system refuses such a name over plain http in words of its own: the fence speaks first.
    expect(await setFoundDomainState(app, '.tunnelled', 'off')).toBe(true)
    try {
      await clickAddressBarRetrying(chrome, `http://${SWITCHED_OFF}/`)
      expect(await waitFor(async () => resolved.connections() > 0 || await sheetShown(app), 60_000), 'the load ended one way or the other').toBe(true)
      expect(resolved.connections(), 'the name was looked up').toBe(0)
      expect(socks.requests, 'the proxy was asked for the name though it is switched off').toEqual([])
      // The sheet of an earlier load may still be up while this one is cancelled: it is read until it is about this address.
      let text = ''
      expect(await waitFor(async () => { text = await sheetText(app); return text.includes(SWITCHED_OFF) }, 15_000), 'the sheet is about this address').toBe(true)
      expect(text, 'the sheet says the domain is switched off in Name resolution').toMatch(/Names ending \.tunnelled are switched off in Name resolution/)
      expect(text, 'and does not say the name opens only over https').not.toMatch(/only over https|secure connection/i)
      expect(text, 'or send the person to a tunnel that would not open it').not.toMatch(/tunnel button/)
    } finally {
      expect(await setFoundDomainState(app, '.tunnelled', 'on')).toBe(true)
    }
  }, 4 * QA_TEST_TIMEOUT_MS)

  it('[app:found-domain-opens-only-through-its-proxy] a tab sent through the proxy from the tunnel button opens the name, which reaches the proxy unresolved', async () => {
    await clickAddressBarRetrying(chrome, `http://${PLAIN}/`)
    expect(await waitFor(async () => await sheetShown(app), 30_000), 'the name opens nowhere outside the proxy, and the sheet says so').toBe(true)
    // The sheet is shown before its words are filled in, and the tunnel button is pressed only once it is drawn, as the spec for a page that failed first does.
    expect(await sheetText(app), 'the sheet over the tab is drawn').toMatch(/Choose it from the tunnel button/)
    await chrome.click('#tunnel-btn')
    // Under the load of a gate the popover takes longer than the default wait of 8 s, which is what the other specs that open it use.
    expect(await waitFor(async () => await popoverShown(app, '/site-info/'), 30_000), 'the tunnel button opened the site info popover').toBe(true)
    const popover = windowShowing(app, '/site-info/') as Page
    await popover.waitForSelector('#tunnel-switch-socks5')
    await popover.click('#tunnel-switch-socks5')
    // The first move into the proxy's profile is asked first.
    await popover.waitForSelector('#tunnel-notice-confirm')
    await popover.click('#tunnel-notice-confirm')

    expect((await waitForTab(chrome, { address: `http://${PLAIN}/`, title: 'carried-unresolved' }, 60_000)).ok, 'the page loaded through the proxy').toBe(true)
    const asked = socks.requests.filter((request) => request.destination === PLAIN)
    expect(asked.length, JSON.stringify(socks.requests)).toBeGreaterThan(0)
    expect(asked.every((request) => request.addressType === 'domain' && request.port === 80), 'the name itself reached the proxy').toBe(true)
    expect(resolved.connections(), 'nothing was looked up for the proxy\'s tab either').toBe(0)
    expect(await waitFor(async () => !(await sheetShown(app)), 15_000), 'the sheet that said it could not load is gone').toBe(true)
  }, 4 * QA_TEST_TIMEOUT_MS)

  it('[app:found-domain-opens-only-through-its-proxy] a domain switched off opens nowhere, the proxy\'s tab included, and opens there again once it is switched on', async () => {
    // Only what the proxy was asked for this name counts: the proxy's own tab may make requests of its own for other destinations, and the count is of the name's.
    const askedForTheName = (): typeof socks.requests => socks.requests.filter((request) => request.destination === PLAIN)
    const before = askedForTheName().length
    expect(await setFoundDomainState(app, '.tunnelled', 'off')).toBe(true)
    await clickAddressBarRetrying(chrome, `http://${PLAIN}/off`)
    expect(await waitFor(async () => await sheetShown(app), 60_000), 'the sheet over the tab says the page could not load').toBe(true)
    expect(askedForTheName().length, `the proxy was asked for the name though it is switched off: ${JSON.stringify(askedForTheName())}`).toBe(before)
    expect(resolved.connections(), 'the name was looked up').toBe(0)
    // The sheet is on screen before its page has drawn the words.
    expect(await waitFor(async () => (await sheetText(app)) !== ''), 'the sheet says something').toBe(true)
    const text = await sheetText(app)
    expect(text, 'the sheet says the domain is switched off in Name resolution').toMatch(/Names ending \.tunnelled are switched off in Name resolution/)
    expect(text, 'and does not send the person to a tunnel that would not open it').not.toMatch(/tunnel button/)
    await shoot(app, chrome, windowShowing(app, 'overlay=load-error') as Page, 'found-domain-sheet-off')

    expect(await setFoundDomainState(app, '.tunnelled', 'on')).toBe(true)
    await clickAddressBarRetrying(chrome, `http://${PLAIN}/on`)
    expect((await waitForTab(chrome, { address: `http://${PLAIN}/on`, title: 'carried-unresolved' }, 60_000)).ok, 'the page loaded through the proxy again').toBe(true)
    expect(askedForTheName().length, `the proxy was asked once more: ${JSON.stringify(askedForTheName())}`).toBeGreaterThan(before)
  }, 4 * QA_TEST_TIMEOUT_MS)
})

describe('with the whole browser on Nym and a domain found for the proxy', () => {
  let app: ElectronApplication
  let chrome: Page
  let socks: Socks5Fixture
  let real: Server
  let dir = ''
  let logFile: string

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'orivon-found-domain-fence-e2e-'))
    const moduleDir = join(dir, 'module')
    mkdirSync(moduleDir)
    writeFileSync(join(moduleDir, 'smolmix_wasm.js'), FAKE_NYM_MODULE)
    writeFileSync(join(moduleDir, 'smolmix_wasm_bg.wasm'), EMPTY_WASM)
    real = createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>reached-through-nym</title><body>reached</body>') })
    await new Promise<void>((resolve) => { real.listen(0, '127.0.0.1', resolve) })
    socks = await startSocks5Fixture({ refuseUnmapped: true })
    logFile = join(dir, 'fake.log')
    writeFileSync(logFile, '')
    const configFile = join(dir, 'fake.json')
    // Nym would carry the name if it were asked for it: a dial is a line in its log, and the server behind it would answer.
    writeFileSync(configFile, JSON.stringify({ failStart: false, log: logFile, targets: { [`${ON_NYM}:80`]: { host: '127.0.0.1', port: (real.address() as AddressInfo).port } } }))
    const address = `127.0.0.1:${String(socks.port)}`
    const launched = await launchShell({
      env: { ORIVON_TEST_NYM_MODULE: moduleDir, ORIVON_TEST_NYM_FAKE: configFile },
      seedProfile: async (userDataDir) => {
        writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 2, values: { 'network.tunnel.everywhere': true, 'network.route.kind': 'nym', 'network.route.proxy': address } }))
        seedFoundDomains(userDataDir, [{ domain: '.tunnelled', carrier: { kind: 'socks5', address } }])
      }
    })
    app = launched.app
    chrome = launched.chrome
    expect(await waitFor(async () => await foundDomainsSeamReady(app))).toBe(true)
  }, 240_000)

  afterAll(async () => {
    await app?.close().catch(() => {})
    await socks?.close()
    await new Promise<void>((resolve) => { real?.close(() => { resolve() }) })
    if (dir !== '') rmSync(dir, { recursive: true, force: true })
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it('[app:found-domain-opens-only-through-its-proxy] a name under the domain is stopped in a tab on Nym before Nym is asked for it, and the sheet says the proxy opens it', async () => {
    await clickAddressBarRetrying(chrome, `http://${ON_NYM}/`)
    expect(await waitFor(async () => await sheetShown(app), 60_000), 'the sheet over the tab says the page could not load').toBe(true)
    // The sheet is on screen before its page has drawn the words.
    expect(await waitFor(async () => (await sheetText(app)) !== ''), 'the sheet says something').toBe(true)
    const text = await sheetText(app)
    expect(text).toMatch(/Names ending \.tunnelled open through your proxy, which this tab does not use/)
    const dialled = readFileSync(logFile, 'utf8').split('\n').filter((line) => (line.startsWith('tcp ') || line.startsWith('udp ')) && line.includes(ON_NYM))
    expect(dialled, 'Nym was asked to reach the name').toEqual([])
    expect(socks.requests, 'the proxy was asked for the name by a tab that is not on it').toEqual([])
  }, 4 * QA_TEST_TIMEOUT_MS)
})
