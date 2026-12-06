// A website that picked the third-party tunnel, measured end to end. The tunnel is a page (test/apps/integrations/relay-tunnel/)
// that the person installed and made the active one; the routes file names one website and one `.eth` name as `integration`. Each
// arrives only through the tunnel's own sockets (the tunnel records the name it was asked for), a decoy on the name's own address is
// never reached, a website with no pick keeps its own way, a tab set to direct keeps the tunnel such a website picked while it sends
// the others direct, and when the tunnel is removed the sites that picked it go through the built-in tunnel at once, with their pick
// and their profile where they were. The person chooses the tunnel where they choose the others: Settings > Tunnels lists it as the
// default tunnel's third option (after a question about what Orivon's own requests then depend on), the site-info tunnel page lists
// it beside Nym and the proxy and sends one site through it, and after the removal both say which tunnel went and where sites go now.
// With the whole browser on the installed tunnel, a site with no pick and the gateway a `.eth` name is read from leave through it
// alone, and a site it cannot reach fails with no fallback to the built-in tunnel or a direct one.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-third-party-tunnel.test.ts
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { createServer as createSocketServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { ThirdPartyTunnelSeam } from '../../src/main/dev/dev-third-party-tunnel.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { READER_HOST, ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { namedRelayTunnelSiteFiles } from '../apps/integrations/relay-tunnel/named-site.mjs'
import { EMPTY_WASM, FAKE_NYM_MODULE } from '../app-behaviours/nym-stand-in.js'
import { assertNoElectronSurvivors, profileDirOf } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying, navigateToFixture } from '../support/e2e-helpers.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { activeTabInfo, delay, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf, openSettings } from '../support/web3sites-kept-support.js'
import { SITE_PUBLISHER, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { seam } from './channel-support.js'

const TUNNEL_SITE = 'namedrelay.eth'
const TUNNEL_ORIGIN = `https://${TUNNEL_SITE}`
const RELAY = integrationPrincipal(TUNNEL_ORIGIN, 'relay') ?? ''
const WEB = 'integration-site.test'
const PLAIN = 'plain-site.test'
/** Sites with no pick of their own, for the whole browser on the installed tunnel: one the tunnel reaches, one it cannot. */
const NOPICK = 'no-pick-site.test'
const BROKEN = 'broken-relay-site.test'
const ETH_SITE = 'integsite.eth'
const PLAIN_ETH = 'plaineth.eth'
const GATEWAY = 'gw.third.test'
const NAME = 'Relay tunnel'
/** The site the tunnel came from as the pages write it: a `.eth` site is shown as the address a person types. */
const FROM = `ipfs://${TUNNEL_SITE}`
const ETH_PAGE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>eth fixture</title><body>eth fixture</body>' }
/** A page of its own for the `.eth` name read with the whole browser on the tunnel, so no earlier read of the same bytes stands in for it. */
const WHOLE_PAGE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>eth fixture whole</title><body>eth fixture whole</body>' }

interface Hosted { readonly port: number, readonly hits: () => number, readonly close: () => Promise<void> }
interface Asked { readonly host: string, readonly port: number, readonly isolation: string, readonly dialed: { readonly host: string, readonly port: number } }

async function host (title: string): Promise<Hosted> {
  let hits = 0
  const server: Server = createServer((_request, response) => { hits += 1; response.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>${title}</title><body>${title}</body>`) })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { port: (server.address() as AddressInfo).port, hits: () => hits, close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) } }
}

let dir: string
let rig: Rig
let real: Awaited<ReturnType<typeof startFixtureGateway>>
let decoyWeb: Hosted
let realWeb: Hosted
let nymWeb: Hosted
let pickedWeb: Hosted
let plain: Hosted
let nopickDecoy: Hosted
let nopickReal: Hosted
let brokenDecoy: Hosted
let app: ElectronApplication
let chrome: Page
let nymLog: string
const cleanups: Array<() => Promise<void> | void> = []

const urlOf = (name: string, port: number): string => `http://${name}:${String(port)}/`
const nymLines = (): string[] => readFileSync(nymLog, 'utf8').split('\n').filter((line) => line !== '')

const tunnel = async <K extends keyof ThirdPartyTunnelSeam>(method: K, ...args: Parameters<ThirdPartyTunnelSeam[K]>): Promise<ReturnType<ThirdPartyTunnelSeam[K]>> =>
  await app.evaluate(async (_electron, [name, params]) => {
    const found = (globalThis as unknown as { __orivonDevThirdPartyTunnel?: Record<string, (...rest: unknown[]) => unknown> }).__orivonDevThirdPartyTunnel
    if (found === undefined) throw new Error('the third-party tunnel seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return await found[name as string]!(...(params as unknown[]))
  }, [method, args] as const) as ReturnType<ThirdPartyTunnelSeam[K]>

const asked = async (): Promise<Asked[]> => await seam<Asked[]>(app, 'call', RELAY, 'probeTargets')

const findPopup = (): Page | undefined => app.windows().find((window) => window.url().includes('/site-info/') && !window.isClosed())

/** The tunnel button's popover, open on the tunnel page of the tab in front. */
const openTunnelPage = async (): Promise<Page> => {
  await chrome.click('#tunnel-btn')
  expect(await waitFor(() => findPopup() !== undefined)).toBe(true)
  const popover = findPopup() as Page
  await popover.waitForSelector('#tunnel-switch-nym')
  return popover
}

const closeTunnelPage = async (): Promise<void> => {
  await chrome.click('#tunnel-btn')
  expect(await waitFor(() => findPopup() === undefined)).toBe(true)
  await delay(300)
}

const savedSetting = (key: string): unknown => {
  const profile = profileDirOf(app)
  if (profile === undefined) throw new Error('the launch has no profile directory')
  return (JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')) as { values?: Record<string, unknown> }).values?.[key]
}

const sessionName = async (address: string): Promise<string | null> => await app.evaluate(({ webContents, session }, url) => {
  const contents = webContents.getAllWebContents().find((wc) => wc.getURL() === url)
  if (contents === undefined) return null
  for (const name of ['tunnel-profile-memory', 'proxy-profile-memory', 'third-party-tunnel-profile-memory', 'direct-profile-memory']) if (contents.session === session.fromPartition(name)) return name
  return contents.session === session.defaultSession ? 'default' : 'other'
}, address)

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-third-party-tunnel-e2e-'))
  const moduleDir = join(dir, 'module')
  mkdirSync(moduleDir)
  writeFileSync(join(moduleDir, 'smolmix_wasm.js'), FAKE_NYM_MODULE)
  writeFileSync(join(moduleDir, 'smolmix_wasm_bg.wasm'), EMPTY_WASM)
  decoyWeb = await host('direct-leak')
  realWeb = await host('through-integration')
  nymWeb = await host('through-nym')
  pickedWeb = await host('through-integration-picked')
  plain = await host('plain-direct')
  nopickDecoy = await host('direct-leak-nopick')
  nopickReal = await host('through-integration-nopick')
  brokenDecoy = await host('direct-leak-broken')
  // A port nothing listens on: the tunnel is asked for the site and cannot reach what it maps it to.
  const closedPort = await new Promise<number>((resolve) => { const probe = createSocketServer(); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address() as AddressInfo; probe.close(() => { resolve(port) }) }) })
  real = await startNamedGateway({ tunnelled: ETH_PAGE, whole: WHOLE_PAGE })
  // The gateway name the browser reads is the rig's, which holds the tunnel's own site and not the `.eth` page: a read of that page that did not go through the tunnel finds nothing.
  rig = await startRig({ v1: await withDeclaredTree(namedRelayTunnelSiteFiles({ names: {
    [WEB]: { host: '127.0.0.1', port: realWeb.port },
    [PLAIN]: { host: '127.0.0.1', port: pickedWeb.port },
    [NOPICK]: { host: '127.0.0.1', port: nopickReal.port },
    [BROKEN]: { host: '127.0.0.1', port: closedPort },
    [GATEWAY]: { host: '127.0.0.1', port: Number(new URL(real.url).port) },
    [READER_HOST]: { host: '127.0.0.1', port: real.tlsPort ?? 0 }
  } })) }, {})
  nymLog = join(dir, 'fake.log')
  writeFileSync(nymLog, '')
  const nymConfig = join(dir, 'fake.json')
  writeFileSync(nymConfig, JSON.stringify({ log: nymLog, targets: { [`${WEB}:${String(decoyWeb.port)}`]: { host: '127.0.0.1', port: nymWeb.port } } }))
  const gatewayPort = new URL(rig.gateway.url).port
  cleanups.push(async () => { await decoyWeb.close(); await realWeb.close(); await nymWeb.close(); await pickedWeb.close(); await plain.close(); await nopickDecoy.close(); await nopickReal.close(); await brokenDecoy.close(); await real.close(); await rig.close() }, () => { rmSync(dir, { recursive: true, force: true }) })

  const launched = await launchShell({
    env: {
      ORIVON_TEST_NYM_MODULE: moduleDir,
      ORIVON_TEST_NYM_FAKE: nymConfig,
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ [TUNNEL_SITE]: { contenthash: `ipfs://${rig.gateway.roots['v1']!}`, owner: SITE_PUBLISHER }, [ETH_SITE]: `ipfs://${real.roots['tunnelled']!}`, [PLAIN_ETH]: `ipfs://${real.roots['whole']!}` }),
      ...ipfsGatewayEnv(rig.gateway),
      ORIVON_TEST_DOH: `http://${GATEWAY}:${gatewayPort}/dns-query`
    },
    args: [`--host-resolver-rules=MAP ${WEB} 127.0.0.1, MAP ${PLAIN} 127.0.0.1, MAP ${NOPICK} 127.0.0.1, MAP ${BROKEN} 127.0.0.1, MAP ${GATEWAY} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`],
    seedProfile: async (userDataDir: string) => {
      // The browser is on no tunnel as a whole; the two sites that picked the third-party tunnel say so in the routes file, as a person's picks are saved.
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 2, values: { 'web3.scoreProvider': rig.providerAddress } }))
      const picked = [urlOf(WEB, decoyWeb.port).replace(/\/$/, ''), `https://${ETH_SITE}`]
      writeFileSync(join(userDataDir, 'routes.json'), JSON.stringify({ version: 1, profiles: 1, kinds: 1, origins: picked, via: Object.fromEntries(picked.map((origin) => [origin, 'integration'])), off: [], apart: [], apartProxy: [], apartDirect: [], apartIntegration: [] }))
    }
  })
  app = launched.app
  chrome = launched.chrome
  const listening = await waitFor(async () => await app.evaluate(() => { const fixtures = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; fixtures?.start?.(); return fixtures?.listening === true }), 30_000)
  if (!listening) throw new Error('the verifier host never reported listening')
}, 360_000)

