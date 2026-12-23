// A computer whose proxy asks for a username and password. A `.eth` page there asks the proxy for nothing itself: the hidden pages
// of the packages do, the one that reads the site's files and the light client's, over connections the browser opens for them. So the
// person is asked once, over that page's tab, and the page then opens by itself. Every server is one a package names in its own grant,
// so the proxy is given its name, and only the proxy reaches the fixture on this computer that answers for it.
//
// What is proved besides: nothing is asked while no page waits; a wrong password asks again and a cancelled sheet leaves a page
// with a button; the light client asks its servers for a checkpoint again once the person signed in; the answer goes to that proxy
// alone, not to the next one the settings name, and to no page of a package and no log.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-eth-proxy-sign-in.test.ts
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { createServer as createTlsServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { isIP } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { CheckpointReading } from '../../src/packages/helios/integration/checkpoints.js'
import { HELIOS_DECLARATION_ID, HELIOS_ORIGIN } from '../../src/packages/helios/integration/declaration.js'
import { ETHEREUM_ENDPOINTS } from '../../src/packages/helios/integration/endpoints.js'
import { READING_GLOBAL, TEST_VALUE_NAME } from '../../src/packages/helios/integration/test-seam.js'
import { seamRaw } from '../integrations/channel-support.js'
import { overlayShown, safely, shoot, waitOverlay } from '../support/auth-support.js'
import { serverIdentity } from '../support/integration-servers.js'
import type { ServerIdentity } from '../support/integration-servers.js'
import { ipfsGatewayEnv, READER_HOST, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { REAL_IPFS_NODE } from '../support/launch-env.mjs'
import { clickAddressBarRetrying, closeElectronApp, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, launchElectron, mainOutput } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { basicOf, startSignInProxy } from './sign-in-proxy.js'
import type { Login, SignInProxy } from './sign-in-proxy.js'
import { gnomeProxy, launchWithoutDesktop, verifierNames } from './system-proxy-support.js'

const ANN: Login = { username: 'ann.of.accounts', password: 'open-sesame-42' }
const OTHER: Login = { username: 'someone.else', password: 'not-that-one' }
const TITLE = 'opened behind the proxy'
const SITE = { 'index.html': `<!doctype html><meta charset="utf-8"><title>${TITLE}</title><body>here</body>` }
const TIMEOUT_MS = 180_000
const GENESIS_SECONDS = 1_606_824_023
const ROOT = `0x${'a'.repeat(64)}`
/** The servers the light client asks for a checkpoint that give the whole answer, as its package names them. */
const BEACONS = ETHEREUM_ENDPOINTS.checkpointBeaconApis.map((server) => new URL(server).hostname)
const HELIOS_PRINCIPAL = integrationPrincipal(HELIOS_ORIGIN, HELIOS_DECLARATION_ID) as string

let scratch = ''
let gateway: Awaited<ReturnType<typeof startNamedGateway>>
let identity: ServerIdentity
let beacon: Server
let page: Server
let app: ElectronApplication | undefined
const proxies: SignInProxy[] = []

const portOf = (server: Server): number => (server.address() as AddressInfo).port
async function listen (server: Server): Promise<Server> {
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done) })
  return server
}

/** A beacon server whose finalized block, an hour old, is `ROOT`, served as a bootstrap too, under the names of `BEACONS`. */
function beaconServer (): Server {
  const first = (Math.floor((Date.now() / 1000 - 3600 - GENESIS_SECONDS) / 12) | 31) - 31
  const header = (root: string, slot: number): unknown => ({ execution_optimistic: false, finalized: true, data: { root, canonical: true, header: { message: { slot: String(slot) } } } })
  const answers = new Map<string, unknown>([
    ['/eth/v1/beacon/headers/finalized', header(`0x${'e'.repeat(64)}`, first + 31)],
    [`/eth/v1/beacon/blocks/${String(first)}/root`, { data: { root: ROOT } }],
    [`/eth/v1/beacon/headers/${String(first)}`, header(ROOT, first)],
    [`/eth/v1/beacon/light_client/bootstrap/${ROOT}`, { version: 'fulu', data: { header: { beacon: { slot: String(first) } } } }]
  ])
  return createTlsServer({ key: identity.key, cert: identity.cert }, (request, response) => {
    const answer = answers.get(request.url ?? '')
    response.writeHead(answer === undefined ? 404 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(answer ?? { message: 'not found' }))
  })
}

