// A routed app's page that opens an `ipfs://` address, a page Orivon loads itself, asks the person first and offers no tunnel button, since Orivon's own load
// cannot go through the tunnel yet; Cancel loads nothing. The fixture app is served from the loader's cache and switched on in Settings, with a SOCKS5 fixture
// as its tunnel and a decoy on loopback that answers if anything went direct.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-app-routed-leaving-ipfs.test.ts
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import type { Manifest } from '../../../contracts/index.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { shoot } from '../../../../test/support/auth-support.js'
import { clickAddressBarRetrying } from '../../../../test/support/e2e-helpers.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { activeTabInfo, delay, tabViews, tabIds, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { serveApp } from '../../../../test/node-runtime/pinned-app.js'
import { openWeb3site } from '../../../../test/support/web3sites-support.js'

const ORIGIN = 'https://routed-leaving-ipfs-e2e.orivon.test'
const SITE_NAME = 'site.socks.test'
const SETTINGS_URL_PREFIX = 'orivon://settings'
const choiceOf = (name: string): string => `li.w3s-site:has-text("${name}") .app-route select`

const APP_HTML = `<!doctype html><title>routed leaving</title><body>
<button id="open">open</button><button id="navigate">navigate</button>
<script src="/app.js"></script></body>`
const APP_SCRIPT = `
document.getElementById('open').addEventListener('click', () => {
  const opened = window.open(window.__target)
  window.__opened = opened === null ? 'null' : 'window'
})
document.getElementById('navigate').addEventListener('click', () => { location.href = window.__target })
`
const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

let dir: string
let socks: Socks5Fixture
let app: ElectronApplication
let chrome: Page
let appPage: Page
let sitePort = 0
let decoyHits = 0
const cleanups: Array<() => Promise<void> | void> = []

async function listen (title: string, onHit?: () => void): Promise<{ port: number, close: () => Promise<void> }> {
  const server = createServer((_req, res) => {
    onHit?.()
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(`<!doctype html><title>${title}</title><body>${title}</body>`)
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    port: (server.address() as AddressInfo).port,
    close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }
  }
}

/** The decoy has to hold the port the SOCKS fixture names, so the port is the decoy's and the real server takes any. */
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-leaving-ipfs-e2e-'))
  const decoy = await listen('direct', () => { decoyHits += 1 })
  sitePort = decoy.port
  const real = await listen('proxied')
  socks = await startSocks5Fixture({ preferAuth: true, names: { [`${SITE_NAME}:${String(sitePort)}`]: { host: '127.0.0.1', port: real.port } } })
  cleanups.push(() => decoy.close(), () => real.close(), async () => { await socks.close() }, () => { rmSync(dir, { recursive: true, force: true }) })

  const launched = await launchShell({
    // This rule replaces the hermetic one: the site's name reaches loopback (the decoy) if a request is not sent to the proxy, everything else is refused.
    args: [`--host-resolver-rules=MAP ${SITE_NAME} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`],
    seedProfile: async (userDataDir) => {
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } }))
    }
  })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)

  const manifest: Manifest = {
    orivonApiVersion: 0,
    id: 'app.orivon.behaviour.routed-leaving-ipfs-e2e',
    name: 'routed-leaving-ipfs-e2e',
    version: '1.0.0',
    entry: 'index.html',
    capabilities: { net: { tcp: { connect: ['nothing.socks.test:9'] } } }
  }
  const served = await serveApp(app, ORIGIN, manifest, 'tcp.connect', {
    '/index.html': encode(APP_HTML),
    '/app.js': encode(APP_SCRIPT)
  }, ['nothing.socks.test:9'])
  expect(served).toEqual({ granted: true, registered: true })
  await switchRoute('routed-leaving-ipfs-e2e', true)
  appPage = await openApp()
}, 240_000)

