// What the unchecked-source specs share: `.eth` names whose owner's IPFS site declares an unlimited network request, each also
// naming a content.https or content.http record on a local server, so a spec can grant the site everything while checked, move
// it to its server, and say what the server was and was not asked. Built here and not under test/apps, as app-update-support.ts
// builds its apps: a site under test/apps selects the whole suite.
import { mkdtempSync, rmSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { DEFAULT_LOAD_ORDER, encodeLoadOrder, setMode } from '../../src/protocols/resolution/load-order.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { launchElectron } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { clickAddressBarRetrying, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { prepareWindow } from '../support/qa-visual.js'
import { selfSigned } from '../support/self-signed.js'
import { answerAccepting, pressLabelled } from '../support/question-support.js'
import { savedGrants } from './first-visit-support.js'
import { startRecordServer } from './record-server-support.js'
import type { RecordServer } from './record-server-support.js'

export const HOLDING_TITLE = 'Orivon is asking before this site loads from its server'

/** The page title of each site as its owner's published copy shows it, which a spec waits for to know the site loaded from there. */
export const PUBLISHED_TITLES = { reask: 'reask from its published copy', plain: 'plain from its published copy', worker: 'worker from its published copy', swap: 'swap from its published copy', cache: 'cache from its published copy' } as const

/** The files of a site as its owner publishes them: the page says `title`, and its manifest asks to reach any server. `worker` registers a service worker that answers every file from the cache it filled while the site was checked. */
export function reaskSite (title: string, id: string, worker = false): Record<string, string> {
  const manifest = { orivonApiVersion: 0, id, name: title, version: '1.0.0', entry: 'index.html', assets: ['app.js', 'sw.js'], capabilities: { net: { tcp: { connect: ['*:*'] } } } }
  return {
    'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>${title}<script src="app.js"></script></body>`,
    'app.js': worker
      ? `navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => { document.body.dataset.sw = 'registered' }, (error) => { document.body.dataset.sw = 'failed: ' + error })`
      : 'document.body.dataset.ran = "ipfs"',
    'sw.js': `self.addEventListener('install', (event) => { self.skipWaiting(); event.waitUntil(caches.open('checked').then((cache) => cache.addAll(['/', '/app.js']))) })
self.addEventListener('activate', (event) => { event.waitUntil(self.clients.claim()) })
self.addEventListener('fetch', (event) => { event.respondWith(caches.match(event.request).then((hit) => hit ?? fetch(event.request))) })`,
    '.well-known/orivon.json': JSON.stringify(manifest)
  }
}

/**
 * The files of a site on IPFS whose page registers a service worker that fills a cache with whatever it fetches and answers from it
 * ever after, the way a progressive web app that caches as it goes does. It keeps nothing when it installs, so the first page it
 * answers is the first one it fetches.
 */
export function cachingSite (title: string, id: string): Record<string, string> {
  const files = reaskSite(title, id, true)
  return {
    ...files,
    'sw.js': `self.addEventListener('install', (event) => { event.waitUntil(self.skipWaiting()) })
self.addEventListener('activate', (event) => { event.waitUntil(self.clients.claim()) })
self.addEventListener('fetch', (event) => {
  event.respondWith((async () => {
    const cache = await caches.open('runtime')
    const hit = await cache.match(event.request)
    if (hit !== undefined) return hit
    const response = await fetch(event.request)
    if (response.ok) event.waitUntil(cache.put(event.request, response.clone()))
    return response
  })())
})`
  }
}

const page = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>`

/**
 * The files a server answers for `swap.eth`: the manifest the site's IPFS copy has, so the app follows the name to the server as to
 * a new release, and a page that registers a service worker whose script is the server's own and keeps its pages.
 */
function swapServerFiles (): Record<string, string> {
  const index = `<!doctype html><meta charset="utf-8"><title>${SERVER_TITLES.swap}</title><body>${SERVER_TITLES.swap}<script src="app.js"></script></body>`
  return {
    '/': index,
    '/index.html': index,
    '/.well-known/orivon.json': reaskSite(PUBLISHED_TITLES.swap, 'eth.orivon.reask.swap')['.well-known/orivon.json']!,
    '/app.js': `document.body.dataset.ran = 'server'
navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => { document.body.dataset.sw = 'registered' }, (error) => { document.body.dataset.sw = 'failed: ' + error })`,
    '/sw.js': `self.addEventListener('install', (event) => { self.skipWaiting(); event.waitUntil(caches.open('server').then((cache) => cache.addAll(['/', '/index.html', '/app.js']))) })
