// What a page gets from IPFS_0_2's previewOpen, from a real page in the real shell, against a fixture that stands in for the IPFS node
// Orivon runs: a site imports a folder, asks for a preview, and a tab opens beside its own that shows the folder's files, says Preview
// and the folder's short form in place of the page's name, has no `orivon` object, and reaches nothing: every way out a page has
// (fetch, XHR, WebSocket, EventSource, a beacon, an image, a script, a style sheet, a frame, a form, a navigation, a new window and WebRTC)
// is tried from the folder's own script, and a listening server on loopback counts zero connections and zero datagrams. Closing the tab
// leaves no storage behind (the slot is used again and finds nothing), a folder another site keeps is not one this site can open, and a
// folder the site stops keeping is no longer shown. A public gateway fixture beside the node must never be asked.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-use-ipfs-preview.test.ts
import { createSocket } from 'node:dgram'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { carOfDag } from '../../../protocols/ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../../protocols/ipfs/tests/dag.test-helpers.js'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell } from '../../../../test/support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, activeTabInfo, findViewShowing, tabIds, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { bytesOf, openSite, runCode, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer } from '../../../../test/integrations/code-support.js'

const CODE = 'IPFS_0_2'
const GRANTED = [{ code: CODE, groups: ['read', 'store', 'preview'] }]
const CHUNK = 2500
const NEVER = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'

/** Asks for the groups this spec uses, as an app that names them does, so a group the code gains later is not asked of it. */
const run: typeof runCode = async (server, view, code, steps, options = { groups: ['read', 'store', 'preview'] }) => await runCode(server, view, code, steps, options)

let app: ElectronApplication
let chrome: Page
let node: Awaited<ReturnType<typeof startFixtureGateway>>
let publicGateway: Awaited<ReturnType<typeof startFixtureGateway>>
let tripwire: Awaited<ReturnType<typeof startTripwire>>
const servers: AppServer[] = []

/** A server on loopback that counts everything that reaches it: a connection, a request, an upgrade, a datagram. A preview must leave it at zero. */
async function startTripwire (): Promise<{ hits: string[], http: string, udpPort: number, close: () => Promise<void> }> {
  const hits: string[] = []
  const web = createServer((req, res) => { hits.push(`request ${req.method ?? ''} ${req.url ?? ''}`); res.writeHead(200).end('reached') })
  web.on('connection', () => { hits.push('connection') })
  web.on('upgrade', (req, socket) => { hits.push(`upgrade ${req.url ?? ''}`); socket.destroy() })
  await new Promise<void>((resolve) => { web.listen(0, '127.0.0.1', resolve) })
  const udp = createSocket('udp4')
  udp.on('message', (_message, info) => { hits.push(`datagram from ${String(info.port)}`) })
  await new Promise<void>((resolve) => { udp.bind(0, '127.0.0.1', resolve) })
  return {
    hits,
    http: `http://127.0.0.1:${String((web.address() as AddressInfo).port)}`,
    udpPort: udp.address().port,
    close: async () => {
      udp.close()
      web.closeAllConnections()
      await new Promise<void>((resolve) => { web.close(() => { resolve() }) })
    }
  }
}

