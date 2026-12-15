// What a page gets from IPFS_0_2's previewOpen, from a real page in the real shell, against a fixture that stands in for the IPFS node Orivon runs: a site imports a folder and asks to
// preview it, the IPFS integration answers the address of a copy of it (`ipfskept://` and 26 characters), and the site opens that address as it opens any: typed in the address bar, or as a link
// its page writes. The tab is an ordinary page of that address, served by the integration from the node on this computer, and the policy the integration sends lets the folder's own script reach
// nothing: every way out a page has by request (fetch, XHR, WebSocket, EventSource, a beacon, an image, a script, a style sheet, a frame and a form post) is tried from it, and a listening server on
// loopback counts zero connections. A folder another site keeps, one never imported and text that is no content id are `invalid`, and a site not allowed the group holds no `previewOpen`. Nothing
// is announced and nothing is asked of a public gateway; when the site stops keeping the folder its copy is let go of and the address opens not found, with no block asked; and the bug report counts
// the copies and names no content id, address or site.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-use-ipfs-preview.test.ts
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { carOfDag } from '../../../protocols/ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../../protocols/ipfs/tests/dag.test-helpers.js'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { runCommand } from '../../../../test/support/auth-support.js'
import { clickAddressBarRetrying } from '../../../../test/support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell } from '../../../../test/support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, findViewShowing, tabIds, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { activeTabId } from '../../../../test/support/web3site-data-support.js'
import { bytesOf, openSite, runCode, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer } from '../../../../test/integrations/code-support.js'
import { KEPT_SCHEME, keptSpaceOf } from '../integration/kept-address.js'
import { publishSectionWhere, readReportText } from './ipfs-publish-report-support.js'

const CODE = 'IPFS_0_2'
const GRANTED = [{ code: CODE, groups: ['read', 'store', 'preview'] }]
const CHUNK = 2500
const NEVER = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
const ADDRESS = new RegExp(`^${KEPT_SCHEME}://([a-z2-7]{26})$`)

/** Asks for the groups this spec uses, as an app that names them does, so a group the code gains later is not asked of it. */
const run: typeof runCode = async (server, view, code, steps, options = { groups: ['read', 'store', 'preview'] }) => await runCode(server, view, code, steps, options)

let app: ElectronApplication
let chrome: Page
let node: Awaited<ReturnType<typeof startFixtureGateway>>
let publicGateway: Awaited<ReturnType<typeof startFixtureGateway>>
let tripwire: Awaited<ReturnType<typeof startTripwire>>
const servers: AppServer[] = []

/** A server on loopback that counts everything that reaches it: a connection, a request, an upgrade. A kept copy's page must leave it at zero. */
async function startTripwire (): Promise<{ hits: string[], http: string, close: () => Promise<void> }> {
  const hits: string[] = []
  const web = createServer((req, res) => { hits.push(`request ${req.method ?? ''} ${req.url ?? ''}`); res.writeHead(200).end('reached') })
  web.on('connection', () => { hits.push('connection') })
  web.on('upgrade', (req, socket) => { hits.push(`upgrade ${req.url ?? ''}`); socket.destroy() })
  await new Promise<void>((resolve) => { web.listen(0, '127.0.0.1', resolve) })
  return {
    hits,
    http: `http://127.0.0.1:${String((web.address() as AddressInfo).port)}`,
    close: async () => {
      web.closeAllConnections()
      await new Promise<void>((resolve) => { web.close(() => { resolve() }) })
    }
  }
}