self.addEventListener('activate', (event) => { event.waitUntil(self.clients.claim()) })
self.addEventListener('fetch', (event) => { event.respondWith(caches.match(event.request).then((hit) => hit ?? fetch(event.request))) })`
  }
}

/** The files a server answers for `cache.eth`: the manifest the site's IPFS copy has, and a page of its own that fetches nothing else. */
function cacheServerFiles (): Record<string, string> {
  const index = `<!doctype html><meta charset="utf-8"><title>${SERVER_TITLES.cache}</title><body>${SERVER_TITLES.cache}<script src="app.js"></script></body>`
  return {
    '/': index,
    '/index.html': index,
    '/.well-known/orivon.json': cachingSite(PUBLISHED_TITLES.cache, 'eth.orivon.reask.cache')['.well-known/orivon.json']!,
    '/app.js': 'document.body.dataset.ran = "server"'
  }
}

export interface ReaskRig {
  /** `reask.eth`: the site on IPFS, a TLS server and a plain one. */
  readonly https: RecordServer
  readonly http: RecordServer
  /** `plain.eth`: the site on IPFS and a plain server of its own. */
  readonly plain: RecordServer
  /** `worker.eth`: a site whose service worker answers from its cache, and a TLS server of its own. */
  readonly worker: RecordServer
  /** `hosted.eth`: no contenthash, a TLS server that serves the app itself. */
  readonly hosted: RecordServer
  /** `swap.eth`: a site on IPFS that registers no worker, and a TLS server whose page registers one of its own. */
  readonly swap: RecordServer
  /** `cache.eth`: a site on IPFS whose worker caches what it fetches, and a TLS server whose page is another one. */
  readonly cache: RecordServer
  /** The names' records, as the verifier's fixtures hold them. */
  readonly fixtures: string
  readonly spki: string
  launch: (options?: { httpRowOn?: boolean, reuse?: string, scheme?: 'light' | 'dark' }) => Promise<{ app: ElectronApplication, chrome: Page }>
  close: () => Promise<void>
}

export const SERVER_TITLES = { https: 'reask from https', http: 'reask from http', plain: 'plain from http', worker: 'worker from https', hosted: 'hosted from https', swap: 'swap from https', cache: 'cache from https' } as const

/** The sites, their record servers and the gateway behind them, for one spec. Close it in `finally`. */
export async function startReaskRig (): Promise<ReaskRig> {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-reask-tls-'))
  const tls = selfSigned(dir, ['127.0.0.1'])
  const gateway = await startNamedGateway({
    reask: reaskSite(PUBLISHED_TITLES.reask, 'eth.orivon.reask'),
    plain: reaskSite(PUBLISHED_TITLES.plain, 'eth.orivon.reask.plain'),
    worker: reaskSite(PUBLISHED_TITLES.worker, 'eth.orivon.reask.worker', true),
    swap: reaskSite(PUBLISHED_TITLES.swap, 'eth.orivon.reask.swap'),
    cache: cachingSite(PUBLISHED_TITLES.cache, 'eth.orivon.reask.cache')
  })
  const https = await startRecordServer({ files: { '/': page(SERVER_TITLES.https), '/index.html': page(SERVER_TITLES.https) }, tls })
  const http = await startRecordServer({ files: { '/': page(SERVER_TITLES.http) } })
  const plain = await startRecordServer({ files: { '/': page(SERVER_TITLES.plain) } })
  const worker = await startRecordServer({ files: { '/': page(SERVER_TITLES.worker), '/app.js': 'document.body.dataset.ran = "server"' }, tls })
  const hostedFiles = reaskSite(SERVER_TITLES.hosted, 'eth.orivon.reask.hosted')
  const hosted = await startRecordServer({ files: { '/': hostedFiles['index.html']!, '/index.html': hostedFiles['index.html']!, '/app.js': hostedFiles['app.js']!, '/.well-known/orivon.json': hostedFiles['.well-known/orivon.json']! }, tls })
  const swap = await startRecordServer({ files: swapServerFiles(), tls })
  const cache = await startRecordServer({ files: cacheServerFiles(), tls })
  const fixtures = JSON.stringify({
    'reask.eth': { contenthash: `ipfs://${gateway.roots['reask']!}`, 'content.https': https.url, 'content.http': http.url },
    'plain.eth': { contenthash: `ipfs://${gateway.roots['plain']!}`, 'content.http': plain.url },
    'worker.eth': { contenthash: `ipfs://${gateway.roots['worker']!}`, 'content.https': worker.url },
    'hosted.eth': { 'content.https': hosted.url },
    'swap.eth': { contenthash: `ipfs://${gateway.roots['swap']!}`, 'content.https': swap.url },
    'cache.eth': { contenthash: `ipfs://${gateway.roots['cache']!}`, 'content.https': cache.url }
  })
  return {
    https, http, plain, worker, hosted, swap, cache, fixtures, spki: tls.spki,
    launch: async ({ httpRowOn = false, reuse, scheme } = {}) => {
      const order = httpRowOn ? encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'http', 'on')) : undefined
      const app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER, `--ignore-certificate-errors-spki-list=${tls.spki}`],
        ...(reuse === undefined ? {} : { reuseProfile: reuse }),
        ...(scheme === undefined ? {} : { scheme }),
        seedProfile: async (profile: string) => {
          if (reuse !== undefined || order === undefined) return
          await writeFile(join(profile, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.loadOrder': order } }))
        },
        env: {
          ORIVON_TEST_ETH_FIXTURES: fixtures,
          ORIVON_TEST_RECORD_URLS_ON_LOOPBACK: '1',
          ...ipfsGatewayEnv(gateway),
          ORIVON_TEST_DOH: `${gateway.url}/dns-query`,
          // The site stays on the verifier, so a move to its server is read there and not from a pin.
          ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '600000'
        }
      })
      const listening = await waitFor(async () => await app.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      await waitFor(async () => await shellWindowCount(app) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)
      // A launch that names a scheme is a visual state: its window is brought to the capture size before a spec opens a popover (launchShell says why).
      if (scheme !== undefined) await prepareWindow(app)
      return { app, chrome }
    },
    close: async () => {
      await Promise.all([https.close(), http.close(), plain.close(), worker.close(), hosted.close(), swap.close(), cache.close()])
      await gateway.close()
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

interface LoadingView { choice: string | null, candidates?: ReadonlyArray<{ row: string, checks: string, off: boolean }> }
interface SiteInfoBridge { trust: () => Promise<{ loading?: LoadingView } | null>, setLoadFrom: (row: string | null) => Promise<boolean> }

/** The most characters a path can have on Windows: Electron's binary declares no long-path support, so Chromium's cache code is refused a longer one. */
export const WINDOWS_PATH_CHARS = 259

/**
 * The longest path Chromium makes under `userData` for the cache a service worker of an app fills (an app runs where websites run,
 * so the path is the shared session's). Past the limit the cache cannot be made, the worker's install fails without a word, and the
 * site's pages are no longer answered by it.
 */
export function workerCachePathChars (userData: string): number {
  return join(userData, 'Service Worker', 'CacheStorage', 'o'.repeat(40), 'c'.repeat(36), 'index-dir', 'the-real-index').length
}

/** Whether the newest page at `url` runs in the session websites run in: the shared one. */
export async function runsWhereWebsitesRun (app: ElectronApplication, url: string): Promise<boolean> {
  return await app.evaluate(({ webContents, session }, address) => {
    const newest = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address).sort((a, b) => b.id - a.id)[0]
    return newest !== undefined && newest.session === session.defaultSession
  }, url).catch(() => false)
}

