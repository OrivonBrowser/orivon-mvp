// A site's own choice of where it loads from. `pick.eth` has two records, an IPFS contenthash and a Swarm text record. The
// site-info popover's bridge (window.orivonSiteInfo) chooses Swarm for it and the tab reloads from Swarm; a page cannot
// choose for itself by setting the header the shell stamps; the choice survives a relaunch; Clear browsing data with
// "Site settings and permissions" forgets it; and so does Delete in Settings > Web3sites, with the site's tab closed. A second
// spec: a service worker the site registered answers its tabs until the person chooses another source, which takes the worker
// off and reloads every tab of the site from the source chosen.
// Driven through the test seam's gateway and Swarm node, so nothing leaves the machine.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/sites/e2e-site-load-from.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, profileDirOf, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, evaluateInShowing, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { runCommand } from '../support/auth-support.js'
import { activeTabId, closeSiteTab } from '../support/web3site-data-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { listSwarmNode, startSwarmNode } from '../support/swarm-fixture.js'
import { SWARM_ROW } from '../support/load-order-support.js'

const ORIGIN = 'https://pick.eth'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 6 + DEFAULT_ACTION_TIMEOUT_MS * 20 + APP_CLOSE_RACE_MS * 2 + 120_000

const page = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>`

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Loading { choice: string | null, crossCheck: boolean, candidates: Array<{ row: string, record: string, checks: string, off: boolean }> }
interface SiteInfoBridge { trust: () => Promise<{ loading?: Loading } | null>, setLoadFrom: (row: string | null) => Promise<boolean>, setCrossCheck: (on: boolean) => Promise<boolean>, openLoadOrder: () => Promise<void> }

const findPopup = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().includes('/site-info/'))

/**
 * Opens the popover, reads what the bridge says of the page, and then runs `act` in it. A popover the shell closes as the page
 * settles is opened again: the whole round is repeated, which is safe because main answers a command before it reloads the tab.
 */
async function inPopup<T> (app: ElectronApplication, chrome: Page, act: (popup: Page) => Promise<T>): Promise<{ result: T, trust: { loading?: Loading } | null }> {
  for (let attempt = 0; ; attempt++) {
    try {
      await chrome.waitForTimeout(600)
      await chrome.click('#web3-score-btn')
      if (!await waitFor(() => findPopup(app) !== undefined, 8_000)) throw new Error('the site-info popup did not open')
      const popup = findPopup(app) as Page
      await popup.waitForFunction(() => typeof (window as unknown as { orivonSiteInfo?: unknown }).orivonSiteInfo === 'object')
      const trust = await popup.evaluate(async () => await (window as unknown as { orivonSiteInfo: SiteInfoBridge }).orivonSiteInfo.trust())
      return { result: await act(popup), trust }
    } catch (error) {
      if (attempt >= 3) throw error
      await waitFor(() => findPopup(app) === undefined, 3_000)
    }
  }
}

/** The row is an argument: the function runs in the popup, where this file's imports are not. */
const chooseSwarm = async (popup: Page): Promise<boolean> =>
  await popup.evaluate(async (row) => await (window as unknown as { orivonSiteInfo: SiteInfoBridge }).orivonSiteInfo.setLoadFrom(row), SWARM_ROW)

const choiceIn = (userData: string): unknown => {
  try {
    return (JSON.parse(readFileSync(join(userData, 'verifier', 'load-choices.json'), 'utf8')) as { sites: Record<string, unknown> }).sites[ORIGIN]
  } catch {
    return undefined
  }
}

async function launchWith (env: Record<string, string>, reuseProfile?: string): Promise<{ app: ElectronApplication, chrome: Page }> {
  const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env, ...(reuseProfile === undefined ? {} : { reuseProfile }) })
  const listening = await waitFor(async () => await app.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
  if (!listening) throw new Error('the verifier host never reported listening')
  await waitFor(async () => await shellWindowCount(app) === 2)
  const chrome = findChrome(app)
  await waitForAddressBarStable(chrome)
  return { app, chrome }
}

/** Types `pick.eth` and waits for the page whose title is `title`, shown under `address`. */
async function openPick (chrome: Page, address: string, title: string): Promise<boolean> {
  await clickAddressBarRetrying(chrome, 'pick.eth')
  return (await waitForTab(chrome, { address, title })).ok
}

it('loads a site from the source the person chose for it, which a page cannot choose, which survives a relaunch, and which Clear browsing data and Delete forget', async () => {
  await runPhase('site-load-from', async (check) => {
    const ipfsGateway = await startNamedGateway({ pick: { 'index.html': page('pick ipfs') } })
    const node = await startSwarmNode()
    const swarmListing = await listSwarmNode()
    const swarmSite = node.addSite({ 'index.html': page('pick swarm') })
    const env = {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'pick.eth': { contenthash: `ipfs://${ipfsGateway.roots['pick']!}`, 'content.bzz': `bzz://${swarmSite}` } }),
      ...ipfsGatewayEnv(ipfsGateway),
      ...swarmListing.env
    }
    let app: ElectronApplication | undefined
    try {
      const first = await launchWith(env)
      app = first.app
      const userData = profileDirOf(app) as string
      check('without a choice the site loads by the order, from IPFS', await openPick(first.chrome, 'ipfs://pick.eth/', 'pick ipfs'))

      const { result: stored, trust: before } = await inPopup(app, first.chrome, chooseSwarm)
      check(`the popover offers the rows with a record, and no choice yet (${JSON.stringify(before?.loading)})`, before?.loading?.choice === null && before.loading.candidates.some((candidate) => candidate.row === SWARM_ROW && candidate.record === 'bzz' && candidate.checks === 'verified'))
      check('the popover stores the choice', stored === true)
      check('the tab reloads from Swarm', (await waitForTab(first.chrome, { address: 'bzz://pick.eth/', title: 'pick swarm' })).ok)
      check('the choice is on disk', await waitFor(() => (choiceIn(userData) as { from?: string } | undefined)?.from === SWARM_ROW))

      // A page that sets the header the shell stamps changes nothing: the shell replaces it with the person's choice (the header here names the IPFS package's gateways row, spelled out because the function runs in the page).
      const forged = await evaluateInShowing(app, first.chrome, `${ORIGIN}/`, async () => (await fetch('/index.html', { headers: { 'x-orivon-load-from': 'https://ipfs.orivon.eth#ipfs@ipfs.gateways', 'x-orivon-cross-check': '1' }, cache: 'no-store' })).text(), 20_000)
      check('a fetch of the page that names another source is still answered from Swarm', forged.includes('pick swarm') && !forged.includes('pick ipfs'))

      const profile = userData
      await closeElectronApp(app, undefined, { keepProfile: true })
      app = undefined

      const second = await launchWith(env, profile)
      app = second.app
      check('the choice survives a relaunch: the site loads from Swarm at once', await openPick(second.chrome, 'bzz://pick.eth/', 'pick swarm'))

      const firstTab = await activeTabId(second.chrome)
      const settings = await openSettings(app, second.chrome, '/sites')
      await settings.click('a.nav-item:has-text("Privacy")')
      const option = settings.locator('.clear-option', { hasText: 'Site settings and permissions' })
      await option.waitFor()
      await settings.locator('.clear-history input').uncheck()
      await option.locator('input').check()
      await settings.click('.clear-actions .btn.danger')
      await settings.click('.clear-actions .btn.danger.armed')
      await settings.waitForSelector('.clear-actions p:text-is("Cleared.")')
      check('Clear browsing data with "Site settings and permissions" forgets the choice', await waitFor(() => choiceIn(userData) === undefined))
      await runCommand(second.chrome, 'tab.new')
      check('and the site then loads by the order again, from IPFS', await openPick(second.chrome, 'ipfs://pick.eth/', 'pick ipfs'))

      // Chosen again, then deleted with the site's tab closed.
      const { result: storedAgain } = await inPopup(app, second.chrome, chooseSwarm)
      check('the popover stores the choice again', storedAgain === true)
      const reloaded = await waitForTab(second.chrome, { address: 'bzz://pick.eth/', title: 'pick swarm' }, 30_000)
      check(`and the tab reloads from Swarm (${JSON.stringify(reloaded.info)})`, reloaded.ok)
      check('the choice is on disk again', await waitFor(() => (choiceIn(userData) as { from?: string } | undefined)?.from === SWARM_ROW))
      const secondTab = await activeTabId(second.chrome)
      await second.chrome.evaluate((id) => { (window as unknown as { orivonShell: { closeTab: (id: string) => void } }).orivonShell.closeTab(id) }, secondTab)
      await closeSiteTab(app, second.chrome, firstTab, ORIGIN)
      const reply = await settings.evaluate(async (origin) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('web3siteData', { type: 'delete', origin }), ORIGIN)
      check(`Delete in Settings > Web3sites goes through (${JSON.stringify(reply)})`, (reply as { ok?: boolean }).ok === true)
      check('and forgets the choice', await waitFor(() => choiceIn(userData) === undefined))
      check('the file holds no site', !existsSync(join(userData, 'verifier', 'load-choices.json')) || Object.keys((JSON.parse(readFileSync(join(userData, 'verifier', 'load-choices.json'), 'utf8')) as { sites: object }).sites).length === 0)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await node.close()
      swarmListing.dispose()
      await ipfsGateway.close()
    }
  })
}, TEST_TIMEOUT_MS)

