// A hidden document given a site's origin reaches the browser storage that site's own tab wrote: its local storage,
// IndexedDB and cookies, in the shared default session (a loopback site that holds a grant) and in the partition of
// a site kept offline (an IPFS app whose pin is on disk). A key the hidden document writes is read by the reopened
// site. The document opens no tab, leaves no web contents behind, and has no `window.orivon` in its main world.
// Driven through the test seam, which is the only caller of the document in this build.
import { afterAll, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { existsSync } from 'node:fs'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { delay, findChrome, HERMETIC_RESOLVER, tabIds, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { runCommand } from '../support/auth-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { answerQuestion, waitQuestion } from '../support/question-support.js'
import { pageValue, pinPath, withDeclaredTree } from '../web3/first-visit-support.js'
import { partitionFor } from '../../src/broker/grants/origin-hash.js'
import type { DevGrantRequest } from '../../src/main/dev/dev-grant.js'
import type { Grant, Manifest } from '../../src/contracts/index.js'
import type { SiteStorageSeam, StoragePeek } from '../../src/main/site-storage/site-storage-test-seam.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS + 150_000

const MANIFEST: Manifest = {
  orivonApiVersion: 0,
  id: 'app.orivon.site-storage-fixture',
  name: 'Site-storage fixture',
  version: '0.1.0',
  entry: 'index.html',
  capabilities: {}
}

/** Writes the three kinds of storage, then names what an earlier poke left (`k2`, and the record `k2`) in the title. */
const SITE_SCRIPT = `
const open = () => new Promise((resolve, reject) => {
  const request = indexedDB.open('sitedb', 1)
  request.onupgradeneeded = () => request.result.createObjectStore('items', { keyPath: 'id' })
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})
const read = (db, id) => new Promise((resolve, reject) => {
  const request = db.transaction('items', 'readonly').objectStore('items').get(id)
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})
const write = (db, record) => new Promise((resolve, reject) => {
  const tx = db.transaction('items', 'readwrite')
  tx.objectStore('items').put(record)
  tx.oncomplete = resolve
  tx.onerror = () => reject(tx.error)
})
;(async () => {
  try {
    const db = await open()
    const seen = await read(db, 'k2')
    const sawKey = localStorage.getItem('k2')
    localStorage.setItem('k', 'v')
    document.cookie = 'sc=1; max-age=3600; path=/'
    await write(db, { id: 'r1', when: new Date(1700000000000), note: 'hello' })
    db.close()
    document.title = 'stored k2=' + sawKey + ' idb=' + (seen === undefined ? 'none' : seen.value)
  } catch (error) { document.title = 'error ' + error }
})()
`
const PAGE = '<!doctype html><meta charset="utf-8"><title>loading</title><body>site<script src="site.js"></script></body>'
const STORED = /^stored /

let server: Server | undefined

afterAll(async () => {
  if (server !== undefined) await new Promise<void>((resolve) => { server?.close(() => { resolve() }) })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

type Seam = { __orivonDevSiteStorage?: SiteStorageSeam }

const peek = async (app: ElectronApplication, origin: string): Promise<StoragePeek> =>
  await app.evaluate(async (_electron, address: string) => {
    const seam = (globalThis as unknown as Seam).__orivonDevSiteStorage
    if (seam === undefined) throw new Error('the site-storage seam is missing -- was this built via npm run test:e2e?')
    return await seam.peek(address, { db: 'sitedb', store: 'items', key: 'r1' })
  }, origin)

const poke = async (app: ElectronApplication, origin: string): Promise<void> => {
  await app.evaluate(async (_electron, address: string) => {
    const seam = (globalThis as unknown as Seam).__orivonDevSiteStorage
    if (seam === undefined) throw new Error('the site-storage seam is missing')
    await seam.poke(address, { key: 'k2', value: 'v2', record: { db: 'sitedb', store: 'items' } })
  }, origin)
}

/** Notes, for every document that finishes loading, whether `window.orivon` is in its main world and what it holds. */
async function watchDocuments (app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electronApp }) => {
    const log: Array<{ origin: string, hasOrivon: boolean, blank: boolean }> = []
    ;(globalThis as { __documents?: typeof log }).__documents = log
    electronApp.on('web-contents-created', (_event, contents) => {
      contents.on('did-finish-load', () => {
        contents.executeJavaScript('({ origin: location.origin, hasOrivon: typeof window.orivon !== "undefined", blank: document.scripts.length === 0 && document.body.childElementCount === 0 })')
          .then((facts: { origin: string, hasOrivon: boolean, blank: boolean }) => { log.push(facts) }, () => {})
      })
    })
  })
}

const documentsAt = async (app: ElectronApplication, origin: string): Promise<Array<{ hasOrivon: boolean, blank: boolean }>> =>
  await app.evaluate(({ app: _app }, address: string) =>
    ((globalThis as { __documents?: Array<{ origin: string, hasOrivon: boolean, blank: boolean }> }).__documents ?? []).filter((entry) => entry.origin === address), origin)

const contentsCount = async (app: ElectronApplication): Promise<number> =>
  await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((contents) => !contents.isDestroyed()).length)