const findPopup = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().includes('/site-info/'))

/** The question about `name` loading from its server, once it is on screen: the panel whose title says so, never the first visit's or another site's. */
export async function heldQuestion (app: ElectronApplication, name: string, timeoutMs = 30_000): Promise<Page | undefined> {
  const title = `${name} now loads from its server`
  let found: Page | undefined
  await waitFor(async () => {
    for (const candidate of app.windows().filter((w) => w.url().includes('overlay=question') && !w.isClosed())) {
      try {
        if ((await candidate.locator('.q-title').textContent({ timeout: 1_000 })) === title) { found = candidate; return true }
      } catch {
        // A panel closing under the read is not the one.
      }
    }
    return false
  }, timeoutMs)
  return found
}

/** Waits out the guard of the panel and presses the button with this label, twice for the one that asks for a double press (Load from the server). The panel may close under the click. */
export async function pressHeld (panel: Page, label: string): Promise<void> {
  try {
    await panel.waitForSelector('.q:not(.arming)', { timeout: 10_000 })
  } catch (error) {
    if (!/closed|destroyed/.test(String(error))) throw error
    return
  }
  await pressLabelled(panel, label)
}

/** `check` that also prints each result as it is made, so a phase that throws part-way still shows what held before it. */
export function tracing (check: (name: string, pass: boolean, detail?: string) => void): (name: string, pass: boolean, detail?: string) => void {
  return (name, pass, detail) => {
    console.log(`[check] ${pass ? 'ok  ' : 'FAIL'} ${name}`)
    check(name, pass, detail)
  }
}

