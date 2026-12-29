// An address under a gateway a name resolver lists loads as the name it stands for too: an image, a stylesheet, a script and a
// `fetch()` that a page on a name, and a page on an ordinary web origin, point at the gateway. The fetch is
// readable across origins, as the gateway's CORS headers make it. A frame is the one kind that stays on the gateway,
// since a site served under a name refuses to be framed by another site. With the setting off the same requests stay on the
// gateway. The fixture resolver lists `names.gateway.test` for `.fixturens`, its names are pages of the update rig, and the gateway host does
// not resolve here, so content that loads can only have come through the mapping. A second run marks the web page's origin as a public
// address (Chromium's override switch), which is where Local Network Access would act on a page reaching the name's
// content, served from loopback.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, activeTabInfo, delay, findChrome, findViewShowing, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, readShield, runPhase } from '../support/e2e-helpers.js'
import { gatewayAddressOf, nameOf, startGatewayRig } from './declared-gateway-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS + 120_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const PIXEL = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'))

const PIC = nameOf('pic')
const HOST = nameOf('host')

/** The gateway address every embed points at: the name `pic.fixturens`, as the gateway spells it. */
const BASE = `https://${gatewayAddressOf('pic')}`

/** The gateway address of the name the first page itself is served at: its frame would be of the page's own origin if it were mapped. */
const SAME = `https://${gatewayAddressOf('host')}`

/** Loads one of each kind of thing from `BASE` and records how each went in `window.__embed`; `window.__embedDone` is set when all have finished. */
const embedScript = (control: string): string => `
const CONTROL = ${JSON.stringify(control)}
const BASE = ${JSON.stringify(BASE)}
const SAME = ${JSON.stringify(SAME)}
const out = {}
window.__embed = out
const settle = (promise, key, read) => promise.then(async (value) => { out[key] = await read(value) }, (error) => { out[key] = 'ERR ' + String(error) })
const element = (tag, props, key) => new Promise((resolve) => {
  const node = document.createElement(tag)
  Object.assign(node, props)
  node.onload = () => { out[key] = 'loaded'; resolve(node) }
  node.onerror = () => { out[key] = 'error'; resolve(node) }
  document.body.append(node)
})
Promise.all([
  settle(fetch(CONTROL), 'control', (response) => response.text()),
  settle(fetch(BASE + '/data.txt'), 'fetch', (response) => response.text()),
  settle(fetch(BASE + '/data.txt', { headers: { 'X-Requested-With': 'probe' } }), 'fetchHeader', (response) => response.text()),
  settle(fetch(BASE + '/data.txt', { method: 'POST', body: 'x' }), 'fetchPost', (response) => response.text()),
  settle(fetch(BASE + '/data.txt', { credentials: 'include' }), 'fetchCredentials', (response) => response.text()),
  element('img', { src: BASE + '/p.png' }, 'img').then((img) => { out.imgWidth = img.naturalWidth }),
  element('img', { src: BASE + '/p.png?cors', crossOrigin: 'anonymous' }, 'imgCors').then((img) => { out.imgCorsWidth = img.naturalWidth }),
  element('script', { src: BASE + '/s.js' }, 'script').then(() => { out.scriptRan = window.mappedScript === 'yes' }),
  element('link', { rel: 'stylesheet', href: BASE + '/s.css' }, 'css').then(() => { out.cssApplied = getComputedStyle(document.body).getPropertyValue('--mapped').trim() === 'yes' }),
  element('iframe', { src: BASE + '/frame.html', id: 'framed' }, 'frame'),
  element('iframe', { src: SAME + '/frame.html', id: 'framedSame' }, 'frameSame')
]).then(() => {
  const embedded = document.createElement('object')
  embedded.data = BASE + '/frame.html'
  embedded.type = 'text/html'
  document.body.append(embedded)
  window.__embedDone = true
})
`