afterAll(async () => {
  await app.close().catch(() => {})
  for (const cleanup of cleanups) await cleanup()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const open = async (url: string, title: string): Promise<void> => {
  await clickAddressBarRetrying(chrome, url)
  const shown = await waitForTab(chrome, { address: url, title }, 60_000)
  expect(shown.ok, `${url} showed ${title} (${JSON.stringify(shown.info)})`).toBe(true)
}

const WEB_ORIGIN = (): string => urlOf(WEB, decoyWeb.port).replace(/\/$/, '')

it('[third-party-tunnel] a website that picked the tunnel before one is active goes through the built-in tunnel, never direct', async () => {
  const facts = await tunnel('facts', WEB_ORIGIN())
  expect(facts, 'the pick reads as the built-in tunnel while no integration is active, and the site keeps its profile').toMatchObject({ kind: 'nym', profile: 'integration' })

  await open(urlOf(WEB, decoyWeb.port), 'through-nym')
  expect(nymLines().some((line) => line.startsWith('tcp ') && line.endsWith(`${WEB}:${String(decoyWeb.port)}`)), nymLines().join('|')).toBe(true)
  expect(decoyWeb.hits(), 'it never went direct').toBe(0)
}, 4 * QA_TEST_TIMEOUT_MS)

it('[third-party-tunnel] once the installed tunnel is the active one, the website and the .eth name arrive through its sockets and nowhere else, and a site with no pick keeps its own way', async () => {
  await devGrant(app, grantRequest(TUNNEL_ORIGIN, manifestOf('app.orivon.integrations.tunnel', 'Named relay tunnel site')))
  const installed = await seam<{ outcome: string }>(app, 'install', `${TUNNEL_ORIGIN}/`, ['relay'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  const started = await seam<{ ok: boolean }>(app, 'start', RELAY)
  expect(started.ok, JSON.stringify(started)).toBe(true)
  expect(await tunnel('activate', RELAY)).toEqual({ ok: true })
  expect(await waitFor(async () => (await tunnel('facts', WEB_ORIGIN())).kind === 'integration', 30_000), 'the site now leaves through the tunnel integration').toBe(true)
  const nymBefore = nymLines().length

  const webUrl = `${urlOf(WEB, decoyWeb.port)}after-activation`
  await open(webUrl, 'through-integration')
  const web = (await asked()).find((entry) => entry.host === WEB)
  expect(web, 'the tunnel was asked for the site\'s name').toBeDefined()
  expect(web?.port).toBe(decoyWeb.port)
  expect(web?.dialed, 'and dialled the address it maps the name to').toEqual({ host: '127.0.0.1', port: realWeb.port })
  expect(web?.isolation, 'with a token that names neither an origin nor a sign-in').toMatch(/^[0-9a-f]{32}$/)
  expect(await sessionName(webUrl), 'the site lives in the profile of the third-party tunnel').toBe('third-party-tunnel-profile-memory')
  expect(decoyWeb.hits(), 'nothing went direct').toBe(0)
  expect(nymLines().length, 'and nothing went through the built-in tunnel').toBe(nymBefore)

  const plainUrl = urlOf(PLAIN, plain.port)
  await open(plainUrl, 'plain-direct')
  expect((await asked()).some((entry) => entry.host === PLAIN), 'a site with no pick never reaches the tunnel').toBe(false)
  expect(await sessionName(plainUrl), 'and stays in the shared session').toBe('default')

  await navigateToFixture(app, `https://${ETH_SITE}/`, 'eth fixture')
  expect((await asked()).some((entry) => entry.host === READER_HOST), 'the IPFS reader read the .eth name\'s gateway through the tunnel').toBe(true)
  expect(real.requests.filter((request) => request.endsWith('?format=raw')).length, 'and the gateway behind the tunnel was asked').toBeGreaterThan(0)
  expect(rig.gateway.requests.some((request) => request.includes(real.roots['tunnelled']!)), 'while the gateway on the name\'s own address was never asked for it').toBe(false)
}, 6 * QA_TEST_TIMEOUT_MS)

/** Gives the active tab the choice through the test seam, or takes it away with null, and checks the seam found the tab. */
const giveChoice = async (choice: string | null): Promise<void> => {
  const tabId = (await activeTabInfo(chrome)).activeId as string
  const done = await app.evaluate((_electron, [id, value]) => (globalThis as unknown as { __orivonDevTabTunnel?: { set: (tab: string, choice: string | null) => boolean } }).__orivonDevTabTunnel?.set(id as string, value as string | null), [tabId, choice])
  expect(done, 'the test seam found the tab').toBe(true)
}

it('[third-party-tunnel] a tab set to direct keeps the installed tunnel a website picked, and sends a website with no pick direct', async () => {
  await giveChoice('direct')
  try {
    const nymBefore = nymLines().length
    const webUrl = `${urlOf(WEB, decoyWeb.port)}in-a-direct-tab`
    await open(webUrl, 'through-integration')
    expect(await sessionName(webUrl), 'the picked website stays in the profile of the installed tunnel').toBe('third-party-tunnel-profile-memory')
    expect(decoyWeb.hits(), 'it never went direct').toBe(0)
    expect(nymLines().length, 'nor through the built-in tunnel').toBe(nymBefore)

    const plainUrl = `${urlOf(PLAIN, plain.port)}in-a-direct-tab`
    await open(plainUrl, 'plain-direct')
    expect(await sessionName(plainUrl), 'a website with no pick goes direct in that tab').toBe('direct-profile-memory')
  } finally {
    await giveChoice(null)
  }
}, 4 * QA_TEST_TIMEOUT_MS)

it('[third-party-tunnel] Settings > Tunnels lists the installed tunnel as the default tunnel\'s third option, and says what Orivon\'s own requests depend on before it is chosen', async () => {
  const settings = await openSettings(app, chrome, 'tunnels')
  await settings.waitForSelector('#row-route-kind select')
  const label = `${NAME} \u00b7 from ${FROM}`
  expect(await settings.locator('#row-route-kind option').allTextContents(), 'the two built in, then the installed one with the site it came from').toEqual(['Nym (built in)', 'Your own SOCKS5 address', label])

  await settings.selectOption('#row-route-kind select', 'integration')
  await settings.waitForSelector('#row-route-kind .route-confirm')
  const asking = await settings.locator('#row-route-kind .route-confirm').textContent()
  expect(asking, 'it names the tunnel the requests depend on').toContain(`Orivon's own requests depend on ${NAME}`)
  expect(asking, 'and the list that can switch integrations off').toContain('the list that can switch integrations off')
  expect(asking, 'and that nothing falls back').toContain('no other tunnel and no direct connection')
  expect(savedSetting('network.route.kind'), 'nothing is saved before the person says yes').not.toBe('integration')
  expect(await settings.locator('#row-route-kind select').inputValue(), 'and the choice still shows what is saved').toBe('nym')

  await settings.click('#route-installed-cancel')
  await settings.waitForSelector('#row-route-kind .route-confirm', { state: 'detached' })
  expect(savedSetting('network.route.kind')).not.toBe('integration')

  await settings.selectOption('#row-route-kind select', 'integration')
  await settings.click('#route-installed-use')
  expect(await waitFor(() => savedSetting('network.route.kind') === 'integration', 20_000), 'Use saves the choice').toBe(true)
  expect(await settings.locator('#row-route-kind select').inputValue()).toBe('integration')
  expect(await settings.locator('#row-route-kind .route-confirm').count()).toBe(0)
  expect(await settings.locator('#route-everywhere-installed').textContent(), 'and the whole-browser switch says it again before it is turned on').toContain(`Orivon's own requests depend on ${NAME}`)
  await settings.close()
}, 4 * QA_TEST_TIMEOUT_MS)

it('[third-party-tunnel] the site-info tunnel page lists the installed tunnel beside Nym and the proxy, and choosing it for one site sends that site through it', async () => {
  const plainUrl = urlOf(PLAIN, plain.port)
  await open(plainUrl, 'plain-direct')
  const popover = await openTunnelPage()
  expect(await popover.locator('.tunnel-row[data-tunnel]').evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset['tunnel'])), 'three tunnels, the installed one last').toEqual(['nym', 'socks5', 'integration'])
  expect(await popover.locator('.tunnel-row[data-tunnel="integration"] .tunnel-label').textContent()).toBe(NAME)
  expect(await popover.locator('.tunnel-row[data-tunnel="integration"] .tunnel-from').textContent(), 'with the site it came from under its name').toBe(`from ${FROM}`)
  expect(await popover.locator('#tunnel-switch-integration').getAttribute('aria-checked')).toBe('false')

  await popover.click('#tunnel-switch-integration')
  await popover.waitForSelector('.tunnel-notice')
  expect(await popover.locator('.tunnel-notice-text').textContent(), 'the first move into the profile is asked first, as for the others').toContain('This site moves to your tunnel profile')
  await popover.click('#tunnel-notice-confirm')
  const shown = await waitForTab(chrome, { address: plainUrl, title: 'through-integration-picked' }, 60_000)
  expect(shown.ok, `the site loaded through the installed tunnel (${JSON.stringify(shown.info)})`).toBe(true)
  expect((await asked()).some((entry) => entry.host === PLAIN), 'the tunnel was asked for the site\'s name').toBe(true)
  expect(await sessionName(plainUrl), 'and the site lives in the profile of the third-party tunnel').toBe('third-party-tunnel-profile-memory')
  expect(await tunnel('facts', plainUrl.replace(/\/$/, '')), 'a row sets the tab alone: the site has no pick of its own yet').toMatchObject({ kind: null })

  const lit = await openTunnelPage()
  expect(await lit.locator('#tunnel-switch-integration').getAttribute('aria-checked'), 'the page shows the tunnel the tab goes through').toBe('true')
  expect(await lit.locator('#tunnel-switch-nym').getAttribute('aria-checked')).toBe('false')
  await lit.click('#tunnel-switch-always')
  await lit.waitForSelector('#tunnel-switch-always[aria-checked="true"]')
  expect(await waitFor(async () => (await tunnel('facts', plainUrl.replace(/\/$/, ''))).kind === 'integration', 20_000), '"Always use for this site" keeps the installed tunnel as the site\'s own pick').toBe(true)
  expect(await tunnel('facts', plainUrl.replace(/\/$/, ''))).toMatchObject({ kind: 'integration', profile: 'integration' })
  await closeTunnelPage()
}, 6 * QA_TEST_TIMEOUT_MS)

it('[third-party-tunnel] with the whole browser on the installed tunnel, a site with no pick and the .eth names Orivon reads leave through it alone, and when it cannot carry a site the load fails with no fallback', async () => {
  const settings = await openSettings(app, chrome, 'tunnels')
  await settings.waitForSelector('#row-route-kind select')
  await settings.selectOption('#row-route-kind select', 'nym')
  // A choice equal to the setting's default is not written down, so Nym shows as the key being gone.
  expect(await waitFor(() => savedSetting('network.route.kind') !== 'integration', 20_000), 'the default tunnel is Nym first').toBe(true)
  await settings.locator('#row-route-everywhere input[type=checkbox]').click()
  expect(await waitFor(() => savedSetting('network.tunnel.everywhere') === true, 20_000), 'the whole browser is on the default tunnel').toBe(true)
  await settings.selectOption('#row-route-kind select', 'integration')
  await settings.click('#route-installed-use')
  expect(await waitFor(() => savedSetting('network.route.kind') === 'integration', 20_000), 'the whole browser is on the installed tunnel').toBe(true)
  await settings.close()
  const nymBefore = nymLines().length

  const noPickUrl = `${urlOf(NOPICK, nopickDecoy.port)}whole-browser`
  await open(noPickUrl, 'through-integration-nopick')
  const reached = (await asked()).find((entry) => entry.host === NOPICK)
  expect(reached, 'a site with no pick of its own reached the tunnel').toBeDefined()
  expect(reached?.dialed, 'which dialled the address it maps the name to').toEqual({ host: '127.0.0.1', port: nopickReal.port })
  expect(nopickDecoy.hits(), 'nothing went direct').toBe(0)
  expect(nymLines().length, 'and nothing went through the built-in tunnel').toBe(nymBefore)

  const gatewayAsked = (await asked()).filter((entry) => entry.host === READER_HOST).length
  await navigateToFixture(app, `https://${PLAIN_ETH}/`, 'eth fixture whole')
  expect((await asked()).filter((entry) => entry.host === READER_HOST).length, 'the gateway the IPFS reader reads a .eth name from was reached through the tunnel').toBeGreaterThan(gatewayAsked)
  expect(real.requests.some((request) => request.includes(real.roots['whole']!)), 'and the gateway behind the tunnel was asked for the name\'s page').toBe(true)
  expect(rig.gateway.requests.some((request) => request.includes(real.roots['whole']!)), 'while the gateway on the name\'s own address was never asked for it').toBe(false)
  expect(nymLines().length, 'and nothing went through the built-in tunnel').toBe(nymBefore)

  const brokenUrl = urlOf(BROKEN, brokenDecoy.port)
  await clickAddressBarRetrying(chrome, brokenUrl)
  expect(await waitFor(async () => (await asked()).some((entry) => entry.host === BROKEN), 30_000), 'the tunnel was asked for the site it cannot reach').toBe(true)
  expect((await waitForTab(chrome, { address: brokenUrl, title: 'direct-leak-broken' }, 8_000)).ok, 'the load fails').toBe(false)
  await delay(500)
  expect(brokenDecoy.hits(), 'it did not go direct').toBe(0)
  expect(nymLines().length, 'and it did not fall back to the built-in tunnel').toBe(nymBefore)

  const again = await openSettings(app, chrome, 'tunnels')
  await again.waitForSelector('#row-route-everywhere input[type=checkbox]')
  await again.locator('#row-route-everywhere input[type=checkbox]').click()
  expect(await waitFor(() => savedSetting('network.tunnel.everywhere') !== true, 20_000), 'the whole browser is off the tunnel again').toBe(true)
  await again.close()
}, 8 * QA_TEST_TIMEOUT_MS)

it('[third-party-tunnel] removing the tunnel sends what picked it through the built-in tunnel at once, with its pick and its profile where they were', async () => {
  const nymBefore = nymLines().filter((line) => line.includes(WEB)).length
  expect(await tunnel('remove', RELAY)).toEqual({ ok: true })
  expect(await waitFor(async () => (await tunnel('facts', WEB_ORIGIN())).kind === 'nym', 30_000), 'the site leaves through the built-in tunnel').toBe(true)

  const facts = await tunnel('facts', WEB_ORIGIN())
  expect(facts.profile, 'its profile is where it was').toBe('integration')
  expect(facts.fallback, 'the person is told which tunnel went and where the sites go now').toEqual({ name: 'Relay tunnel', builtIn: 'nym' })
  const profile = profileDirOf(app)
  if (profile === undefined) throw new Error('the launch has no profile directory')
  const saved = JSON.parse(readFileSync(join(profile, 'routes.json'), 'utf8')) as { via: Record<string, string> }
  // A plain-http origin's setting is held until the next start and never written, so the saved pick is the .eth site's.
  expect(saved.via[`https://${ETH_SITE}`], 'and a saved pick is still saved').toBe('integration')

  await open(`${urlOf(WEB, decoyWeb.port)}after-removal`, 'through-nym')
  expect(nymLines().filter((line) => line.includes(WEB)).length, 'the next load went through Nym').toBeGreaterThan(nymBefore)
  await delay(500)
  expect(decoyWeb.hits(), 'and never direct').toBe(0)
}, 4 * QA_TEST_TIMEOUT_MS)

it('[third-party-tunnel] after the removal Settings and the site-info page say which tunnel went and where sites go now, and offer only the two built in', async () => {
  const told = `${NAME} was removed, so sites use Nym again.`
  const settings = await openSettings(app, chrome, 'tunnels')
  await settings.waitForSelector('#row-route-kind select')
  expect(await settings.locator('#row-route-kind option').allTextContents(), 'the installed tunnel is no longer a choice').toEqual(['Nym (built in)', 'Your own SOCKS5 address'])
  expect(await settings.locator('#row-route-kind').textContent(), 'and the default tunnel row says what went').toContain(told)
  expect(await settings.locator('#row-route-kind select').inputValue(), 'the saved choice reads as Nym meanwhile').toBe('nym')
  await settings.close()

  const popover = await openTunnelPage()
  expect(await popover.locator('.tunnel-row[data-tunnel]').evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset['tunnel']))).toEqual(['nym', 'socks5'])
  expect(await popover.locator('.tunnel-section').textContent(), 'the page of a site that picked it says the same').toContain(told)
  await closeTunnelPage()
}, 4 * QA_TEST_TIMEOUT_MS)