afterAll(async () => {
  await app?.close().catch(() => {})
  for (const cleanup of cleanups) await cleanup()
  expect(await noNativeDialogs(app).catch(() => [])).toEqual([])
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The page of the tab in front at `url`: a tab behind it may show the same address, and only the one in front is painted. */
async function frontPage (url: string): Promise<Page | undefined> {
  for (const page of tabViews(app, chrome)) {
    if (page.url() !== url || page.isClosed()) continue
    if (await page.evaluate(() => document.visibilityState).catch(() => 'hidden') === 'visible') return page
  }
  return undefined
}

async function openApp (url = `${ORIGIN}/`): Promise<Page> {
  // Typed again at the address it is on, the tab would reload and end a question asked meanwhile.
  const here = await frontPage(url)
  if (here !== undefined && (await activeTabInfo(chrome)).address === url) return here
  await clickAddressBarRetrying(chrome, url)
  expect((await waitForTab(chrome, { address: url })).ok).toBe(true)
  expect(await waitFor(async () => await frontPage(url) !== undefined)).toBe(true)
  const page = await frontPage(url) as Page
  await page.waitForLoadState('load')
  await page.waitForSelector('#open')
  return page
}

async function openSettings (): Promise<Page> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/apps') })
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith(SETTINGS_URL_PREFIX)))).toBe(true)
  return app.windows().find((w) => w.url().startsWith(SETTINGS_URL_PREFIX)) as Page
}

async function switchRoute (name: string, on: boolean): Promise<void> {
  const settings = await openSettings()
  await openWeb3site(settings, name)
  await settings.waitForSelector(choiceOf(name))
  // The app is on the proxy (the tunnel of this spec) or on none.
  const chosen = async (): Promise<string> => await settings.locator(choiceOf(name)).inputValue()
  const wanted = on ? 'socks5' : ''
  if ((await chosen()) !== wanted) await settings.locator(choiceOf(name)).selectOption(wanted)
  expect(await waitFor(async () => (await chosen()) === wanted)).toBe(true)
  await delay(500)
}

const proxied = (): number => socks.requests.filter((request) => request.destination === SITE_NAME && request.port === sitePort).length

/** Starts an open from the app's page by pressing its own button. A view under xvfb never reports itself stable to Playwright's pointer, so the press is the page's own `click()`. */
async function clickOpen (button: 'open' | 'navigate', target: string): Promise<void> {
  await appPage.evaluate((address) => { (window as unknown as { __target: string }).__target = address }, target)
  await appPage.evaluate((id) => { document.getElementById(id)?.click() }, button)
}

it('[app:routed-app-asks-before-opening-a-website] a page Orivon loads itself (ipfs://) is asked about with no tunnel button, and Cancel loads nothing', async () => {
  appPage = await openApp()
  const tabs = (await tabIds(chrome)).length
  const asked = proxied()
  const hits = decoyHits
  await clickOpen('navigate', 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/')
  const panel = await waitQuestion(app)
  const said = await readQuestion(panel)
  expect(said.message).toBe(`${ORIGIN} wants to open ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi.`)
  expect(said.detail).toBe('Orivon loads this page itself, so it cannot go through your tunnel yet.')
  expect([...said.buttons].sort()).toEqual(['Cancel', 'Directly'])
  await panel.waitForSelector('.q:not(.arming)')
  await shoot(app, chrome, panel, 'routed-leaving-served-ipfs')
  await answerQuestion(app, 'Cancel')
  expect(await waitFor(async () => await questionGone(app))).toBe(true)
  await delay(1000)
  expect((await activeTabInfo(chrome)).address, 'the tab stays on the app').toBe(`${ORIGIN}/`)
  expect((await tabIds(chrome)).length).toBe(tabs)
  expect(proxied(), 'nothing was sent to the proxy').toBe(asked)
  expect(decoyHits, 'and nothing went direct').toBe(hits)
}, 3 * QA_TEST_TIMEOUT_MS)
