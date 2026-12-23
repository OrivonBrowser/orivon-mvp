// A website that shows other pages inside its own (`web.embed`, ADR-0039) through a tunnel: a shown page leaves by the tunnel of
// the page that shows it, whether that is the website's own entry or the tab's choice, beside a direct tab of the same website
// whose shown page stays direct. The shown page asks every fifth of a second, so a direct request shows at the server a direct
// connection reaches, and a tunnelled one at the server the SOCKS5 fixture maps the same name to. It also starts a peer
// connection as it loads, whose STUN datagram a counting socket would receive.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-tunnelled-website-embed.test.ts
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { appManifest, grantApp } from './app-behaviour-support.js'
import { countingDatagrams, giveProxy, HERE, newTab, openSite, website } from './tab-tunnel-support.js'
import type { CountingDatagrams, Website } from './tab-tunnel-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { waitForPageGlobal } from '../support/e2e-helpers.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'

const SITE = 'site.socks.test'
const GUEST = 'guest.socks.test'
/** A second website to show, in a renderer process of its own. */
const OTHER = 'other-guest.test'

const SCRIPT = 'window.show = (src) => { const view = document.createElement("webview"); view.src = src; view.style.width = "300px"; view.style.height = "200px"; document.body.appendChild(view); return true }'
/** `from` is whichever page shows it, in its address, so that each is counted apart. */
const shownPage = (stun: string): string => `<!doctype html><title>shown</title><body><script>
const from = location.search.slice(1)
setInterval(() => { fetch('/ping?' + from + '&' + Math.random()).catch(() => {}) }, 200)
const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:${stun}' }] })
peer.onicecandidate = (event) => { if (event.candidate !== null) fetch('/candidate?' + from).catch(() => {}); else fetch('/gathered?' + from).catch(() => {}) }
peer.createDataChannel('one')
peer.createOffer().then((offer) => peer.setLocalDescription(offer))
</script></body>`

let socks: Socks5Fixture
let site: Website
let guest: Website
let through: Website
let stun: CountingDatagrams
/** The requests of the shown pages, where they arrived. */
const seen = { direct: [] as string[], tunnelled: [] as string[] }

beforeAll(async () => {
  stun = await countingDatagrams()
  site = await website((request, response) => {
    const script = request.url === '/app.js'
    response.writeHead(200, { 'content-type': script ? 'text/javascript' : 'text/html', 'cache-control': 'no-store' })
    response.end(script ? SCRIPT : '<!doctype html><title>embedder</title><body><script src="/app.js"></script></body>')
  })
  const shown = (log: string[]): Parameters<typeof website>[0] => (request, response) => {
    log.push(request.url ?? '')
    response.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store', 'access-control-allow-origin': '*' })
    response.end(shownPage(`${String(HERE)}:${String(stun.port)}`))
  }
  guest = await website(shown(seen.direct))
  through = await website(shown(seen.tunnelled))
  socks = await startSocks5Fixture({
    preferAuth: true,
    refuseUnmapped: true,
    names: { [`${SITE}:${String(site.port)}`]: { host: '127.0.0.1', port: site.port }, [`${GUEST}:${String(guest.port)}`]: { host: '127.0.0.1', port: through.port }, [`${OTHER}:${String(guest.port)}`]: { host: '127.0.0.1', port: through.port } }
  })
}, 60_000)

beforeEach(() => { seen.direct.length = 0; seen.tunnelled.length = 0 })

afterAll(async () => {
  for (const one of [socks, site, guest, through, stun]) await one.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const url = (): string => `http://${SITE}:${String(site.port)}/`
const guestOrigin = (host = GUEST): string => `http://${host}:${String(guest.port)}`

async function start (entry: boolean): Promise<{ app: ElectronApplication, chrome: Page }> {
  const origin = new URL(url()).origin
  const launched = await launchShell({
    args: [`--host-resolver-rules=MAP ${SITE} 127.0.0.1, MAP ${GUEST} 127.0.0.1, MAP ${OTHER} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`],
    seedProfile: async (userDataDir) => {
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } }))
      if (entry) writeFileSync(join(userDataDir, 'routes.json'), JSON.stringify({ version: 1, profiles: 1, kinds: 1, origins: [origin], via: { [origin]: 'socks5' }, off: [], apart: [], apartProxy: [], apartDirect: [] }))
    }
  })
  const shown = [guestOrigin(), guestOrigin(OTHER)]
  await grantApp(launched.app, origin, appManifest('tunnelled-embed', { web: { embed: { origins: shown } } }), [{ capability: 'web.embed', patterns: shown }])
  return launched
}

