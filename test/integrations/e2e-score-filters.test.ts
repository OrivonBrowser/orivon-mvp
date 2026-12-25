// The block lists of Web3 Score providers. Two providers publish a list (a host suffix; an address prefix) and a third publishes none; the
// lists are joined, and a script, an image and a frame a page asks for from a listed host or address are cancelled before they leave,
// in the shared session, in the tunnel profile and in the direct profile, while an installed extension's blocking listener goes on cancelling
// its own requests beside them and the page itself, however a list names its host, still opens. The site info counts what the lists cancelled for the tab,
// and each provider's switch "Use its block list" on its row under Scores in Integrations takes that provider's list out of the
// union and puts it back. The providers are installed integrations of the registry, served over TLS from loopback (Chromium is told
// to trust the key); the hosts the pages name all resolve to this computer, and the tunnel profile reaches them through a SOCKS5
// fixture. The extension is the fixture of test/apps/extensions/webrequest-mv2/, which cancels the paths under /wr-ads/; the extension
// the browser ships, beside the lists, is proved by the Default Extensions package's own spec, src/packages/extensions/e2e/.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-score-filters.test.ts
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:https'
import type { Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { seedFixture } from '../support/extensions-fixtures.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { selfSigned } from '../support/self-signed.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { seedProviders, startProvider } from './score-providers-support.js'
import type { Provider } from './score-providers-support.js'
import { closeSiteInfo, openSiteInfo } from './use-support.js'

const SITES = { plain: 'plain.filter.test', tunnelled: 'tunnelled.filter.test', direct: 'direct.filter.test', listed: 'listed.filter.test' } as const
type Site = keyof typeof SITES
/** A service worker that fetches the address it is sent and answers what became of it. */
const WORKER = `self.addEventListener('message', (event) => {
  event.waitUntil(fetch(event.data, { mode: 'no-cors', cache: 'no-store' }).then(() => 'ran', () => 'blocked').then((outcome) => { event.ports[0].postMessage(outcome) }))
})`
/** The first provider's list names this host; the second's names an address on ADS_B, and its other addresses are clean. */
const TRACKER_A = 'tracker-a.filter.test'
const ADS_B = 'ads-b.filter.test'
/** A host the fixture extension's listener cancels under /wr-ads/, whatever a provider's list says. */
const EXT_AD = 'ext-ad.filter.test'
const CLEAN = 'static.filter.test'
const ASSET_HOSTS = [TRACKER_A, ADS_B, EXT_AD, CLEAN] as const
const TUNNEL = 'persist:proxy-profile'
const DIRECT = 'persist:direct-profile'
const NAMES = ['Blocker A', 'Blocker B', 'No list'] as const

let socks: Socks5Fixture
let app: ElectronApplication
let chrome: Page
let dir: string
let assets: Server
let assetsPort = 0
const hits: string[] = []
const servers: Server[] = []
const providers: Provider[] = []
const ports = {} as Record<Site, number>

const asset = (host: string, path: string): string => `https://${host}:${String(assetsPort)}${path}`

/**
 * A page that asks for a script from each kind of host, and an image from the listed one, and records what became of each. Opened
 * plain, it first waits until both blockers are in force (an ad request and a tracker request are refused); opened with `?once=<n>` it asks
 * for exactly those resources and no others, so the count of what was cancelled is a number a spec can name.
 */
const PAGE = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}
<script>
(async () => {
  if (!location.search.startsWith('?once')) {
    for (let n = 0; n < 300; n++) {
      const refused = async (url) => { try { await fetch(url, { mode: 'no-cors', cache: 'no-store' }); return false } catch { return true } }
      if (await refused('${asset(EXT_AD, '/wr-ads/ping?')}' + n) && await refused('${asset(TRACKER_A, '/pagead/ping?')}' + n)) break
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  }
  window.__outcome = {}
  const script = (key, src) => new Promise((resolve) => {
    const el = document.createElement('script')
    el.src = src
    el.onerror = () => { window.__outcome[key] = 'blocked'; resolve() }
    el.onload = () => { window.__outcome[key] = 'ran'; resolve() }
    document.body.appendChild(el)
  })
  const image = (key, src) => new Promise((resolve) => {
    const el = new Image()
    el.onerror = () => { window.__outcome[key] = 'blocked'; resolve() }
    el.onload = () => { window.__outcome[key] = 'ran'; resolve() }
    el.src = src
  })
  await Promise.all([
    script('tracker-a', '${asset(TRACKER_A, '/pagead/x.js')}'),
    script('ads-b', '${asset(ADS_B, '/ads/x.js')}'),
    script('lib-b', '${asset(ADS_B, '/lib/x.js')}'),
    script('extension', '${asset(EXT_AD, '/wr-ads/x.js')}'),
    script('clean', '${asset(CLEAN, '/pagead/x.js')}'),
    image('image-a', '${asset(TRACKER_A, '/pixel.gif')}')
  ])
  window.__done = true
})()
</script></body>`

const url = (site: Site, query = ''): string => `https://${SITES[site]}:${String(ports[site])}/${query}`
/** The page opened to count: an address of its own each time, so a visit is never taken for the one before it. */
let visits = 0
const counted = (): string => url('plain', `?once=${String(++visits)}`)
const FILTERS_A = JSON.stringify({ standard: 'orivon-web3-score/1', subject: 'filters', updated: '2026-10-20', rules: [
  { match: 'host-suffix', value: TRACKER_A, kind: 'tracker', note: 'Sells browsing histories.' },
  { match: 'host-suffix', value: SITES.listed, kind: 'ad' }
] })
const filtersB = (): string => JSON.stringify({ standard: 'orivon-web3-score/1', subject: 'filters', updated: '2026-10-21', rules: [
  { match: 'url-prefix', value: asset(ADS_B, '/ads/'), kind: 'ad' }
] })

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-score-filters-e2e-'))
  const tls = selfSigned(dir, ['127.0.0.1', ...Object.values(SITES), ...ASSET_HOSTS])
  assets = createServer(tls, (request, response) => {
    hits.push(`${request.headers.host ?? ''}${request.url ?? ''}`)
    response.writeHead(200, { 'content-type': request.url?.endsWith('.gif') === true ? 'image/gif' : 'application/javascript', 'access-control-allow-origin': '*', 'cache-control': 'no-store' })
      .end(request.url?.endsWith('.gif') === true ? Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64') : 'window.__ran = true')
  })
  await new Promise<void>((resolve) => { assets.listen(0, '127.0.0.1', resolve) })
  assetsPort = (assets.address() as AddressInfo).port
  for (const site of Object.keys(SITES) as Site[]) {
    const server = createServer(tls, (request, response) => {
      const worker = request.url === '/worker.js'
      response.writeHead(200, { 'content-type': worker ? 'application/javascript' : 'text/html', 'cache-control': 'no-store' }).end(worker ? WORKER : PAGE(site))
    })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    servers.push(server)
    ports[site] = (server.address() as AddressInfo).port
  }
  providers.push(
    await startProvider(tls, NAMES[0], {}, { 'filters.json': FILTERS_A }),
    await startProvider(tls, NAMES[1], {}, { 'filters.json': filtersB() }),
    await startProvider(tls, NAMES[2], {})
  )
  const reachable: Record<string, { host: string, port: number }> = {}
  for (const host of ASSET_HOSTS) reachable[`${host}:${String(assetsPort)}`] = { host: '127.0.0.1', port: assetsPort }
  for (const site of ['tunnelled', 'plain'] as const) reachable[`${SITES[site]}:${String(ports[site])}`] = { host: '127.0.0.1', port: ports[site] }
  socks = await startSocks5Fixture({ preferAuth: true, names: reachable })
  const mapping = [...Object.values(SITES), ...ASSET_HOSTS].map((name) => `MAP ${name} 127.0.0.1`).join(', ')
  const origin = (site: Site): string => `https://${SITES[site]}:${String(ports[site])}`
  const launched = await launchShell({
    sandbox: true,
    args: [`--host-resolver-rules=${mapping}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`, `--ignore-certificate-errors-spki-list=${tls.spki}`],
    env: { ORIVON_TEST_SCORE_FILTERS_DELAY_MS: '0' },
    seedProfile: async (userDataDir: string) => {
      mkdirSync(join(userDataDir, 'extensions'), { recursive: true })
      seedFixture(userDataDir, 'webrequest-mv2')
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } }))
      writeFileSync(join(userDataDir, 'routes.json'), JSON.stringify({ version: 1, profiles: 1, origins: [origin('tunnelled')], off: [origin('direct')], apart: [origin('tunnelled')], apartDirect: [origin('direct')] }))
      seedProviders(userDataDir, providers, NAMES)
    }
  })
  app = launched.app
  chrome = launched.chrome
}, 240_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await socks.close()
  await new Promise<void>((resolve) => { assets.close(() => { resolve() }); assets.closeAllConnections() })
  for (const server of [...servers, ...providers.map((provider) => provider.server)]) await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() })
  rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const sessionNameOf = async (address: string): Promise<string> => await app.evaluate(({ webContents, session }, target) => {
  const contents = webContents.getAllWebContents().find((wc) => wc.getURL() === target)
  if (contents === undefined) return 'none'
  if (contents.session === session.defaultSession) return 'default'
  for (const name of ['persist:proxy-profile', 'persist:direct-profile']) if (contents.session === session.fromPartition(name)) return name
  return 'other'
}, address)