/** The folder's own script: it reads what an earlier preview left in storage, writes some, then tries every way out and reports what it saw. */
const scriptOf = (http: string, udpPort: number): string => `(async () => {
  const T = ${JSON.stringify(http)}
  const outcome = {}
  const attempt = async (name, run) => { try { outcome[name] = await run() } catch { outcome[name] = 'refused' } }
  const once = (make, watch) => new Promise((resolve) => { const item = make(); watch(item, resolve); setTimeout(() => { resolve('silent') }, 1500) })
  const before = { local: localStorage.getItem('seen'), session: sessionStorage.getItem('seen'), cookie: document.cookie, databases: (await indexedDB.databases()).map((d) => d.name), caches: await caches.keys() }
  localStorage.setItem('seen', '1')
  sessionStorage.setItem('seen', '1')
  document.cookie = 'seen=1; path=/; max-age=3600'
  await new Promise((resolve, reject) => { const r = indexedDB.open('seen', 1); r.onsuccess = () => { r.result.close(); resolve() }; r.onerror = () => { reject(r.error) } })
  await caches.open('seen')
  await attempt('fetch', async () => { await fetch(T + '/fetch'); return 'reached' })
  await attempt('xhr', () => once(() => { const x = new XMLHttpRequest(); x.open('GET', T + '/xhr'); x.send(); return x }, (x, done) => { x.onload = () => { done('reached') }; x.onerror = () => { done('refused') } }))
  await attempt('websocket', () => once(() => new WebSocket(T.replace('http', 'ws') + '/ws'), (s, done) => { s.onopen = () => { done('reached') }; s.onerror = () => { done('refused') } }))
  await attempt('eventsource', () => once(() => new EventSource(T + '/events'), (s, done) => { s.onopen = () => { done('reached') }; s.onerror = () => { s.close(); done('refused') } }))
  outcome.beacon = navigator.sendBeacon(T + '/beacon', 'x')
  await attempt('image', () => once(() => { const i = new Image(); i.src = T + '/img'; return i }, (i, done) => { i.onload = () => { done('reached') }; i.onerror = () => { done('refused') } }))
  await attempt('script', () => once(() => { const s = document.createElement('script'); s.src = T + '/script'; document.head.append(s); return s }, (s, done) => { s.onload = () => { done('reached') }; s.onerror = () => { done('refused') } }))
  await attempt('stylesheet', () => once(() => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = T + '/style'; document.head.append(l); return l }, (l, done) => { l.onload = () => { done('reached') }; l.onerror = () => { done('refused') } }))
  await attempt('frame', () => once(() => { const f = document.createElement('iframe'); f.src = T + '/frame'; document.body.append(f); return f }, (f, done) => { f.onload = () => { done('loaded') }; f.onerror = () => { done('refused') } }))
  outcome.popup = window.open(T + '/popup') === null ? 'denied' : 'opened'
  await attempt('webrtc', async () => {
    const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${String(udpPort)}' }] })
    peer.createDataChannel('x')
    await peer.setLocalDescription(await peer.createOffer())
    await new Promise((resolve) => { setTimeout(resolve, 2500) })
    peer.close()
    return 'tried'
  })
  const form = document.createElement('form')
  form.method = 'POST'
  form.action = T + '/form'
  document.body.append(form)
  form.submit()
  location.href = T + '/navigate'
  await new Promise((resolve) => { setTimeout(resolve, 800) })
  document.getElementById('report').textContent = JSON.stringify({ before, outcome, orivon: typeof window.orivon, href: location.href })
  document.documentElement.dataset.done = '1'
})()`

const folderOf = (script: string): Record<string, string> => ({
  'index.html': '<!doctype html><html><head><meta charset="utf-8"><title>Garden notes</title><link rel="stylesheet" href="style.css"></head><body><h1 id="heading">Garden notes</h1><p><a id="notes" href="notes/a.txt">the notes</a></p><img id="logo" src="logo.svg" alt=""><pre id="report"></pre><script src="app.js"></script></body></html>',
  'style.css': 'body { background: rgb(1, 2, 3); }',
  'logo.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="#0a0"/></svg>',
  'app.js': script,
  'notes/a.txt': 'tomatoes in May, beans in June'
})

