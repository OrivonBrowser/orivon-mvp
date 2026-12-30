// A package's own page shows a site inside itself, in the real shell. The package of test/apps/integrations/package-gui-site/ names the declaration `viewer` as the one that draws its page, and here
// that declaration is granted `web.embed` for one origin, a server of this file. The page's `<webview>` shows that site: the page puts a value in the site's storage before the document it is
// for loads, reads back what the site made of it, and hears of a window the site asked for, which never opens. The site has no `orivon.*`, runs in the session of what the declaration shows, which is
// kept in memory, and an origin outside the grant is never asked for. It ends when the declaration is switched off.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-package-gui-shows-sites.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { embedPartitionFor } from '../../src/main/embed/embed-guard.js'
import { DRAWING_DECLARATION, otherCodeOf, PACKAGE_PAGE, packageCallsSiteFiles } from '../apps/integrations/package-gui-site/site.mjs'
import { seam } from '../integrations/install-seam-support.js'
import { request } from '../integrations/journey-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { openIntegrations } from '../support/integrations-page-support.js'
import { drawnPage, openPackagePage } from '../support/package-gui-support.js'
import { stubNativeDialogs } from '../support/question-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 2 + 300_000

const HOST = 'pkgshows.eth'
const PACKAGE = 'com.example.pkgshows'
const PAGE_URL = `https://${HOST}/${PACKAGE_PAGE}`

const GUI = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>A package that shows a site</title></head><body>
<webview id="shown" style="display:block;width:600px;height:400px"></webview>
<script src="/gui.js"></script></body></html>
`
const GUI_SCRIPT = `window.__popups = []
document.getElementById('shown').addEventListener('orivon-popup', (event) => { window.__popups.push(event.detail.url) })
`

/** What the shown site says of itself once it has run. */
interface SiteState { readonly value: string | null, readonly orivon: string, readonly integration: string }

const servers: Server[] = []
let site = ''
let outside = ''
/** The paths each server was asked for. */
const asked: Record<'site' | 'outside', string[]> = { site: [], outside: [] }

let rig: Rig
let app: ElectronApplication
let chrome: Page

async function serve (name: 'site' | 'outside'): Promise<string> {
  const server = createServer((request, response) => {
    asked[name].push(request.url ?? '')
    if (request.url === '/robots.txt') { response.writeHead(200, { 'content-type': 'text/plain' }).end('User-agent: *\n'); return }
    // A frame of another site is refused: only a page of its own is shown.
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'SAMEORIGIN' })
      .end('<!doctype html><title>shown</title><script>window.__state = { value: sessionStorage.getItem("handed"), orivon: typeof window.orivon, integration: typeof window.orivonIntegration }</script>')
  })
  servers.push(server)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
}

/** The fixture package with the page above, its drawing declaration asking to show `origin`. */
function showingFiles (origin: string): Record<string, string> {
  const files = packageCallsSiteFiles(HOST, { id: PACKAGE })
  const manifest = JSON.parse(files['.well-known/orivon.json'] as string) as { integrations: Array<Record<string, unknown>> }
  const integrations = manifest.integrations.map((each) => each['id'] === DRAWING_DECLARATION ? { ...each, capabilities: { web: { embed: { origins: [origin] } } } } : each)
  return { ...files, [PACKAGE_PAGE]: GUI, 'gui.js': GUI_SCRIPT, '.well-known/orivon.json': JSON.stringify({ ...manifest, integrations }) }
}

beforeAll(async () => {
  site = await serve('site')
  outside = await serve('outside')
  rig = await startRig({ shows: await withDeclaredTree(showingFiles(site)) }, {})
  app = await launchPhase(rig, { names: { [HOST]: 'shows' }, owners: ownedByPublisher(HOST) })
  chrome = findChrome(app)
  await stubNativeDialogs(app)
}, 240_000)

afterAll(async () => {
  if (app !== undefined) await closeElectron(app).catch(() => {})
  await rig?.close().catch(() => {})
  for (const server of servers) server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function install (ids: readonly string[]): Promise<void> {
  const done = await seam<{ outcome: string }>(app, 'install', `https://${HOST}/`, ids)
  expect(done.outcome, `${ids.join(' and ')} of ${HOST} are installed`).toBe('installed')
}