/** Opens `address` in the current tab and waits for the script the page runs to record what became of each resource. */
async function outcomeAt (address: string): Promise<Record<string, string>> {
  await clickAddressBarRetrying(chrome, address)
  expect((await waitForTab(chrome, { address })).ok).toBe(true)
  expect(await waitFor(() => findViewShowing(app, chrome, address) !== undefined)).toBe(true)
  const view = findViewShowing(app, chrome, address) as Page
  expect(await waitFor(async () => await view.evaluate(() => Boolean((window as unknown as { __done?: boolean }).__done)), 90_000), 'the blockers came into force').toBe(true)
  return await view.evaluate(() => (window as unknown as { __outcome: Record<string, string> }).__outcome)
}

/** The line the site info draws under the connection row about what the lists cancelled, or '' when it draws none. The popover is closed again. */
async function blockedLine (): Promise<string> {
  const popup = await openSiteInfo(app, chrome)
  const line = await popup.evaluate(() => document.querySelector('#main-page .blocked-line')?.textContent ?? '')
  await closeSiteInfo(app, popup)
  // Past the popover's reopen debounce, so the next click reads as a fresh open.
  await chrome.waitForTimeout(400)
  return line
}

const BLOCKED = { 'tracker-a': 'blocked', 'ads-b': 'blocked', 'lib-b': 'ran', extension: 'blocked', clean: 'ran', 'image-a': 'blocked' }
const scriptHits = (host: string, path: string): string[] => hits.filter((hit) => hit.startsWith(`${host}:`) && hit.includes(path) && !hit.includes('ping'))