/** What `peek` must say after the site's tab wrote its storage. */
function checkPeek (check: (name: string, pass: boolean, detail?: string) => void, peeked: StoragePeek, origin: string): void {
  const detail = JSON.stringify(peeked)
  check('the hidden document settled at the site\'s origin', peeked.selfOrigin === origin, detail)
  check('it reads the local storage the site wrote', peeked.localStorage['k'] === 'v', detail)
  check('it lists the site\'s IndexedDB database', peeked.databases.some((db) => db.name === 'sitedb' && db.version === 1), detail)
  check('it reads the IndexedDB record, Date included', peeked.record === '{"id":"r1","when":{"$date":"2023-11-14T22:13:20.000Z"},"note":"hello"}', detail)
  check('it sees the cookie the site set', peeked.cookieNames.includes('sc'), detail)
}

/** Waits for the site's script to finish in the page at `pageUrl` and returns the title it left. */
async function readStoredTitle (app: ElectronApplication, pageUrl: string): Promise<string> {
  let title = ''
  const stored = await waitFor(async () => { title = String(await pageValue(app, pageUrl, 'document.title')); return STORED.test(title) }, 60_000)
  if (!stored) throw new Error(`the site never stored its data (${title})`)
  return title
}

/** Opens `typed` in a new tab and returns the title the site's script leaves at `pageUrl`. */
async function visitAndRead (app: ElectronApplication, chrome: ReturnType<typeof findChrome>, typed: string, pageUrl: string): Promise<string> {
  await runCommand(chrome, 'tab.new')
  await clickAddressBarRetrying(chrome, typed)
  return await readStoredTitle(app, pageUrl)
}

/** Closes the active tab and waits until the site's page is gone, so nothing of it is left to hold the storage open. */
async function closeSiteTab (app: ElectronApplication, chrome: ReturnType<typeof findChrome>, origin: string): Promise<void> {
  const before = (await tabIds(chrome)).length
  await runCommand(chrome, 'tab.close')
  const closed = await waitFor(async () => (await tabIds(chrome)).length === before - 1 && await app.evaluate(({ webContents }, prefix: string) => !webContents.getAllWebContents().some((contents) => !contents.isDestroyed() && contents.getURL().startsWith(prefix)), origin), 15_000)
  if (!closed) throw new Error('the site tab did not close')
  await delay(1_000)
}

async function proveReach (
  app: ElectronApplication, check: (name: string, pass: boolean, detail?: string) => void, origin: string, typed: string,
  open: (chrome: ReturnType<typeof findChrome>) => Promise<string>
): Promise<void> {
  await watchDocuments(app)
  const chrome = findChrome(app)
  const title = await open(chrome)
  check(`the site's own tab stored its data (${title})`, title === 'stored k2=null idb=none')
  await closeSiteTab(app, chrome, origin)

  const tabsBefore = await tabIds(chrome)
  const contentsBefore = await contentsCount(app)
  const peeked = await peek(app, origin)
  checkPeek(check, peeked, origin)

  await poke(app, origin)
  const tabsAfter = await tabIds(chrome)
  check('no tab appeared', JSON.stringify(tabsBefore) === JSON.stringify(tabsAfter), JSON.stringify({ tabsBefore, tabsAfter }))
  check('no web contents survives the document\'s close', await waitFor(async () => await contentsCount(app) === contentsBefore, 5_000), `${String(contentsBefore)} before, ${String(await contentsCount(app))} after`)
  const hidden = (await documentsAt(app, origin)).filter((entry) => entry.blank)
  check('the hidden document\'s main world has no window.orivon', hidden.length >= 1 && hidden.every((entry) => !entry.hasOrivon), JSON.stringify(hidden))

  const reread = await visitAndRead(app, chrome, typed, `${origin}/`)
  check(`the reopened site reads what the document wrote (${reread})`, reread === 'stored k2=v2 idb=v2')
  const again = await peek(app, origin)
  check('the document reads the key it wrote', again.localStorage['k2'] === 'v2', JSON.stringify(again))
}