/** Has the page's `<webview>` load `url`; what the element's own promise says of it. */
const load = async (page: Page, url: string): Promise<string> => await page.evaluate(async (address) => {
  const shown = document.getElementById('shown') as HTMLElement & { loadURL?: (url: string) => Promise<void>, src: string, getURL: () => string }
  if (typeof shown.loadURL !== 'function') return 'no element'
  // The element takes `loadURL` once it holds a page, which its first `src` gives it.
  if (!shown.hasAttribute('src')) {
    const ready = new Promise<void>((resolve) => { shown.addEventListener('dom-ready', () => { resolve() }, { once: true }) })
    shown.setAttribute('src', address)
    await ready
    return 'loaded'
  }
  return await shown.loadURL(address).then(() => 'loaded', () => 'refused')
}, url)

const inSite = async <T>(page: Page, source: string): Promise<T> => await page.evaluate(async (script) => await (document.getElementById('shown') as unknown as { executeJavaScript: (source: string) => Promise<never> }).executeJavaScript(script), source)

it('[app:package-gui-shows-a-site-its-drawing-declaration-may-embed] a package page shows a site its declaration is granted, hands it a value before it loads and hears of its windows; the site holds nothing of Orivon and no other origin is asked for', async () => {
  await install(['quote-standard', 'other-standard'])
  await install(['quote', DRAWING_DECLARATION])
  await openPackagePage(app, chrome, PACKAGE)
  expect(await waitFor(() => drawnPage(app, PAGE_URL) !== undefined, 60_000), 'the package\'s own page is drawn').toBe(true)
  const page = drawnPage(app, PAGE_URL) as Page

  // A small document of the site first, so that its storage can be written before the page that reads it.
  expect(await load(page, `${site}/robots.txt`)).toBe('loaded')
  await inSite(page, 'sessionStorage.setItem("handed", "over")')
  expect(await load(page, `${site}/pay`)).toBe('loaded')
  expect(await inSite<SiteState>(page, 'window.__state')).toEqual({ value: 'over', orivon: 'undefined', integration: 'undefined' })

  // It runs as a page of its own, in the session of what this declaration shows.
  const principal = integrationPrincipal(`https://${HOST}`, DRAWING_DECLARATION) as string
  const guests = await app.evaluate(({ session, webContents }, partition) => webContents.getAllWebContents().filter((each) => each.getType() === 'webview').map((each) => ({ url: each.getURL(), own: each.session === session.fromPartition(partition), kept: each.session.isPersistent() })), embedPartitionFor(principal))
  expect(guests).toEqual([{ url: `${site}/pay`, own: true, kept: false }])

  // A window the site asks for never opens, and the page is told.
  const before = app.windows().length
  await inSite(page, `window.open(${JSON.stringify(`${site}/window`)}); true`)
  expect(await waitFor(async () => (await page.evaluate(() => (window as unknown as { __popups: string[] }).__popups)).length > 0, 15_000), 'the page heard of the window').toBe(true)
  expect(await page.evaluate(() => (window as unknown as { __popups: string[] }).__popups)).toEqual([`${site}/window`])
  expect(app.windows().length).toBe(before)
  expect(asked.site).not.toContain('/window')

  // An origin the declaration was not granted is refused before anything is sent to it.
  expect(await load(page, `${outside}/other`)).toBe('refused')
  expect(asked.outside).toEqual([])

  // Switched off, the declaration shows nothing: the page it showed ends, and another does not open.
  const shownPages = async (): Promise<number> => await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((each) => each.getType() === 'webview').length)
  expect(await shownPages()).toBe(1)
  const integrations = await openIntegrations(app, chrome, '')
  expect(await request(integrations, { type: 'setState', id: `https://${HOST}#${DRAWING_DECLARATION}`, key: otherCodeOf(HOST), state: 'off' })).toMatchObject({ ok: true })
  expect(await waitFor(async () => await shownPages() === 0, 15_000), 'its shown page ended').toBe(true)
}, TEST_TIMEOUT_MS)