it('cancels what a provider\'s list names in the shared session, the tunnel profile and the direct profile, joins two providers\' lists, and leaves an installed extension its own', async () => {
  const sessions: Array<[Site, string]> = [['plain', 'default'], ['tunnelled', TUNNEL], ['direct', DIRECT]]
  for (const [site, session] of sessions) {
    expect(await outcomeAt(url(site)), `${site} in ${session}`).toEqual(BLOCKED)
    expect(await sessionNameOf(url(site)), `${site}'s session`).toBe(session)
  }
  expect(scriptHits(TRACKER_A, '/pagead/x.js'), 'no tracker script from the first list reached the server').toEqual([])
  expect(scriptHits(TRACKER_A, '/pixel.gif'), 'no tracker image reached the server').toEqual([])
  expect(scriptHits(ADS_B, '/ads/x.js'), 'no script under the second list\'s address prefix reached the server').toEqual([])
  expect(scriptHits(EXT_AD, '/wr-ads/x.js'), 'the extension\'s listener held').toEqual([])
  expect(scriptHits(ADS_B, '/lib/x.js').length, 'a script of the listed host outside the prefix was served').toBeGreaterThanOrEqual(3)
  expect(scriptHits(CLEAN, '/pagead/x.js').length, 'a clean script was served').toBeGreaterThanOrEqual(3)
}, 6 * QA_TEST_TIMEOUT_MS)