it('reads and writes the storage of a site in the shared default session', async () => {
  await runPhase('site-storage-reach-default-session', async (check) => {
    server = createServer((request, response) => {
      if (request.url === '/site.js') { response.writeHead(200, { 'content-type': 'text/javascript' }).end(SITE_SCRIPT); return }
      if (request.url === '/favicon.ico') { response.writeHead(404).end(); return }
      response.writeHead(200, { 'content-type': 'text/html' }).end(PAGE)
    })
    await new Promise<void>((resolve) => { server?.listen(0, '127.0.0.1', resolve) })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('fixture server did not report a port')
    const origin = `http://127.0.0.1:${String(address.port)}`
    let app: ElectronApplication | undefined
    try {
      app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
      const running = app
      await waitFor(() => running.windows().length === 2)
      const granted = await running.evaluate(async (_electron, request: DevGrantRequest) => {
        const hook = (globalThis as unknown as { __orivonDevGrant?: (r: DevGrantRequest) => Promise<Grant> }).__orivonDevGrant
        if (typeof hook !== 'function') return false
        await hook(request)
        return true
      }, { origin, manifest: MANIFEST, capability: 'id', patterns: [] } satisfies DevGrantRequest)
      check('the developer-only grant hook is installed in this build', granted)
      if (!granted) throw new Error('dev-grant hook missing -- was this built via npm run test:e2e?')
      await waitForAddressBarStable(findChrome(running))
      const inDefault = async (): Promise<boolean> => await running.evaluate(({ webContents, session }, prefix: string) => {
        const tab = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(prefix))
        return tab?.session === session.defaultSession
      }, origin)
      await proveReach(running, check, origin, `${origin}/`, async (chrome) => {
        const title = await visitAndRead(running, chrome, `${origin}/`, `${origin}/`)
        check('the site\'s tab is in the shared default session', await inDefault())
        return title
      })
    } finally {
      if (app !== undefined) await closeElectronApp(app)
    }
  })
}, TEST_TIMEOUT_MS)

it('reads and writes the storage of a site kept offline, in its own partition', async () => {
  await runPhase('site-storage-reach-own-partition', async (check) => {
    const gateway = await startFixtureGateway({
      kept: await withDeclaredTree({
        'index.html': PAGE.replace('<title>loading</title>', '<title>loading</title><link rel="orivon-manifest" href="/.well-known/orivon.json">'),
        'site.js': SITE_SCRIPT,
        '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: 'site.storage.reach', name: 'Kept storage app', version: '1.0.0', entry: 'index.html', assets: ['site.js'], capabilities: { fs: { quotaBytes: 1_048_576 } } })
      })
    })
    let app: ElectronApplication | undefined
    try {
      app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: { ORIVON_TEST_ETH_FIXTURES: '{}', ORIVON_TEST_IPFS_GATEWAYS: gateway.url } })
      const running = app
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      const userData = await running.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
      await waitFor(() => running.windows().length === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)
      const root = gateway.roots['kept']!
      const origin = `https://${root}.ipfs.orivon`
      // The site gets a tab of its own, so that closing it leaves the one before it.
      await runCommand(chrome, 'tab.new')
      await clickAddressBarRetrying(chrome, `ipfs://${root}`)
      await waitQuestion(running, 60_000)
      await answerQuestion(running, 'Grant all')
      check('the app is pinned', await waitFor(() => existsSync(pinPath(userData, origin)), 60_000))
      await proveReach(running, check, origin, `ipfs://${root}/`, async () => {
        // The first page runs as an ordinary website in the shared session while the question is open, and its title reads the same as
        // the app's: the site's data is the app's only once the tab has been sent into the partition. The partition exists already (the
        // app is pinned), so asking for it here mints nothing.
        const inOwnPartition = async (): Promise<boolean> => await running.evaluate(({ webContents, session }, { prefix, partition }) => {
          const tab = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(prefix))
          return tab !== undefined && tab.session !== session.defaultSession && tab.session === session.fromPartition(partition)
        }, { prefix: origin, partition: partitionFor(origin) })
        check('the site\'s tab is in its own partition, not the shared default session', await waitFor(inOwnPartition, 60_000))
        return await readStoredTitle(running, `${origin}/`)
      })
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)