const open = async (app: ElectronApplication, chrome: Page, others: readonly Page[] = []): Promise<Page> => await openSite(app, chrome, url(), 'embedder', 'show', others)
const show = async (view: Page, from: string, host = GUEST): Promise<void> => { await view.evaluate((src) => { (window as unknown as { show: (s: string) => void }).show(src) }, `${guestOrigin(host)}/?${from}`) }
/** The policy each shown page's peer connections are held to. */
const policies = async (app: ElectronApplication): Promise<string[]> => await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((contents) => contents.getType() === 'webview').map((contents) => contents.getWebRTCIPHandlingPolicy()))
const has = (log: string[], what: string): boolean => log.some((one) => one.startsWith(what))

/** Where the page shown as `from` was served, once it has asked and its peer connection has looked for a way out. */
async function reached (from: string): Promise<{ direct: boolean, tunnelled: boolean }> {
  await waitFor(() => has(seen.direct, `/ping?${from}`) || has(seen.tunnelled, `/ping?${from}`))
  await waitFor(() => has(seen.direct, `/gathered?${from}`) || has(seen.tunnelled, `/gathered?${from}`), 10_000)
  await delay(500)
  return { direct: seen.direct.some((one) => one.includes(from)), tunnelled: seen.tunnelled.some((one) => one.includes(from)) }
}

it('[app:tunnelled-website-embed-leaves-through-the-tunnel] a page shown by a website with a tunnel of its own goes through that tunnel, never directly', async () => {
  const { app, chrome } = await start(true)
  try {
    await show(await open(app, chrome), 'entry')
    expect(await reached('entry')).toEqual({ direct: false, tunnelled: true })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:tunnelled-website-embed-leaves-through-the-tunnel] the pages shown in a tab set to a tunnel go through it and those of a direct tab beside it stay direct, whichever came first', async () => {
  const { app, chrome } = await start(false)
  try {
    const plain = await open(app, chrome)
    await show(plain, 'plain')
    expect(await reached('plain'), 'with no tunnel the shown page is direct').toEqual({ direct: true, tunnelled: false })
    const datagrams = stun.hits()
    expect(datagrams, 'and its peer connection asks the STUN server').toBeGreaterThan(0)

    await newTab(chrome)
    await giveProxy(app, chrome)
    const tunnelled = await open(app, chrome, [plain])
    await show(tunnelled, 'first')
    expect(await reached('first')).toEqual({ direct: false, tunnelled: true })
    const asked = seen.direct.length
    await delay(1000)
    expect(seen.direct.length, 'the direct tab\'s shown page goes on as it was').toBeGreaterThan(asked)
    expect(seen.tunnelled.some((one) => one.includes('plain')), 'and is not moved').toBe(false)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:tunnelled-website-embed-leaves-through-the-tunnel] no peer connection of a page shown in a tunnel sends from this computer: not of the first page, a second one, or one shown again after a reload', async () => {
  const { app, chrome } = await start(false)
  try {
    await giveProxy(app, chrome)
    const view = await open(app, chrome)
    const before = stun.hits()
    await show(view, 'first')
    expect(await reached('first')).toEqual({ direct: false, tunnelled: true })
    await show(view, 'second', OTHER)
    expect(await reached('second')).toEqual({ direct: false, tunnelled: true })
    expect(await policies(app)).toEqual(['disable_non_proxied_udp', 'disable_non_proxied_udp'])
    await view.reload()
    await waitForPageGlobal(view, 'show')
    await show(view, 'again')
    expect(await reached('again')).toEqual({ direct: false, tunnelled: true })
    expect(await policies(app)).toEqual(['disable_non_proxied_udp'])
    await delay(1000)
    expect({ datagrams: stun.hits() - before, candidates: seen.tunnelled.filter((one) => one.startsWith('/candidate')) }).toEqual({ datagrams: 0, candidates: [] })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
