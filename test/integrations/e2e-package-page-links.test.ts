// A link the person presses on a package's own page opens a tab, and that tab may return to the package's loopback listener, in the real shell. The package of
// test/apps/integrations/package-links-site/ is drawn by a node that holds `https.connect` for one host and a loopback listener. What the page opens by itself opens nothing, nor does a pressed
// link to a host the grant does not cover. A pressed one opens a tab; that tab's page navigates once to the listener and is answered, while its own fetches and frames, a second navigation and
// every other tab are cancelled before they connect.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-package-page-links.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { authSiteFiles, DRAWING_DECLARATION, PACKAGE_PAGE, packageLinksSiteFiles, RETURN_PORT } from '../apps/integrations/package-links-site/site.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { drawnPage, openPackagePage } from '../support/package-gui-support.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { pageValue, withDeclaredTree } from '../web3/first-visit-support.js'
import { seam } from './install-seam-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 2 + 300_000

const HOST = 'pkglinks.eth'
const AUTH = 'pkglinksauth.eth'
const OTHER = 'pkglinksother.eth'
const PACKAGE = 'com.example.pkglinks'
const PAGE_URL = `https://${HOST}/${PACKAGE_PAGE}`
const VIEWER_URL = `https://${HOST}/viewer.html`
const LOOPBACK = `http://127.0.0.1:${String(RETURN_PORT)}`

let rig: Rig
let app: ElectronApplication
let chrome: Page

beforeAll(async () => {
  rig = await startRig({
    links: await withDeclaredTree(packageLinksSiteFiles({ host: HOST, auth: AUTH, other: OTHER, id: PACKAGE })),
    auth: authSiteFiles()
  }, {})
  app = await launchPhase(rig, { names: { [HOST]: 'links', [AUTH]: 'auth', [OTHER]: 'auth' }, owners: ownedByPublisher(HOST, AUTH, OTHER) })
  chrome = findChrome(app)
  await stubNativeDialogs(app)
}, 240_000)

afterAll(async () => {
  if (app !== undefined) await closeElectron(app).catch(() => {})
  await rig?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The tab that shows the service at the address `by` was opened with. */
const signInTab = (by: string): Page | undefined => app.windows().find((window) => !window.isClosed() && window.url() === `https://${AUTH}/index.html?by=${by}`)
const tabsAt = (host: string): string[] => app.windows().filter((window) => !window.isClosed() && window.url().startsWith(`https://${host}/`)).map((window) => window.url())
const served = async (): Promise<string[]> => await pageValue(app, VIEWER_URL, 'window.__served') as string[]
/** Long enough for a tab the browser would open, or a request it would let through, to show. */
const settle = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 3_000)) }

/** Presses `selector` on the package's page, which the page's tab must be in front to take. */
async function press (selector: string): Promise<void> {
  await openPackagePage(app, chrome, PACKAGE)
  expect(await waitFor(() => drawnPage(app, PAGE_URL) !== undefined, 60_000), 'the package\'s own page is drawn').toBe(true)
  const page = drawnPage(app, PAGE_URL) as Page
  // Raw mouse events at the element: a locator's click waits for the navigation the browser refuses the page, which never finishes.
  const at = await page.evaluate((wanted) => { const box = (document.querySelector(wanted) as HTMLElement).getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 } }, selector)
  await page.mouse.click(at.x, at.y)
}

async function opened (by: string): Promise<Page> {
  expect(await waitFor(() => signInTab(by) !== undefined, 60_000), `the press opened a tab (${by}); tabs: ${tabsAt(AUTH).join(', ')}`).toBe(true)
  return signInTab(by) as Page
}

/** Sends the tab to the listener and waits for the listener's page. */
async function returnsFrom (tab: Page, path: string): Promise<void> {
  await tab.evaluate((url) => { location.assign(url) }, `${LOOPBACK}${path}`)
  expect(await waitFor(async () => await tab.title().catch(() => '') === 'Signed in', 30_000), `the tab reached the listener at ${path}`).toBe(true)
}

it('[app:package-page-link-opens-a-tab-that-may-return] a pressed link on a package page opens a tab only where the grant covers it, and that tab alone returns once to the package\'s listener', async () => {
  const done = await seam<{ outcome: string }>(app, 'install', `https://${HOST}/`, ['presence-standard', DRAWING_DECLARATION])
  expect(done.outcome, 'the package is installed').toBe('installed')

  // ---- what the page does by itself opens nothing ----
  await openPackagePage(app, chrome, PACKAGE)
  expect(await waitFor(() => drawnPage(app, PAGE_URL) !== undefined, 60_000), 'the package\'s own page is drawn').toBe(true)
  expect(await waitFor(async () => await pageValue(app, VIEWER_URL, 'window.__listening') === RETURN_PORT, 60_000), 'the declaration\'s page holds its port').toBe(true)
  const page = drawnPage(app, PAGE_URL) as Page
  await page.evaluate(() => { (document.getElementById('link') as HTMLAnchorElement).click(); (document.getElementById('blank') as HTMLAnchorElement).click() })
  await settle()
  expect(tabsAt(AUTH), 'no press, no tab').toEqual([])
  expect(page.url(), 'and the page stayed where it was').toBe(PAGE_URL)

  // ---- a pressed link the grant does not cover ----
  await press('#other')
  await settle()
  expect(tabsAt(OTHER), 'a host the declaration was not granted is not opened').toEqual([])

  // ---- a pressed link in a new window, a plain one and a script's window.open ----
  await press('#blank')
  const first = await opened('blank')
  await press('#link')
  await opened('link')
  await press('#button')
  await opened('button')

  // ---- another tab does not reach the listener ----
  await chrome.evaluate((url) => { (window as unknown as { orivonShell: { newTab: (url: string) => void } }).orivonShell.newTab(url) }, `${LOOPBACK}/typed`)
  expect(await waitFor(() => app.windows().some((window) => !window.isClosed() && window !== drawnPage(app, PAGE_URL) && window.url().includes('/typed')) || app.windows().some((window) => !window.isClosed() && window.url().startsWith('chrome-error:')), 30_000), 'the other tab tried the address').toBe(true)
  await settle()

  // ---- nor does the opened tab by anything but its own navigation ----
  await first.evaluate(async (base) => {
    await fetch(`${base}/fetched`, { mode: 'no-cors' }).catch(() => {})
    const frame = document.createElement('iframe')
    frame.src = `${base}/framed`
    document.body.append(frame)
  }, LOOPBACK)
  await settle()
  expect(await served(), 'nothing has reached the listener yet').toEqual([])

  // ---- the opened tab returns, once ----
  await returnsFrom(first, '/callback?state=a')
  await first.evaluate((url) => { location.assign(url) }, `${LOOPBACK}/again`)
  await settle()
  expect((await served()).filter((path) => path !== '/favicon.ico'), 'one request of that tab, and no other').toEqual(['/callback?state=a'])
  expect((await noNativeDialogs(app)).length, 'no native message box was opened').toBe(0)
}, TEST_TIMEOUT_MS)
