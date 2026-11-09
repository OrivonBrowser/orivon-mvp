// A site's cookies, local storage and IndexedDB (a Blob, a Date, a Map, compound keys, and a store of 10 MB) leave as
// files and come back: exported to a folder, cleared out of the session, imported, and the reopened site reads
// identical values. Run for a loopback site in the shared default session and for an IPFS app kept offline in its own
// partition. A 10 MB store crosses the document in 4 MiB pages. Driven through the test seam.
import { afterAll, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
import type { ExportResult, ImportResult } from '../../src/main/site-storage/site-storage-runner.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS + 240_000
const PAGE_LIMIT_BYTES = 4 * 1024 * 1024

const MANIFEST: Manifest = {
  orivonApiVersion: 0,
  id: 'app.orivon.site-storage-copy-fixture',
  name: 'Site-storage copy fixture',
  version: '0.1.0',
  entry: 'index.html',
  capabilities: {}
}

/**
 * Seeds the storage the first time it runs, then titles the page with a digest of everything it reads: `fresh:` when it
 * had to seed (nothing was restored), `restored:` when the storage was already there. The 40 blobs of 256 KiB are
 * generated from their index, so the digest of what comes back is checked against bytes nothing else kept.
 */
const SITE_SCRIPT = `
const BLOBS = 40
const CHUNK = 262144
const bytes = (n) => { const a = new Uint8Array(CHUNK); let x = (n + 1) * 2654435761 >>> 0; for (let i = 0; i < CHUNK; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; a[i] = x >>> 24 } return a }
const hash = (a) => { let h = 2166136261; for (let i = 0; i < a.length; i++) { h ^= a[i]; h = Math.imul(h, 16777619) >>> 0 } return h }
const ask = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
const done = (tx) => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error) })
const open = () => new Promise((resolve, reject) => {
  const request = indexedDB.open('sitedb', 2)
  request.onupgradeneeded = () => {
    const items = request.result.createObjectStore('items', { keyPath: 'id' })
    items.createIndex('byNote', 'note')
    request.result.createObjectStore('plain')
    request.result.createObjectStore('big')
  }
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})
const seed = async (db) => {
  const tx = db.transaction(['items', 'plain', 'big'], 'readwrite')
  tx.objectStore('items').put({ id: 'r1', when: new Date(1700000000000), note: 'hello \\u2713', map: new Map([['k', new Set([1, 2])]]), blob: new Blob(['payload'], { type: 'text/plain' }) })
  tx.objectStore('plain').put({ shape: 'compound' }, ['compound', 7])
  tx.objectStore('plain').put({ shape: 'dated' }, new Date(1600000000000))
  for (let i = 0; i < BLOBS; i++) tx.objectStore('big').put(new Blob([bytes(i)], { type: 'application/octet-stream' }), i)
  await done(tx)
  localStorage.setItem('seeded', '1')
  localStorage.setItem('unicode', 'v\\u00e9 \\u2713')
  document.cookie = 'sc=1; max-age=3600; path=/'
}
const digest = async (db) => {
  const read = db.transaction(['items', 'plain', 'big'], 'readonly')
  const indexes = Array.from(read.objectStore('items').indexNames)
  const item = await ask(read.objectStore('items').get('r1'))
  const plainKeys = await ask(read.objectStore('plain').getAllKeys())
  const plain = await ask(read.objectStore('plain').getAll())
  const big = await ask(read.objectStore('big').getAll())
  let total = 0
  const sums = []
  for (const blob of big) { const a = new Uint8Array(await blob.arrayBuffer()); total += a.length; sums.push(hash(a)) }
  return JSON.stringify({
    item: item === undefined ? null : { when: item.when.getTime(), note: item.note, map: [...item.map].map(([k, v]) => [k, [...v]]), blob: await item.blob.text(), type: item.blob.type },
    indexes,
    plainKeys: plainKeys.map((k) => k instanceof Date ? k.getTime() : k),
    plain,
    big: { count: big.length, total, sums: hash(new Uint8Array(new Uint32Array(sums).buffer)) },
    local: Object.entries(localStorage).sort(),
    cookie: document.cookie.split('; ').sort()
  })
}
;(async () => {
  try {
    const db = await open()
    const restored = localStorage.getItem('seeded') !== null
    if (!restored) await seed(db)
    document.title = (restored ? 'restored:' : 'fresh:') + await digest(db)
    db.close()
  } catch (error) { document.title = 'error ' + error }
})()
`
const PAGE = '<!doctype html><meta charset="utf-8"><title>loading</title><body>site<script src="site.js"></script></body>'
const TITLED = /^(fresh|restored):/

let server: Server | undefined
const folders: string[] = []

afterAll(async () => {
  if (server !== undefined) await new Promise<void>((resolve) => { server?.close(() => { resolve() }) })
  for (const folder of folders) await rm(folder, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

type Seam = { __orivonDevSiteStorage?: SiteStorageSeam }
type Check = (name: string, pass: boolean, detail?: string) => void
type Chrome = ReturnType<typeof findChrome>

const seamCall = async <T>(app: ElectronApplication, method: 'export' | 'import' | 'peek', origin: string, dir: string): Promise<T> =>
  await app.evaluate(async (_electron, arg: { method: string, origin: string, dir: string }) => {
    const seam = (globalThis as unknown as Seam).__orivonDevSiteStorage as unknown as Record<string, (origin: string, dir?: string) => Promise<unknown>> | undefined
    if (seam === undefined) throw new Error('the site-storage seam is missing -- was this built via npm run test:e2e?')
    return await (seam[arg.method] as (origin: string, dir?: string) => Promise<unknown>)(arg.origin, arg.method === 'peek' ? undefined : arg.dir)
  }, { method, origin, dir }) as T

const contentsCount = async (app: ElectronApplication): Promise<number> =>
  await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((contents) => !contents.isDestroyed()).length)

/** The cookies of the site's host in its session, without what the clock changes. */
const cookiesOf = async (app: ElectronApplication, partition: string | undefined, host: string): Promise<string[]> =>
  await app.evaluate(async ({ session }, arg: { partition: string | undefined, host: string }) => {
    const target = arg.partition === undefined ? session.defaultSession : session.fromPartition(arg.partition)
    return (await target.cookies.get({ domain: arg.host })).map((c) => `${c.name}=${c.value} path=${String(c.path)} httpOnly=${String(c.httpOnly)} hostOnly=${String(c.hostOnly)}`).sort()
  }, { partition, host })

const wipe = async (app: ElectronApplication, partition: string | undefined, origin: string): Promise<void> => {
  await app.evaluate(async ({ session }, arg: { partition: string | undefined, origin: string }) => {
    const target = arg.partition === undefined ? session.defaultSession : session.fromPartition(arg.partition)
    await target.clearData({ origins: [arg.origin], dataTypes: ['cookies', 'localStorage', 'indexedDB'] })
  }, { partition, origin })
}

async function readTitle (app: ElectronApplication, pageUrl: string): Promise<string> {
  let title = ''
  const stored = await waitFor(async () => { title = String(await pageValue(app, pageUrl, 'document.title')); return TITLED.test(title) }, 90_000)
  if (!stored) throw new Error(`the site never titled itself (${title.slice(0, 200)})`)
  return title
}

async function visitAndRead (app: ElectronApplication, chrome: Chrome, typed: string, pageUrl: string): Promise<string> {
  await runCommand(chrome, 'tab.new')
  await clickAddressBarRetrying(chrome, typed)
  return await readTitle(app, pageUrl)
}

async function closeSiteTab (app: ElectronApplication, chrome: Chrome, origin: string): Promise<void> {
  const before = (await tabIds(chrome)).length
  await runCommand(chrome, 'tab.close')
  const closed = await waitFor(async () => (await tabIds(chrome)).length === before - 1 && await app.evaluate(({ webContents }, prefix: string) => !webContents.getAllWebContents().some((contents) => !contents.isDestroyed() && contents.getURL().startsWith(prefix)), origin), 15_000)
  if (!closed) throw new Error('the site tab did not close')
  await delay(1_000)
}

/** The page files of the store `big` (database 0, store 0 or 1 by index order): the biggest folder of pages. */
async function pageSizes (dir: string): Promise<number[]> {
  const sizes: number[] = []
  const root = join(dir, 'storage', 'indexeddb')
  for (const database of (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory())) {
    for (const store of await readdir(join(root, database.name))) {
      const pages = await readdir(join(root, database.name, store))
      const stored = await Promise.all(pages.map(async (page) => (await stat(join(root, database.name, store, page))).size))
      if (stored.length > sizes.length) { sizes.length = 0; sizes.push(...stored) }
    }
  }
  return sizes
}

async function roundTrip (
  app: ElectronApplication, check: Check, site: { origin: string, host: string, typed: string, partition: string | undefined, first: (chrome: Chrome) => Promise<string> }
): Promise<void> {
  const chrome = findChrome(app)
  const seeded = await site.first(chrome)
  check(`the site seeded its storage (${seeded.slice(0, 40)})`, seeded.startsWith('fresh:'))
  const digest = seeded.slice('fresh:'.length)
  await closeSiteTab(app, chrome, site.origin)
  const cookiesBefore = await cookiesOf(app, site.partition, site.host)
  check('the site holds a cookie of its own', cookiesBefore.some((c) => c.startsWith('sc=1')), JSON.stringify(cookiesBefore))

  const folder = await mkdtemp(join(tmpdir(), 'orivon-site-storage-'))
  folders.push(folder)
  const contentsBefore = await contentsCount(app)
  const exported = await seamCall<ExportResult>(app, 'export', site.origin, folder)
  check('the export succeeded and counted the cookies, local storage and databases', exported.ok && exported.inventory.databases === 1 && exported.inventory.localStorageItems === 2 && exported.inventory.records === 43 && exported.inventory.cookies >= 1, JSON.stringify(exported))
  const sizes = await pageSizes(folder)
  check(`the 10 MB store crossed in at least three pages (${sizes.join(', ')})`, sizes.length >= 3)
  check('no page is more than one record over the 4 MiB limit', sizes.every((size) => size <= PAGE_LIMIT_BYTES + 700_000), sizes.join(', '))
  check('the index names both formats', (await readFile(join(folder, 'storage', 'indexeddb', 'index.json'), 'utf8')).includes('"format":"orivon-storage/1","codec":"orivon-structured/1"'))

  await wipe(app, site.partition, site.origin)
  const emptied = await seamCall<StoragePeek>(app, 'peek', site.origin, folder)
  check('clearing the origin left no database and no local storage', emptied.databases.length === 0 && Object.keys(emptied.localStorage).length === 0, JSON.stringify(emptied))
  check('clearing removed the cookies', (await cookiesOf(app, site.partition, site.host)).length === 0)

  const imported = await seamCall<ImportResult>(app, 'import', site.origin, folder)
  check('the import succeeded', imported.ok && imported.skippedCookies === 0 && imported.inventory.records === 43, JSON.stringify(imported))
  check('no web contents survives the export and the import', await waitFor(async () => await contentsCount(app) === contentsBefore, 5_000), `${String(contentsBefore)} before, ${String(await contentsCount(app))} after`)
  check('the cookies are back', JSON.stringify(await cookiesOf(app, site.partition, site.host)) === JSON.stringify(cookiesBefore), JSON.stringify({ cookiesBefore, after: await cookiesOf(app, site.partition, site.host) }))

  const reread = await visitAndRead(app, chrome, site.typed, `${site.origin}/`)
  check('the reopened site found its storage restored, not seeded again', reread.startsWith('restored:'), reread.slice(0, 60))
  check('it reads identical values: a Blob, a Date, a Map, compound keys, the 10 MB store, local storage and the cookie', reread.slice('restored:'.length) === digest, reread.slice(0, 300))
}

it('copies the storage of a site in the shared default session out and back', async () => {
  await runPhase('site-storage-copy-default-session', async (check) => {
    let cookieSets = 0
    server = createServer((request, response) => {
      if (request.url === '/site.js') { response.writeHead(200, { 'content-type': 'text/javascript' }).end(SITE_SCRIPT); return }
      if (request.url === '/favicon.ico') { response.writeHead(404).end(); return }
      // The cookie a script cannot read; sent again only when the browser lost it, so a restored one keeps its number.
      const headers: Record<string, string | string[]> = { 'content-type': 'text/html' }
      if (!String(request.headers.cookie ?? '').includes('hc=')) headers['set-cookie'] = `hc=${String(++cookieSets)}; HttpOnly; Max-Age=3600; Path=/`
      response.writeHead(200, headers).end(PAGE)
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
      await roundTrip(running, check, { origin, host: '127.0.0.1', typed: `${origin}/`, partition: undefined, first: async (chrome) => await visitAndRead(running, chrome, `${origin}/`, `${origin}/`) })
      check('the cookie a script cannot read kept its number across the copy', cookieSets === 1, String(cookieSets))
    } finally {
      if (app !== undefined) await closeElectronApp(app)
    }
  })
}, TEST_TIMEOUT_MS)

it('copies the storage of a site kept offline, in its own partition, out and back', async () => {
  await runPhase('site-storage-copy-own-partition', async (check) => {
    const gateway = await startFixtureGateway({
      kept: await withDeclaredTree({
        'index.html': PAGE.replace('<title>loading</title>', '<title>loading</title><link rel="orivon-manifest" href="/.well-known/orivon.json">'),
        'site.js': SITE_SCRIPT,
        '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: 'site.storage.copy', name: 'Kept storage copy app', version: '1.0.0', entry: 'index.html', assets: ['site.js'], capabilities: { fs: { quotaBytes: 1_048_576 } } })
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
      await runCommand(chrome, 'tab.new')
      await clickAddressBarRetrying(chrome, `ipfs://${root}`)
      await waitQuestion(running, 60_000)
      await answerQuestion(running, 'Grant all')
      check('the app is pinned', await waitFor(() => existsSync(pinPath(userData, origin)), 60_000))
      const partition = partitionFor(origin)
      await roundTrip(running, check, {
        origin,
        host: `${root}.ipfs.orivon`,
        typed: `ipfs://${root}/`,
        partition,
        first: async () => {
          // The first page runs as an ordinary website in the shared session while the question is open, and seeds there; its title
          // reads the same as the app's. What it seeded is the app's only once the tab has been sent into the partition, and the
          // page the partition runs seeds again: read the title from that one. The partition exists already (the app is pinned).
          const inOwnPartition = async (): Promise<boolean> => await running.evaluate(({ webContents, session }, arg: { prefix: string, partition: string }) => {
            // The newest page of the site: the one the tab swap leaves behind is destroyed, and its URL can no longer be read.
            const tab = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL().startsWith(arg.prefix)).sort((a, b) => b.id - a.id)[0]
            return tab !== undefined && tab.session !== session.defaultSession && tab.session === session.fromPartition(arg.partition)
          }, { prefix: origin, partition }).catch(() => false)
          if (!await waitFor(inOwnPartition, 60_000)) throw new Error('the site tab was never sent into its own partition')
          return await readTitle(running, `${origin}/`)
        }
      })
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)