/** The folder's own script: it tries every way out a page has by request, then reports what it saw. */
const scriptOf = (http: string): string => `(async () => {
  const T = ${JSON.stringify(http)}
  const outcome = {}
  const attempt = async (name, run) => { try { outcome[name] = await run() } catch { outcome[name] = 'refused' } }
  const once = (make, watch) => new Promise((resolve) => { const item = make(); watch(item, resolve); setTimeout(() => { resolve('silent') }, 1500) })
  await attempt('fetch', async () => { await fetch(T + '/fetch'); return 'reached' })
  await attempt('xhr', () => once(() => { const x = new XMLHttpRequest(); x.open('GET', T + '/xhr'); x.send(); return x }, (x, done) => { x.onload = () => { done('reached') }; x.onerror = () => { done('refused') } }))
  await attempt('websocket', () => once(() => new WebSocket(T.replace('http', 'ws') + '/ws'), (s, done) => { s.onopen = () => { done('reached') }; s.onerror = () => { done('refused') } }))
  await attempt('eventsource', () => once(() => new EventSource(T + '/events'), (s, done) => { s.onopen = () => { done('reached') }; s.onerror = () => { s.close(); done('refused') } }))
  outcome.beacon = navigator.sendBeacon(T + '/beacon', 'x')
  await attempt('image', () => once(() => { const i = new Image(); i.src = T + '/img'; return i }, (i, done) => { i.onload = () => { done('reached') }; i.onerror = () => { done('refused') } }))
  await attempt('script', () => once(() => { const s = document.createElement('script'); s.src = T + '/script'; document.head.append(s); return s }, (s, done) => { s.onload = () => { done('reached') }; s.onerror = () => { done('refused') } }))
  await attempt('stylesheet', () => once(() => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = T + '/style'; document.head.append(l); return l }, (l, done) => { l.onload = () => { done('reached') }; l.onerror = () => { done('refused') } }))
  await attempt('frame', () => once(() => { const f = document.createElement('iframe'); f.src = T + '/frame'; document.body.append(f); return f }, (f, done) => { f.onload = () => { done('loaded') }; f.onerror = () => { done('refused') } }))
  const form = document.createElement('form')
  form.method = 'POST'
  form.action = T + '/form'
  document.body.append(form)
  form.submit()
  await new Promise((resolve) => { setTimeout(resolve, 800) })
  document.getElementById('report').textContent = JSON.stringify({ outcome, href: location.href })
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
  // A node that keeps each space's blocks apart, so a read under a space the blocks are not in is found out.
  node = await startNamedGateway({}, { features: 'add,pin,car', spaceReads: true })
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

/** A site in a tab of its own: a new tab is opened first, so the tabs already open stay as they are. */
async function newSite (id: string, grants: Array<{ code: string, groups: string[] }> = GRANTED): Promise<{ site: AppServer, view: Page }> {
  await runCommand(chrome, 'tab.new')
  const opened = await openSite(app, chrome, id, grants)
  servers.push(opened.site)
  return opened
}

/** The page of a kept copy once it has run its script. */
async function copyPage (name: string): Promise<Page> {
  const url = `https://${name}.${KEPT_SCHEME}.orivon/`
  expect(await waitFor(() => findViewShowing(app, chrome, url) !== undefined, 30_000)).toBe(true)
  const page = findViewShowing(app, chrome, url) as Page
  await page.waitForFunction(() => document.documentElement.dataset['done'] === '1', undefined, { timeout: 30_000 })
  return page
}

interface Report {
  readonly outcome: Record<string, unknown>
  readonly href: string
}

const reportOf = async (page: Page): Promise<Report> => JSON.parse(await page.locator('#report').textContent() ?? '{}') as Report

/** The pins of `space` as the fixture node holds them. */
const pinsIn = (space: string): string[] => node.pinsOf(space)