async function proxyFor (login: Login, realm: string): Promise<SignInProxy> {
  const proxy = await startSignInProxy(login, realm)
  proxies.push(proxy)
  if (gateway.tlsPort === undefined) throw new Error('the gateway answers under no name')
  proxy.carry(READER_HOST, gateway.tlsPort)
  for (const name of BEACONS) proxy.carry(name, portOf(beacon))
  proxy.carry('ordinary.test', portOf(page))
  return proxy
}

/** Two names on the fixture gateway. */
const fixtures = (): Record<string, string> => ({
  ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'one.eth': `ipfs://${gateway.roots['site']!}`, 'two.eth': `ipfs://${gateway.roots['site']!}` }),
  ...ipfsGatewayEnv(gateway)
})

/** The light client itself, in a release whose own checkpoint is taken to be too old to use, asking the servers its package names. */
const lightClient = (): Record<string, string> => ({
  ORIVON_ETH_LIGHT_CLIENT: 'on',
  ORIVON_TEST_INTEGRATION_VALUES: JSON.stringify({ [TEST_VALUE_NAME]: JSON.stringify({ shippedCheckpointAgeDays: 30 }) }),
  ...identity.env({}, ipfsGatewayEnv(gateway))
})

/** A shell on a computer whose desktop names `proxy`. */
async function launch (proxy: SignInProxy, env = fixtures()): Promise<{ chrome: Page, desktop: ReturnType<typeof gnomeProxy> }> {
  const desktop = gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), proxy.port)
  const running = await launchWithoutDesktop(async () => await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER],
    env: { ...desktop.env, ...env }
  }))
  app = running
  const chrome = findChrome(running)
  await waitForAddressBarStable(chrome)
  return { chrome, desktop }
}

const running = (): ElectronApplication => app ?? (() => { throw new Error('no shell runs') })()
const text = async (sheet: Page, selector: string): Promise<string> => (await sheet.locator(selector).first().innerText()).trim()

async function answer (login: Login): Promise<void> {
  const sheet = await waitOverlay(running(), 'auth-sheet')
  await sheet.waitForSelector('#auth-username')
  await sheet.fill('#auth-username', login.username)
  await sheet.fill('#auth-password', login.password)
  await safely(sheet.click('button[type=submit]'))
}

/** The document of the tab that shows `host`, once it is `title`'s. */
async function pageHtml (host: string, title: string): Promise<string | undefined> {
  let html: string | undefined
  await waitFor(async () => {
    html = await running().evaluate(async ({ webContents }, [wanted, name]) => {
      const contents = webContents.getAllWebContents().find((one) => !one.isDestroyed() && one.getURL().startsWith(`https://${wanted}`) && one.getTitle() === name && !one.isLoading())
      return contents === undefined ? undefined : await contents.executeJavaScript('document.documentElement.outerHTML') as string
    }, [host, title] as const).catch(() => undefined)
    return html !== undefined
  }, 60_000)
  return html
}

/** Every word a password or username could have been written down as. */
function expectNothingWritten (...logins: Login[]): void {
  const log = mainOutput(running())
  for (const login of logins) for (const secret of [login.username, login.password, basicOf(login).slice(6)]) expect(log.includes(secret), 'the log holds a username or password').toBe(false)
}