/** What `chooseLoadFrom` is asked for when it means the source that checks the bytes: the first row on the site's list that the person's order has on and that verifies what it loads. The list is the page's own, so no row is named here; a site with no such row is a choice that fails. */
export const CHECKED_SOURCE = { firstVerified: true } as const

/**
 * Chooses `row` for the site in the tab, as the site info's Load from does; the tab then loads again. The reload closes the popover
 * as it answers, so an attempt that loses the answer opens it again and finds the choice stored.
 */
export async function chooseLoadFrom (app: ElectronApplication, chrome: Page, row: string | typeof CHECKED_SOURCE): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    try {
      await chrome.waitForTimeout(600)
      await chrome.click('#web3-score-btn')
      if (!await waitFor(() => findPopup(app) !== undefined, 8_000)) throw new Error('the site-info popup did not open')
      const popup = findPopup(app) as Page
      await popup.waitForFunction(() => typeof (window as unknown as { orivonSiteInfo?: unknown }).orivonSiteInfo === 'object')
      const chosen = await popup.evaluate(async (wanted) => {
        const bridge = (window as unknown as { orivonSiteInfo: SiteInfoBridge }).orivonSiteInfo
        const loading = (await bridge.trust())?.loading
        const target = typeof wanted === 'string' ? wanted : loading?.candidates?.find((candidate) => candidate.checks === 'verified' && !candidate.off)?.row
        if (target === undefined) return false
        if (loading?.choice === target) return true
        return await bridge.setLoadFrom(target)
      }, row)
      return chosen
    } catch (error) {
      if (attempt >= 3) throw error
      await waitFor(() => findPopup(app) === undefined, 3_000)
    }
  }
}

/** How long a tab may take to show the page a spec waits for. */
export const LOAD_TIMEOUT_MS = 60_000

/** Opens `name`, answers the first visit with Grant all and waits for the site's own page and for the grant to be saved. */
export async function visitAndGrant (app: ElectronApplication, chrome: Page, userData: string, name: string, title: string): Promise<boolean> {
  await clickAddressBarRetrying(chrome, name)
  await answerAccepting(app)
  const loaded = (await waitForTab(chrome, { title }, LOAD_TIMEOUT_MS)).ok
  return loaded && await waitFor(() => savedGrants(userData, `https://${name}`).includes('tcp.connect'), 20_000)
}

export const onHoldingPage = async (chrome: Page): Promise<boolean> => (await waitForTab(chrome, { title: HOLDING_TITLE }, LOAD_TIMEOUT_MS)).ok
export const offHoldingPage = async (chrome: Page): Promise<boolean> => await waitFor(async () => !(await chrome.evaluate(() => document.title)).includes(HOLDING_TITLE), 20_000)