it('[app:ipfs-code-preview-kept-copy] answers the address of a copy of a folder the site keeps, which opens as an ordinary tab served from the node, reaches nothing, announces nothing, ends when the site stops keeping the folder, and opens for no other site', async () => {
  const dag = await buildDag(folderOf(scriptOf(tripwire.http)))
  const root = dag.root.toString()
  const car = carOfDag(dag)
  const chunks: Uint8Array[] = []
  for (let at = 0; at < car.length; at += CHUNK) chunks.push(car.subarray(at, at + CHUNK))

  const first = await newSite('ipfs-preview')
  const siteTab = await activeTabId(chrome)
  const imported = await run(first.site, first.view, CODE, [
    { fn: 'importBegin', args: ['folder', car.length] },
    ...chunks.map((chunk) => ({ fn: 'importChunk', args: ['folder', bytesOf(chunk)] })),
    { fn: 'importEnd', args: ['folder'] }
  ])
  expect(imported.functions).toContain('previewOpen')
  expect(imported.steps.at(-1)).toMatchObject({ ok: true, value: { cid: root } })

  // A folder never imported, and text that is no content id, are refused the same way, and the node was asked nothing of them but this site's own list of pins.
  const never = await run(first.site, first.view, CODE, [{ fn: 'previewOpen', args: [NEVER] }, { fn: 'previewOpen', args: ['not a content id'] }])
  expect(never.steps).toEqual([{ ok: false, code: 'invalid' }, { ok: false, code: 'invalid' }])

  // (a) The folder the site keeps is answered with the address of a copy: a scheme of its own and 26 characters that name neither the folder nor the site.
  const opened = await run(first.site, first.view, CODE, [{ fn: 'previewOpen', args: [root] }])
  const answer = (opened.steps[0] as { ok: true, value: string }).value
  expect(answer).toMatch(ADDRESS)
  const name = ADDRESS.exec(answer)?.[1] as string
  const copySpace = await keptSpaceOf(name)
  expect(answer).not.toContain(root)
  expect(pinsIn(copySpace)).toEqual([root])
  expect(node.calls.filter((call) => call.path === '/orivon/import' && call.partition === copySpace)).toHaveLength(1)

  // (c) The address typed in the address bar of a new tab opens the folder's index, and the tab shows the address.
  const strip = await tabIds(chrome)
  await runCommand(chrome, 'tab.new')
  await clickAddressBarRetrying(chrome, answer)
  const typed = await waitForTab(chrome, { address: `${answer}/`, title: 'Garden notes' }, 30_000)
  expect(typed.ok, JSON.stringify(typed.info)).toBe(true)
  expect(await tabIds(chrome)).toHaveLength(strip.length + 1)
  const preview = await copyPage(name)
  expect(await preview.locator('#heading').textContent()).toBe('Garden notes')
  expect(await preview.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(1, 2, 3)')
  expect(await preview.evaluate(() => (document.getElementById('logo') as HTMLImageElement).naturalWidth)).toBe(24)
  expect(await preview.evaluate(() => location.origin)).toBe(`https://${name}.${KEPT_SCHEME}.orivon`)

  // (d) Every way out the folder's script tried by request reached nothing, and the loopback server saw nothing.
  const report = await reportOf(preview)
  expect(report.outcome).toMatchObject({ fetch: 'refused', xhr: 'refused', websocket: 'refused', eventsource: 'refused', image: 'refused', script: 'refused', stylesheet: 'refused' })
  expect(report.href).toBe(`https://${name}.${KEPT_SCHEME}.orivon/`)
  await new Promise<void>((resolve) => { setTimeout(resolve, ABSENCE_SETTLE_MS) })
  expect(tripwire.hits).toEqual([])

  // A link to a file of its own works.
  await preview.evaluate(() => { document.getElementById('notes')?.click() })
  await preview.waitForURL(`https://${name}.${KEPT_SCHEME}.orivon/notes/a.txt`)
  expect(await preview.evaluate(() => document.body.innerText)).toBe('tomatoes in May, beans in June')

  // (c) A link the site writes to the address opens it too, in a tab of its own.
  await chrome.evaluate((id) => { (window as unknown as { orivonShell: { activateTab: (id: string) => void } }).orivonShell.activateTab(id) }, siteTab)
  expect(await waitFor(async () => await activeTabId(chrome) === siteTab, 15_000)).toBe(true)
  const beforeLink = (await tabIds(chrome)).length
  await first.view.evaluate((address) => {
    const link = document.createElement('a')
    link.id = 'kept-link'
    link.href = address
    link.target = '_blank'
    link.textContent = 'the copy'
    document.body.append(link)
  }, answer)
  await first.view.click('#kept-link')
  const linked = await waitForTab(chrome, { address: `${answer}/`, title: 'Garden notes' }, 30_000)
  expect(linked.ok, JSON.stringify(linked.info)).toBe(true)
  expect(await tabIds(chrome)).toHaveLength(beforeLink + 1)
  const linkedTab = await activeTabId(chrome)
  expect(await (await copyPage(name)).locator('#heading').textContent()).toBe('Garden notes')

  // (b) A folder another site keeps is not one this site can open, and the answer is the one for a folder never imported; the node was asked for that site's own list only.
  const other = await newSite('ipfs-preview-other')
  const siteSpace = node.calls.find((call) => call.path === '/orivon/import' && call.partition !== copySpace)?.partition
  expect(siteSpace).toBeDefined()
  const callsBefore = node.calls.length
  const probe = await run(other.site, other.view, CODE, [{ fn: 'previewOpen', args: [root] }])
  expect(probe.steps).toEqual([{ ok: false, code: 'invalid' }])
  const askedFor = node.calls.slice(callsBefore).filter((call) => call.partition !== siteSpace && call.partition !== copySpace && call.path !== '/health')
  expect(askedFor.map((call) => `${call.method} ${call.path}`)).toEqual(['GET /orivon/pins'])

  // The preview is a group of its own: a site the person let read and keep files holds no previewOpen until the person lets it show a preview.
  const narrow = await newSite('ipfs-preview-narrow', [{ code: CODE, groups: ['read', 'store'] }])
  const held = await run(narrow.site, narrow.view, CODE, [{ fn: 'previewOpen', args: [root] }], { groups: ['read', 'store'] })
  expect(held.steps).toEqual([{ ok: false, code: 'absent' }])
  expect(held.functions).not.toContain('previewOpen')
  expect(held.functions).toContain('importBegin')

  // (e) Nothing was announced, no pin was made for the copy and nothing was asked of a public gateway or of the loopback server.
  expect(node.calls.filter((call) => call.path.startsWith('/orivon/provide'))).toEqual([])
  expect(node.calls.filter((call) => call.method === 'POST' && call.path.startsWith('/orivon/pin/'))).toEqual([])
  expect(publicGateway.requests).toEqual([])
  expect(tripwire.hits).toEqual([])

  // (f) A site that stops keeping its folder ends its copy: the next load of the address is the browser's not-found page ("Nothing here"), with no block asked of the node for it.
  const stillOpen = findViewShowing(app, chrome, `https://${name}.${KEPT_SCHEME}.orivon/`) as Page
  const unpinned = await run(first.site, first.view, CODE, [{ fn: 'unpin', args: [root] }])
  expect(unpinned.steps[0]).toMatchObject({ ok: true })
  expect(await waitFor(() => pinsIn(copySpace).length === 0, 30_000)).toBe(true)
  // The tab is in front, so its load is not held back as a hidden page's is.
  await chrome.evaluate((id) => { (window as unknown as { orivonShell: { activateTab: (id: string) => void } }).orivonShell.activateTab(id) }, linkedTab)
  expect(await waitFor(async () => await activeTabId(chrome) === linkedTab, 15_000)).toBe(true)
  let shown = ''
  const gone = async (): Promise<boolean> => {
    await stillOpen.reload({ waitUntil: 'commit' }).catch(() => undefined)
    shown = await stillOpen.evaluate(() => document.body.innerText).catch(() => '')
    return shown.includes('Nothing here')
  }
  expect(await waitFor(gone, 60_000), shown).toBe(true)
  const fetched = (): number => node.requests.filter((request) => request.startsWith('/ipfs/')).length
  const blocksAsked = fetched()
  await stillOpen.reload({ waitUntil: 'commit' }).catch(() => undefined)
  expect(await waitFor(async () => (await stillOpen.evaluate(() => document.body.innerText).catch(() => '')).includes('Nothing here'), 30_000)).toBe(true)
  expect(fetched()).toBe(blocksAsked)

  // The address typed in a new tab is the same page, and still no block is asked.
  await runCommand(chrome, 'tab.new')
  await clickAddressBarRetrying(chrome, answer)
  const refused = async (): Promise<boolean> => (await Promise.all(app.windows().map(async (window) => await window.evaluate(() => document.body?.innerText ?? '').catch(() => '')))).some((text) => text.includes('Nothing here') && text.includes(name))
  expect(await waitFor(refused, 60_000), 'a fresh load of a copy that was let go of is the not-found page').toBe(true)
  expect(fetched()).toBe(blocksAsked)

  // (g) The report counts the copy made, the refusals and the copy let go of by the unpin, and names no content id, address, name or site.
  const section = await publishSectionWhere(app, chrome, (reading) => (reading.copies['unpinned'] ?? 0) === 1)
  expect(section.previews).toEqual({ ok: 1, invalid: 1, 'not-kept': 2 })
  expect(section.copies).toEqual({ unpinned: 1 })
  const text = await readReportText(app, chrome)
  expect(text).not.toContain(root)
  expect(text).not.toContain(name)
  expect(text).not.toContain(copySpace)
  expect(text).not.toContain(answer)
  expect(JSON.stringify(section)).not.toMatch(/127\.0\.0\.1|ipfskept|ipfs:\/\/|bafy/)
  expect(await noNativeDialogs(app)).toEqual([])
}, 300_000)