const embedPage = (title: string, control: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body><script>${embedScript(control)}</script></body>`

interface EmbedResult {
  control?: string
  fetch?: string
  fetchHeader?: string
  fetchPost?: string
  fetchCredentials?: string
  img?: string
  imgWidth?: number
  imgCors?: string
  imgCorsWidth?: number
  script?: string
  scriptRan?: boolean
  css?: string
  cssApplied?: boolean
  frame?: string
  frameSame?: string
}

async function embedResult (view: Page): Promise<{ result: EmbedResult, frames: string[] }> {
  await view.waitForFunction(() => (globalThis as { __embedDone?: boolean }).__embedDone === true, undefined, { timeout: 30_000 })
  await delay(ABSENCE_SETTLE_MS)
  const result = await view.evaluate(() => (globalThis as { __embed?: EmbedResult }).__embed ?? {})
  return { result, frames: view.frames().map((frame) => frame.url()) }
}

async function toggleGatewaySetting (app: ElectronApplication, chrome: Page): Promise<void> {
  await chrome.evaluate(() => {
    (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/web3')
  })
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings')))).toBe(true)
  const page = app.windows().find((w: Page) => w.url().startsWith('orivon://settings')) as Page
  await page.waitForSelector('#row-web3-eth-gateway')
  await page.locator('#row-web3-eth-gateway input[type=checkbox]').click()
}

/** One launch: a page on a name and a page on an ordinary web origin each load the gateway's copy of `pic.fixturens`; with `webIsPublic` the web origin is marked as a public address first. */
async function scenario (label: string, webIsPublic: boolean): Promise<void> {
  await runPhase(label, async (check) => {
    // A loopback server that is not marked public and sends CORS headers: what a public page may or may not reach.
    const control = createServer((_request, response) => { response.setHeader('access-control-allow-origin', '*'); response.end('control-data') })
    await new Promise<void>((resolve) => { control.listen(0, '127.0.0.1', resolve) })
    const controlUrl = `http://127.0.0.1:${String((control.address() as AddressInfo).port)}/`
    const gateways = await startGatewayRig({
      host: { 'index.html': embedPage('name embed page', controlUrl), 'frame.html': '<!doctype html><title>host frame</title><body>framed</body>' },
      pic: { 'p.png': PIXEL, 's.css': 'body{--mapped:yes}', 's.js': 'window.mappedScript = "yes"', 'data.txt': 'pic-data', 'frame.html': '<!doctype html><title>pic frame</title><body>framed</body>' }
    })
    const server = createServer((request, response) => {
      response.setHeader('content-type', 'text/html; charset=utf-8')
      if (request.url?.startsWith('/csp') === true) response.setHeader('content-security-policy', `default-src * 'unsafe-inline'; img-src ${BASE}; connect-src ${BASE}`)
      response.end(request.url?.startsWith('/embed') === true || request.url?.startsWith('/csp') === true ? embedPage('web embed page', controlUrl) : '<!doctype html><title>empty</title>')
    })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    const port = (server.address() as AddressInfo).port
    const loopback = `http://127.0.0.1:${String(port)}`
    let app: ElectronApplication | undefined
    try {
      const started = await gateways.start({ args: webIsPublic ? [`--ip-address-space-overrides=127.0.0.1:${String(port)}=public`] : [] })
      app = started.app
      const running = app
      check(`the resolver is added (${started.installed})`, started.installed === 'installed')
      if (started.installed !== 'installed') throw new Error('the resolver that lists the gateway was not added')
      const chrome = findChrome(running)

      const verifyEmbedded = (what: string, result: EmbedResult, frames: string[]): void => {
        check(`${what}: an image loads`, result.img === 'loaded' && result.imgWidth === 1)
        check(`${what}: a CORS image loads`, result.imgCors === 'loaded' && result.imgCorsWidth === 1)
        check(`${what}: a script loads and runs`, result.script === 'loaded' && result.scriptRan === true)
        check(`${what}: a stylesheet loads and applies`, result.css === 'loaded' && result.cssApplied === true)
        check(`${what}: a fetch is readable across origins (${String(result.fetch)})`, result.fetch === 'pic-data')
        check(`${what}: a fetch that needs a preflight is refused, since the verifier answers no OPTIONS (${String(result.fetchHeader)})`, String(result.fetchHeader).startsWith('ERR'))
        check(`${what}: a request that is not a GET reaches the verifier, which refuses it, and the answer is readable (${String(result.fetchPost)})`, result.fetchPost === 'only GET and HEAD')
        check(`${what}: a fetch with credentials fails as it does through the gateway, whose answer allows any origin`, String(result.fetchCredentials).startsWith('ERR'))
        check(`${what}: Local Network Access does not stop ${webIsPublic ? 'a page on a public address' : 'the page'} reaching a plain loopback server, so the control and the mapped content both load (${String(result.control)})`, result.control === 'control-data')
        check(`${what}: no iframe or object frame is mapped to the name, which refuses to be framed by another site (${JSON.stringify(frames)})`, !frames.some((url) => url.startsWith(`https://${PIC}/`) || url.startsWith(`https://${HOST}/frame`)))
        check(`${what}: the frames stay on the gateway, which does not resolve here (${JSON.stringify(frames)})`, frames.filter((url) => url.startsWith('chrome-error://')).length >= 2)
      }

      // The name the page points at is opened once first: the files of a name that no tab has opened yet load unreliably, mapped or not.
      await clickAddressBarRetrying(chrome, `https://${PIC}/data.txt`)
      expect(await waitFor(async () => ((await activeTabInfo(chrome)).address ?? '').endsWith(`://${PIC}/data.txt`), 30_000)).toBe(true)

      // 1. A page on a name.
      await clickAddressBarRetrying(chrome, `https://${HOST}/`)
      expect((await waitForTab(chrome, { title: 'name embed page' }, 30_000)).ok).toBe(true)
      const hostView = findViewShowing(running, chrome, `https://${HOST}/`)
      if (hostView === undefined) throw new Error('the page on the name has no view')
      const onName = await embedResult(hostView)
      verifyEmbedded('a page on a name', onName.result, onName.frames)
      const shield = await readShield(chrome)
      check(`a page on a name that loaded files through the mapping is still shown at Level 2, the verified level (${JSON.stringify(shield)})`, shield.level === '2')

      // 2. A page on an ordinary web origin.
      await clickAddressBarRetrying(chrome, `${loopback}/embed`)
      expect((await waitForTab(chrome, { title: 'web embed page' }, 30_000)).ok).toBe(true)
      const webView = tabViews(running, chrome).find((w: Page) => w.url() === `${loopback}/embed`)
      if (webView === undefined) throw new Error('the web page has no view')
      const onWeb = await embedResult(webView)
      verifyEmbedded('a web page', onWeb.result, onWeb.frames)

      // 2b. A page whose Content-Security-Policy names the gateway.
      await clickAddressBarRetrying(chrome, `${loopback}/csp`)
      expect((await waitForTab(chrome, { address: `${loopback}/csp`, title: 'web embed page' }, 30_000)).ok).toBe(true)
      const cspView = tabViews(running, chrome).find((w: Page) => w.url() === `${loopback}/csp`)
      if (cspView === undefined) throw new Error('the page with a policy has no view')
      const policed = (await embedResult(cspView)).result
      check(`a page whose policy allows the gateway address and not the name's has its mapped image and fetch blocked: Chromium checks the policy again at the redirect (${JSON.stringify(policed)})`,
        policed.img === 'error' && policed.imgCors === 'error' && String(policed.fetch).startsWith('ERR'))

      // 3. With the setting off the same requests stay on the gateway, which does not resolve here.
      await toggleGatewaySetting(running, chrome)
      await clickAddressBarRetrying(chrome, `${loopback}/embed?off`)
      expect((await waitForTab(chrome, { address: `${loopback}/embed?off`, title: 'web embed page' }, 30_000)).ok).toBe(true)
      const offView = tabViews(running, chrome).find((w: Page) => w.url() === `${loopback}/embed?off`)
      if (offView === undefined) throw new Error('the page with the setting off has no view')
      const off = await embedResult(offView)
      await delay(ABSENCE_SETTLE_MS)
      check(`with the setting off nothing is mapped (${JSON.stringify(off.result)} ${JSON.stringify(off.frames)})`,
        off.result.img === 'error' && off.result.script === 'error' && off.result.css === 'error' && String(off.result.fetch).startsWith('ERR') && !off.frames.some((url: string) => url.startsWith(`https://${PIC}/`)))
      check('the tab is still the page', (await activeTabInfo(chrome)).address === `${loopback}/embed?off`)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateways.rig.close()
      for (const closing of [server, control]) await new Promise<void>((resolve) => { closing.close(() => { resolve() }); closing.closeAllConnections() })
    }
  })
}

it('loads the content of a page from a gateway address as the name, readable across origins', async () => {
  await scenario('eth-gateway-embedded', false)
}, TEST_TIMEOUT_MS)

it('does the same for a web page on a public address', async () => {
  await scenario('eth-gateway-embedded-public', true)
}, TEST_TIMEOUT_MS)