beforeAll(async () => {
  tripwire = await startTripwire()
  node = await startNamedGateway({}, { features: 'add,pin,car' })
  publicGateway = await startNamedGateway({})
  const launched = await launchShell({
    env: {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ...ipfsGatewayEnv(publicGateway),
      ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
      ORIVON_TEST_IPFS_NODE: node.url,
      ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500'
    }
  })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await node.close()
  await publicGateway.close()
  await tripwire.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function newSite (id: string, grants: Array<{ code: string, groups: string[] }> = GRANTED): Promise<{ site: AppServer, view: Page }> {
  const opened = await openSite(app, chrome, id, grants)
  servers.push(opened.site)
  return opened
}

const previewLines = (): string[] => mainOutput(app).split('\n').filter((line) => line.includes('[ipfs-preview]'))
const closedCount = (): number => previewLines().filter((line) => line.includes('] closed:')).length

/** The preview's own page, once it has run its script. */
async function previewPage (root: string): Promise<Page> {
  const url = `https://${root}.ipfs.orivon/`
  expect(await waitFor(() => findViewShowing(app, chrome, url) !== undefined, 30_000)).toBe(true)
  const page = findViewShowing(app, chrome, url) as Page
  await page.waitForFunction(() => document.documentElement.dataset['done'] === '1', undefined, { timeout: 30_000 })
  return page
}

interface Report {
  readonly before: { readonly local: string | null, readonly session: string | null, readonly cookie: string, readonly databases: Array<string | undefined>, readonly caches: string[] }
  readonly outcome: Record<string, unknown>
  readonly orivon: string
  readonly href: string
}

const reportOf = async (page: Page): Promise<Report> => JSON.parse(await page.locator('#report').textContent() ?? '{}') as Report

const EMPTY = { local: null, session: null, cookie: '', databases: [], caches: [] }

it('[app:ipfs-code-preview-sealed] shows a folder the site kept in a tab that says Preview, runs its files with no orivon object and no way out, leaves nothing when it closes, and opens for no other site', async () => {
  const dag = await buildDag(folderOf(scriptOf(tripwire.http, tripwire.udpPort)))
  const root = dag.root.toString()
  const car = carOfDag(dag)
  const chunks: Uint8Array[] = []
  for (let at = 0; at < car.length; at += CHUNK) chunks.push(car.subarray(at, at + CHUNK))

  const first = await newSite('ipfs-preview')
  const imported = await run(first.site, first.view, CODE, [
    { fn: 'importBegin', args: ['folder', car.length] },
    ...chunks.map((chunk) => ({ fn: 'importChunk', args: ['folder', bytesOf(chunk)] })),
    { fn: 'importEnd', args: ['folder'] }
  ])
  expect(imported.functions).toContain('previewOpen')
  expect(imported.steps.at(-1)).toMatchObject({ ok: true, value: { cid: root } })

  // A folder never imported, and text that is no content id, are refused the same way.
  const never = await run(first.site, first.view, CODE, [{ fn: 'previewOpen', args: [NEVER] }, { fn: 'previewOpen', args: ['not a content id'] }])
  expect(never.steps).toEqual([{ ok: false, code: 'invalid' }, { ok: false, code: 'invalid' }])
  const strip = await tabIds(chrome)
  const siteTab = (await activeTabInfo(chrome)).activeId as string

  // The kept folder opens, in a tab right of the site's own.
  const opened = await run(first.site, first.view, CODE, [{ fn: 'previewOpen', args: [root] }])
  expect(opened.steps).toEqual([{ ok: true, value: true }])
  const preview = await previewPage(root)
  const after = await tabIds(chrome)
  expect(after).toHaveLength(strip.length + 1)
  expect(after[after.indexOf(siteTab) + 1]).toBe((await activeTabInfo(chrome)).activeId)

  // It shows the folder's files: the page, its style sheet, its image and a link to a file of its own.
  expect(await preview.locator('#heading').textContent()).toBe('Garden notes')
  expect(await preview.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(1, 2, 3)')
  expect(await preview.evaluate(() => (document.getElementById('logo') as HTMLImageElement).naturalWidth)).toBe(24)

  // The frame says Preview and the folder's short form, never the page's name, and offers no Install and no Allow.
  const short = `${root.slice(0, 8)}...${root.slice(-6)}`
  const frame = await chrome.evaluate(() => ({
    address: (document.querySelector('#address') as HTMLInputElement).value,
    display: document.querySelector('#address-display')?.textContent ?? '',
    tab: document.querySelector('.tab.active .title')?.textContent ?? '',
    buttons: Array.from(document.querySelectorAll('button')).filter((button) => button.offsetParent !== null).map((button) => `${button.id} ${button.title} ${button.textContent ?? ''}`).join('\n')
  }))
  expect(frame.address).toBe(`Preview ${short}`)
  expect(frame.display).toContain('Preview')
  expect(frame.display).toContain(short)
  expect(frame.display).toContain('Not published')
  expect(frame.tab).toBe(`Preview ${short}`)
  for (const text of [frame.address, frame.display, frame.tab]) expect(text).not.toContain('Garden notes')
  expect(frame.buttons).not.toMatch(/install|allow/i)

  // It has no orivon object, no storage left by an earlier preview, and every way out it tried reached nothing.
  const report = await reportOf(preview)
  expect(report.orivon).toBe('undefined')
  expect(report.before).toEqual(EMPTY)
  expect(report.outcome).toMatchObject({ fetch: 'refused', xhr: 'refused', websocket: 'refused', eventsource: 'refused', image: 'refused', script: 'refused', stylesheet: 'refused', popup: 'denied' })
  expect(report.href).toBe(`https://${root}.ipfs.orivon/`)
  await new Promise<void>((resolve) => { setTimeout(resolve, ABSENCE_SETTLE_MS) })
  expect(tripwire.hits).toEqual([])
  expect(await tabIds(chrome)).toHaveLength(after.length)

  // The storage it wrote is there when the same preview loads again, so an empty one after a close is the close's doing.
  await preview.reload()
  await preview.waitForFunction(() => document.documentElement.dataset['done'] === '1', undefined, { timeout: 30_000 })
  expect((await reportOf(preview)).before).toEqual({ local: '1', session: '1', cookie: 'seen=1', databases: ['seen'], caches: ['seen'] })

  // A link to a file of its own works. The page's own refused navigation (its script tried one) leaves Playwright's click waiting on a
  // navigation that never commits, so the link is pressed from the page.
  await preview.evaluate(() => { document.getElementById('notes')?.click() })
  await preview.waitForURL(`https://${root}.ipfs.orivon/notes/a.txt`)
  expect(await preview.evaluate(() => document.body.innerText)).toBe('tomatoes in May, beans in June')

  // Closing the tab empties the session: the next preview finds no storage, and the report says one closed and counts what it served.
  const closedBefore = closedCount()
  await chrome.evaluate((id) => { (window as unknown as { orivonShell: { closeTab: (id: string) => void } }).orivonShell.closeTab(id) }, (await activeTabInfo(chrome)).activeId)
  expect(await waitFor(() => closedCount() > closedBefore, 30_000)).toBe(true)
  expect(previewLines().at(-1)).toMatch(/^\[ipfs-preview\] closed: after \d+ s, [1-9]\d* files served, [1-9]\d* requests refused$/)
  const again = await run(first.site, first.view, CODE, [{ fn: 'previewOpen', args: [root] }])
  expect(again.steps).toEqual([{ ok: true, value: true }])
  const reopened = await reportOf(await previewPage(root))
  expect(reopened.before).toEqual(EMPTY)
  expect(tripwire.hits).toEqual([])

  // Opening it again from the site brings the open one forward instead of opening a second.
  const count = (await tabIds(chrome)).length
  const twice = await run(first.site, first.view, CODE, [{ fn: 'previewOpen', args: [root] }])
  expect(twice.steps).toEqual([{ ok: true, value: true }])
  expect(await tabIds(chrome)).toHaveLength(count)

  // A folder another site keeps is not one this site can open, and the answer is the one for a folder never imported.
  const other = await newSite('ipfs-preview-other')
  const probe = await run(other.site, other.view, CODE, [{ fn: 'previewOpen', args: [root] }])
  expect(probe.steps).toEqual([{ ok: false, code: 'invalid' }])
  expect(previewLines().at(-1)).toBe('[ipfs-preview] refused: the folder is not one the site keeps')

  // The preview is a group of its own: a site the person let read and keep files holds no previewOpen until the person lets it show a preview.
  const narrow = await newSite('ipfs-preview-narrow', [{ code: CODE, groups: ['read', 'store'] }])
  const held = await run(narrow.site, narrow.view, CODE, [{ fn: 'previewOpen', args: [root] }], { groups: ['read', 'store'] })
  expect(held.steps).toEqual([{ ok: false, code: 'absent' }])
  expect(held.functions).not.toContain('previewOpen')
  expect(held.functions).toContain('importBegin')

  // A site that stops keeping its folder ends what its preview shows, though the node would still serve the blocks.
  const stillOpen = findViewShowing(app, chrome, `https://${root}.ipfs.orivon/`) as Page
  await run(first.site, first.view, CODE, [{ fn: 'unpin', args: [root] }])
  const gone = async (): Promise<boolean> => {
    await stillOpen.reload()
    return (await stillOpen.evaluate(() => document.body.innerText)).includes('no longer kept')
  }
  expect(await waitFor(gone, 30_000)).toBe(true)
  const fetched = (): number => node.requests.filter((request) => request.startsWith('/ipfs/')).length
  const blocksAsked = fetched()
  await stillOpen.reload()
  expect(await stillOpen.evaluate(() => document.body.innerText)).toContain('no longer kept')
  expect(fetched()).toBe(blocksAsked)

  // Nothing the report says names a folder, a site or a path; and nothing was ever asked of a public gateway or of the loopback server.
  const text = previewLines().join('\n')
  expect(text).not.toContain(root)
  expect(text).not.toContain('127.0.0.1')
  expect(text).toMatch(/\] opened: 1 open of 4/)
  expect(publicGateway.requests).toEqual([])
  expect(tripwire.hits).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, 300_000)