const WORKER_SITE = 'https://worker.eth'
const WORKER_ANSWER = '<!doctype html><meta charset="utf-8"><title>worker answer</title><body>worker answer</body>'

const WORKER_FILES: Record<string, string> = {
  'index.html': '<!doctype html><meta charset="utf-8"><title>worker ipfs</title><body>worker ipfs<script src="reg.js"></script></body>',
  'reg.js': 'navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready).then(() => { document.body.dataset.sw = "ready" }, (error) => { document.body.dataset.sw = "failed: " + error })',
  'sw.js': `self.addEventListener("install", () => { self.skipWaiting() })
self.addEventListener("activate", (event) => { event.waitUntil(self.clients.claim()) })
self.addEventListener("fetch", (event) => { if (event.request.mode === "navigate") event.respondWith(new Response(${JSON.stringify(WORKER_ANSWER)}, { headers: { "content-type": "text/html; charset=utf-8" } })) })`
}

/** The titles of the pages every tab on the worker site shows, read in main. */
async function workerSiteTitles (app: ElectronApplication): Promise<string[]> {
  return await app.evaluate(({ webContents }, prefix) => webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL().startsWith(prefix)).map((contents) => contents.getTitle()), `${WORKER_SITE}/`)
}

it('takes the service workers a site registered off when the person chooses another source, and reloads every tab of the site from it', async () => {
  await runPhase('site-load-from-workers', async (check) => {
    const ipfsGateway = await startNamedGateway({ worker: WORKER_FILES })
    const node = await startSwarmNode()
    const swarmListing = await listSwarmNode()
    const swarmSite = node.addSite({ 'index.html': page('worker swarm') })
    const env = {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'worker.eth': { contenthash: `ipfs://${ipfsGateway.roots['worker']!}`, 'content.bzz': `bzz://${swarmSite}` } }),
      ...ipfsGatewayEnv(ipfsGateway),
      ...swarmListing.env
    }
    let app: ElectronApplication | undefined
    try {
      const launched = await launchWith(env)
      app = launched.app
      const open = async (title: string): Promise<boolean> => {
        await clickAddressBarRetrying(launched.chrome, 'worker.eth')
        return (await waitForTab(launched.chrome, { title })).ok
      }
      const registrations = async (): Promise<number | undefined> => {
        const view = findViewShowing(launched.app, launched.chrome, `${WORKER_SITE}/`)
        return await view?.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length).catch(() => undefined)
      }

      check('the site loads from IPFS and registers its worker', await open('worker ipfs'))
      check('the worker is registered', await waitFor(async () => (await registrations()) === 1, 30_000))
      const view = findViewShowing(launched.app, launched.chrome, `${WORKER_SITE}/`)
      if (view === undefined) throw new Error('no view shows worker.eth')
      check('and takes control of the page', await waitFor(async () => await view.evaluate(() => document.body.dataset['sw'] === 'ready').catch(() => false), 30_000))
      await view.evaluate(() => { location.reload() }).catch(() => {})
      check('a reload is answered by the worker, so no request reaches the verifier', (await waitForTab(launched.chrome, { title: 'worker answer' })).ok)

      await runCommand(launched.chrome, 'tab.new')
      check('a second tab of the site is answered by the worker too', await open('worker answer'))
      check('both tabs show the worker\'s page', await waitFor(async () => (await workerSiteTitles(launched.app)).filter((title) => title === 'worker answer').length === 2))

      const { result: stored } = await inPopup(launched.app, launched.chrome, chooseSwarm)
      check('the popover stores the choice', stored === true)
      check('the tab in front loads from Swarm, which the worker no longer answers for', (await waitForTab(launched.chrome, { address: 'bzz://worker.eth/', title: 'worker swarm' }, 30_000)).ok)
      check(`the other tab of the site reloads from Swarm too (${JSON.stringify(await workerSiteTitles(launched.app))})`, await waitFor(async () => (await workerSiteTitles(launched.app)).every((title) => title === 'worker swarm'), 30_000))
      check('and no worker is left registered for the site', await waitFor(async () => (await registrations()) === 0, 30_000))
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await node.close()
      swarmListing.dispose()
      await ipfsGateway.close()
    }
  })
}, TEST_TIMEOUT_MS)