describe.skipIf(process.platform !== 'linux')('a computer whose proxy asks for a sign-in', () => {
  beforeAll(async () => {
    scratch = mkdtempSync(join(tmpdir(), 'orivon-proxy-sign-in-'))
    gateway = await startNamedGateway({ site: SITE })
    identity = serverIdentity(BEACONS)
    beacon = await listen(beaconServer())
    page = await listen(createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>an ordinary page</title>') }))
  })

  afterEach(async () => {
    if (app !== undefined) await closeElectronApp(app)
    app = undefined
    for (const proxy of proxies.splice(0)) await proxy.close()
  })

  afterAll(async () => {
    await gateway.close()
    for (const server of [beacon, page]) await new Promise<void>((done) => { server.close(() => { done() }); server.closeAllConnections() })
    identity.close()
    rmSync(scratch, { recursive: true, force: true })
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it('[eth-page-behind-a-proxy-that-asks-for-a-sign-in] a .eth page asks for it once, over its own tab, and then opens by itself; so does everything after it', async () => {
    const proxy = await proxyFor(ANN, 'Accounts')
    const { chrome } = await launch(proxy)
    await delay(ABSENCE_SETTLE_MS)
    expect(await overlayShown(running(), 'auth-sheet'), 'nothing is asked while no page waits').toBe(false)

    await clickAddressBarRetrying(chrome, 'https://one.eth/')
    let sheet = await waitOverlay(running(), 'auth-sheet')
    await sheet.waitForSelector('#auth-username')
    expect(await text(sheet, '.sheet-title')).toBe('Sign in to the proxy')
    expect(await text(sheet, '.origin')).toBe(`127.0.0.1:${String(proxy.port)}`)
    expect(await text(sheet, '.auth-line')).toBe('This proxy needs a username and password.')
    expect(await sheet.locator('#auth-remember').count(), 'a proxy\'s password is not kept on disk').toBe(0)
    await shoot(running(), chrome, sheet, 'proxy-sign-in-eth')

    await answer({ ...ANN, password: 'a-typo' })
    expect(await waitFor(async () => { sheet = await waitOverlay(running(), 'auth-sheet'); return await sheet.locator('.problem').count() === 1 }), 'a wrong password asks again').toBe(true)
    expect(await sheet.inputValue('#auth-username')).toBe(ANN.username)
    expect(proxy.authorizations, 'a typing error is sent once, however many requests wait').toEqual([basicOf({ ...ANN, password: 'a-typo' })])
    await answer(ANN)
    const opened = await waitForTab(chrome, { title: TITLE }, 60_000)
    expect(opened.ok, `the page opened by itself: ${JSON.stringify(opened.info)}`).toBe(true)

    const asked = proxy.seen.length
    await clickAddressBarRetrying(chrome, 'https://two.eth/')
    expect(await pageHtml('two.eth', TITLE), 'the next site opens').toContain('here')
    await clickAddressBarRetrying(chrome, 'http://ordinary.test/')
    expect((await waitForTab(chrome, { title: 'an ordinary page' }, 60_000)).ok, 'an ordinary page, in a session that never signed in, opens too').toBe(true)
    expect(await overlayShown(running(), 'auth-sheet')).toBe(false)
    expect(proxy.seen.length).toBeGreaterThan(asked)
    expect(proxy.seen.some(({ what, signedIn }) => what === `CONNECT ${READER_HOST}:443` && signedIn === 'right'), 'the site\'s files came through the proxy, asked for by name').toBe(true)
    expect(verifierNames(proxy.seen.map(({ what }) => what)), 'no name the verifier serves was put to the proxy').toEqual([])
    expect(new Set(proxy.authorizations.slice(1)), 'and never again').toEqual(new Set([basicOf(ANN)]))
    expectNothingWritten(ANN, { ...ANN, password: 'a-typo' })
  }, TIMEOUT_MS)

  it('a cancelled sheet leaves a page that says so, and nothing asks again until its button is pressed', async () => {
    const proxy = await proxyFor(ANN, 'Accounts')
    const { chrome } = await launch(proxy)
    await clickAddressBarRetrying(chrome, 'https://one.eth/')
    const sheet = await waitOverlay(running(), 'auth-sheet')
    await safely(sheet.click('.btn-row .btn:not(.primary)'))
    const html = await pageHtml('one.eth', 'Your proxy asks for a sign-in')
    expect(html).toContain('Sign in to the proxy')
    expect(html, 'the page does not load again by itself').not.toContain('http-equiv="refresh"')
    const shown = running().windows().find((one) => one.url().startsWith('https://one.eth')) as Page
    await shoot(running(), chrome, shown, 'proxy-asks-page')
    await delay(8_000)
    expect(await overlayShown(running(), 'auth-sheet'), 'no request in the background asks again').toBe(false)

    // A page that loads itself again, by a script here, is not the person: its request goes unanswered as before.
    const before = proxy.seen.length
    await shown.evaluate(() => { document.getElementById('sign-in-to-proxy')?.click() }).catch(() => {})
    expect(await waitFor(() => proxy.seen.length > before), 'the page loaded again, and what it needs was asked for').toBe(true)
    expect(await pageHtml('one.eth', 'Your proxy asks for a sign-in')).toContain('Sign in to the proxy')
    await delay(ABSENCE_SETTLE_MS)
    expect(await overlayShown(running(), 'auth-sheet')).toBe(false)

    // Not waited for: the press ends when the page it loads does, which is after the answer, and after the reader's rest from servers it could not reach.
    const pressed = safely(shown.click('#sign-in-to-proxy', { timeout: 60_000 }))
    await answer(ANN)
    await pressed
    expect((await waitForTab(chrome, { title: TITLE }, 60_000)).ok, 'the page opened by itself').toBe(true)
  }, TIMEOUT_MS)

  it('the light client asks the servers its package names, by name, and does so again once the person signed in', async () => {
    const proxy = await proxyFor(ANN, 'Accounts')
    const { chrome } = await launch(proxy, lightClient())
    await clickAddressBarRetrying(chrome, 'https://no-such-fixture.eth/')
    const asked = (): SignInProxy['seen'] => proxy.seen.filter(({ what }) => BEACONS.some((name) => what === `CONNECT ${name}:443`))
    await waitOverlay(running(), 'auth-sheet')
    expect(await waitFor(() => asked().length > 0), 'its servers are asked of the proxy by name').toBe(true)
    expect(asked().filter(({ signedIn }) => signedIn !== 'none')).toEqual([])
    await answer(ANN)
    let reading: CheckpointReading | undefined
    const fetched = await waitFor(async () => {
      reading = await seamRaw<CheckpointReading>(running(), 'call', HELIOS_PRINCIPAL, READING_GLOBAL).catch(() => undefined)
      return reading?.ok === true && reading.source === 'fetched'
    }, 60_000)
    expect(fetched, `the checkpoint was fetched through the proxy: ${JSON.stringify(reading)}`).toBe(true)
    expect(new Set(asked().filter(({ signedIn }) => signedIn === 'right').map(({ what }) => what))).toEqual(new Set(BEACONS.map((name) => `CONNECT ${name}:443`)))
    expect(await overlayShown(running(), 'auth-sheet')).toBe(false)
    expect(verifierNames(proxy.seen.map(({ what }) => what))).toEqual([])
    expectNothingWritten(ANN)
  }, TIMEOUT_MS)

  it('gives the answer to no other proxy the settings come to name', async () => {
    const [first, second] = [await proxyFor(ANN, 'Accounts'), await proxyFor(OTHER, 'Accounts')]
    const { chrome, desktop } = await launch(first)
    await clickAddressBarRetrying(chrome, 'https://one.eth/')
    await answer(ANN)
    expect((await waitForTab(chrome, { title: TITLE }, 60_000)).ok).toBe(true)

    desktop.write(second.port)
    expect(await waitFor(async () => (await running().evaluate(async ({ session }) => await session.defaultSession.resolveProxy('http://ordinary.test/'))).includes(String(second.port)), 60_000), 'the settings moved').toBe(true)
    await clickAddressBarRetrying(chrome, 'http://ordinary.test/')
    const sheet = await waitOverlay(running(), 'auth-sheet')
    await sheet.waitForSelector('#auth-username')
    expect(await text(sheet, '.origin')).toBe(`127.0.0.1:${String(second.port)}`)
    expect(await sheet.inputValue('#auth-username')).toBe('')
    expect(second.authorizations, 'the second proxy was sent no sign-in').toEqual([])
    await answer(OTHER)
    expect((await waitForTab(chrome, { title: 'an ordinary page' }, 60_000)).ok).toBe(true)
    expect(new Set(second.authorizations)).toEqual(new Set([basicOf(OTHER)]))
    expect(new Set(first.authorizations)).toEqual(new Set([basicOf(ANN)]))
    expectNothingWritten(ANN, OTHER)
  }, TIMEOUT_MS)

  it.skipIf(!existsSync(resolve('resources', 'ipfs-node', 'ipfs-node.js')))('[local-node-signs-in-to-the-proxy] the IPFS node signs in with the same answer, and asks for it when it is the first to meet the proxy', async () => {
    const proxy = await proxyFor(ANN, 'Accounts')
    // The real node, so no fixture names: its peers and lookup servers are asked of the proxy, which reaches none of them.
    const { chrome } = await launch(proxy, REAL_IPFS_NODE)
    await clickAddressBarRetrying(chrome, 'ipfs://bafybeifx7yeb55armcsxwwitkymga5xf53dxiarykms3ygqic223w5sk3m/')
    await answer(ANN)
    // Only an integration's connection asks for an address: a page and Orivon's own requests name a host.
    const byAddress = (): SignInProxy['seen'] => proxy.seen.filter(({ what }) => isIP(what.replace(/^CONNECT /, '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '')) !== 0)
    expect(await waitFor(() => byAddress().filter(({ signedIn }) => signedIn === 'right').length >= 3, 120_000), `the node signed in: ${JSON.stringify(proxy.seen.slice(-8))}`).toBe(true)
    expect(await overlayShown(running(), 'auth-sheet')).toBe(false)
    expect(new Set(proxy.authorizations)).toEqual(new Set([basicOf(ANN)]))
    expectNothingWritten(ANN)
  }, TIMEOUT_MS)
})