it('opens a page whose own host a list names, since a list cancels what a page asks for and never the page', async () => {
  const outcome = await outcomeAt(url('listed'))
  expect(outcome['tracker-a']).toBe('blocked')
  expect(outcome['clean']).toBe('ran')
  const title = await app.evaluate(({ webContents }, target) => webContents.getAllWebContents().find((wc) => wc.getURL() === target)?.getTitle() ?? 'none', url('listed'))
  expect(title).toBe('listed')
}, 3 * QA_TEST_TIMEOUT_MS)

it('cancels what a website\'s service worker asks for, which no tab\'s request carries', async () => {
  await outcomeAt(url('plain'))
  const view = findViewShowing(app, chrome, url('plain')) as Page
  const ask = async (address: string): Promise<string> => await view.evaluate(async (target) => {
    await navigator.serviceWorker.register('/worker.js')
    const { active } = await navigator.serviceWorker.ready
    return await new Promise<string>((resolve) => {
      const channel = new MessageChannel()
      channel.port1.onmessage = (event) => { resolve(event.data as string) }
      active?.postMessage(target, [channel.port2])
    })
  }, address)
  expect(await ask(asset(TRACKER_A, '/pagead/from-worker.js'))).toBe('blocked')
  expect(await ask(asset(CLEAN, '/pagead/from-worker.js'))).toBe('ran')
  expect(scriptHits(TRACKER_A, '/from-worker.js'), 'nothing the worker asked for reached the listed host').toEqual([])
}, 3 * QA_TEST_TIMEOUT_MS)

it('counts what the lists cancelled in the site info, and a provider\'s switch under Scores takes its list out of the union and puts it back', async () => {
  expect(await outcomeAt(counted()), 'both lists on').toEqual(BLOCKED)
  expect(await blockedLine(), 'the script and the image of the first list, and the script of the second').toBe('Blocked 3 requests (Web3 Score block lists)')

  const page = await openIntegrations(app, chrome, '/type/web3-score')
  const rowOf = (name: string) => page.locator('.irow', { has: page.locator('.row-name', { hasText: name }) })
  const notes = await Promise.all(NAMES.map(async (name) => await rowOf(name).locator('.row-filter .muted').allTextContents()))
  expect(notes, 'what the browser holds of each list, beside its switch').toEqual([['· 2 rules'], ['· 1 rule'], ['· none published']])
  const switchOf = (name: string) => rowOf(name).locator('input[aria-label^="Use its block list"]')
  expect(await switchOf(NAMES[0]).isChecked()).toBe(true)
  expect(await switchOf(NAMES[1]).isChecked()).toBe(true)

  await rowOf(NAMES[1]).locator('.row-filter').click()
  expect(await waitFor(async () => !(await switchOf(NAMES[1]).isChecked()))).toBe(true)
  expect(await switchOf(NAMES[0]).isChecked(), 'the first provider\'s switch stays on').toBe(true)

  expect(await outcomeAt(counted()), 'the second list off').toEqual({ ...BLOCKED, 'ads-b': 'ran' })
  expect(await blockedLine(), 'only the first list\'s script and image are cancelled').toBe('Blocked 2 requests (Web3 Score block lists)')

  const again = await openIntegrations(app, chrome, '/type/web3-score')
  await again.locator('.irow', { has: again.locator('.row-name', { hasText: NAMES[1] }) }).locator('.row-filter').click()
  expect(await waitFor(async () => await again.locator('.irow', { has: again.locator('.row-name', { hasText: NAMES[1] }) }).locator('input[aria-label^="Use its block list"]').isChecked())).toBe(true)
  expect(await outcomeAt(counted()), 'the second list back on').toEqual(BLOCKED)
  expect(await blockedLine()).toBe('Blocked 3 requests (Web3 Score block lists)')
}, 6 * QA_TEST_TIMEOUT_MS)
