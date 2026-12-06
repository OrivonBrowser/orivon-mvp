// A .eth name whose content.https or content.http record names a web server loads from it under the name's own origin. The
// verifier host fetches each file with a GET of its own, so nothing else of the page's reaches the server (no POST, no protocol
// switch, no cookie, either way), and what the page is wears what is known of it:
//   - content.https alone: Website Level 1, the Web2 mark, the site info naming the server and the record, and no service worker
//     from it (the verifier answers a worker's script from an unchecked server with a 403);
//   - content.https with a content.ddoc anchor: Level 2, a tampered file refused;
//   - content.http alone: not loaded in the default order, and the server is not even asked; loaded with the HTTP row On, wearing
//     the red Unprotected mark in the address bar and on the Web3 Score card's Level 1 row alone;
//   - content.http alone, whose page links an app manifest: a website, never installed, since a bundle that crossed the network in
//     clear text could have been swapped by anyone on the path.
// The servers are on loopback; a test build lets a record name them, and Chromium is told to trust the TLS one's key.
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER, ROW_WORDS, encodeLoadOrder, setMode } from '../../src/protocols/resolution/load-order.js'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, evaluateRetrying, findChrome, findViewShowing, HERMETIC_RESOLVER, popoverShown, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, readShield, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { selfSigned } from '../support/self-signed.js'
import { questionGone } from '../support/question-support.js'
import { pinPath, savedGrants, withDeclaredTree } from './first-visit-support.js'
import { ddocSite, readSiteInfo, startRecordServer } from './record-server-support.js'
import type { RecordServer } from './record-server-support.js'

const LOAD_TIMEOUT_MS = 60_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 24 + APP_CLOSE_RACE_MS * 2 + LOAD_TIMEOUT_MS * 6
const DANGER_RED = 'rgb(220, 38, 38)'

const page = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>`

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Probe {
  readonly post: number
  readonly data: string
  readonly cookie: string
  readonly socket: string[]
}

/** What the page can do to its own name: a cookie of its own, a POST, a JSON GET and a WebSocket, each answered or refused. */
async function probe (view: Page): Promise<Probe> {
  return await evaluateRetrying(view, async () => {
    document.cookie = 'mine=1; path=/'
    const post = await fetch('/submit', { method: 'POST', body: 'x' })
    const data = await (await fetch('/data.json')).text()
    const socket = await new Promise<string[]>((resolve) => {
      const events: string[] = []
      const opened = new WebSocket(`wss://${location.host}/live`)
      opened.onopen = () => { events.push('open') }
      opened.onerror = () => { events.push('error') }
      opened.onclose = () => { events.push('close'); resolve(events) }
      setTimeout(() => { events.push('timeout'); resolve(events) }, 8_000)
    })
    return { post: post.status, data, cookie: document.cookie, socket }
  }, 30_000) as Probe
}

/** The status and text of a GET the page makes to its own name. */
async function fetched (view: Page, path: string): Promise<{ status: number, text: string }> {
  return await view.evaluate(async (target: string) => {
    const response = await fetch(target, { cache: 'no-store' })
    return { status: response.status, text: await response.text() }
  }, path)
}

it('[app:eth-name-https-record-is-static] loads a .eth name from the server its record names, and relays nothing of the page to it', async () => {
  await runPhase('eth-https-record', async (check) => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-record-tls-'))
    const tls = selfSigned(dir, ['127.0.0.1'])
    const site: RecordServer = await startRecordServer({ files: { '/': page('record home'), '/data.json': { body: '{"n":1}', type: 'application/json' }, '/sw.js': { body: 'self.addEventListener("fetch", () => {})', type: 'text/javascript' } }, tls, cookie: 'sid=server; Path=/' })
    const ddoc = await ddocSite({ '/index.html': page('ddoc home'), '/app.js': 'window.ok = true', '/tampered.js': 'window.ok = true' })
    const anchored: RecordServer = await startRecordServer({ files: { ...ddoc.files, '/': page('ddoc home'), '/tampered.js': 'evil()' }, tls })
    const plain: RecordServer = await startRecordServer({ files: { '/': page('plain home') } })
    const bundle = await withDeclaredTree({
      'index.html': '<!doctype html><meta charset="utf-8"><title>manifest home</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>manifest home<script src="app.js"></script></body>',
      'app.js': 'document.body.dataset.app = "ran"',
      '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: 'plain.http.app', name: 'Plain HTTP app', version: '1.0.0', entry: 'index.html', assets: ['app.js'], capabilities: { fs: { quotaBytes: 1_048_576 } } })
    })
    const manifested: RecordServer = await startRecordServer({ files: { '/': bundle['index.html']!, ...Object.fromEntries(Object.entries(bundle).map(([path, body]) => [`/${path}`, body])) } })
    const fixtures = JSON.stringify({
      'server.eth': { 'content.https': site.url },
      'ddoc.eth': { 'content.https': anchored.url, 'content.ddoc': ddoc.bundleHash },
      'plain.eth': { 'content.http': plain.url },
      'manifest.eth': { 'content.http': manifested.url },
      'ask.eth': { 'content.https': 'https://site.example/' }
    })
    const launch = async (order?: string): Promise<{ app: ElectronApplication, chrome: Page }> => {
      const app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER, `--ignore-certificate-errors-spki-list=${tls.spki}`],
        ...(order === undefined ? {} : { seedProfile: async (profile: string) => { await writeFile(join(profile, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.loadOrder': order } })) } }),
        env: { ORIVON_TEST_ETH_FIXTURES: fixtures, ORIVON_TEST_RECORD_URLS_ON_LOOPBACK: '1' }
      })
      await waitFor(async () => await shellWindowCount(app) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)
      return { app, chrome }
    }
    const open = async (chrome: Page, name: string, title: string): Promise<boolean> => {
      await clickAddressBarRetrying(chrome, name)
      return (await waitForTab(chrome, { title }, LOAD_TIMEOUT_MS)).ok
    }
    let running: ElectronApplication | undefined
    try {
      let started = await launch()
      running = started.app
      const shown = running

      check('server.eth loads from its content.https server over TLS', await open(started.chrome, 'server.eth', 'record home'))
      const view = findViewShowing(shown, started.chrome, 'https://server.eth/')
      if (view === undefined) throw new Error('no view shows https://server.eth/')
      check('the server was asked with a GET', site.requests.some((request) => request.method === 'GET' && request.path === '/'), JSON.stringify(site.requests))
      const shield = await readShield(started.chrome)
      check(`the page is Website Level 1 with the Web2 mark (${JSON.stringify(shield)})`, shield.level === '1' && shield.mark === 'Web2')
      const info = await readSiteInfo(shown, started.chrome)
      check(`the site info names the server and the record (${info.slice(0, 300).replaceAll('\n', ' | ')})`, info.includes(new URL(site.url).host) && info.includes('content.https'))

      const seen = await probe(view)
      check(`a POST from the page to its own name is a 405 (${String(seen.post)})`, seen.post === 405)
      check(`a GET of a file of the site is served (${seen.data})`, seen.data === '{"n":1}')
      check(`a WebSocket to the name never opens (${seen.socket.join(',')})`, !seen.socket.includes('open') && seen.socket.includes('close'))
      check(`the server's cookie never reaches the page, the page's own stays (${seen.cookie})`, seen.cookie.includes('mine=1') && !seen.cookie.includes('sid='))
      check('no POST reached the server', site.requests.every((request) => request.method === 'GET'), JSON.stringify(site.requests.map((request) => request.method)))
      check('the WebSocket request never reached the server', site.requests.every((request) => request.path !== '/live'), JSON.stringify(site.requests.map((request) => request.path)))
      check('no request carried an Upgrade header', site.requests.every((request) => !request.upgrade && request.headers['upgrade'] === undefined))
      check('no request carried a Cookie, Origin or Referer header', site.requests.every((request) => request.headers['cookie'] === undefined && request.headers['origin'] === undefined && request.headers['referer'] === undefined), JSON.stringify(site.requests.map((request) => request.headers)))

      // Bytes no check covered cannot become a worker that outlives the load and answers later ones.
      const worker = await view.evaluate(async () => {
        try {
          await navigator.serviceWorker.register('/sw.js')
          return 'registered'
        } catch (error) {
          return String(error)
        }
      })
      check(`a service worker script from the unchecked server is refused (${worker})`, worker !== 'registered')
      check('and no worker is registered for the name', await view.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length) === 0)

      // A hash tree anchored in content.ddoc: Level 2, and a file that is not the one the tree names is refused.
      check('ddoc.eth loads from its server', await open(started.chrome, 'ddoc.eth', 'ddoc home'))
      const anchoredView = findViewShowing(shown, started.chrome, 'https://ddoc.eth/')
      if (anchoredView === undefined) throw new Error('no view shows https://ddoc.eth/')
      const level2 = await readShield(started.chrome)
      check(`the checked page is Website Level 2, marked Web? until a provider scores it (${JSON.stringify(level2)})`, level2.level === '2' && level2.mark === 'Web?')
      const good = await fetched(anchoredView, '/app.js')
      check(`a file the tree names is served (${String(good.status)})`, good.status === 200 && good.text === 'window.ok = true')
      const bad = await fetched(anchoredView, '/tampered.js')
      check(`a file the server changed is refused with a 502 (${String(bad.status)}) and its bytes never reach the page`, bad.status === 502 && !bad.text.includes('evil'))

      // The default order leaves the HTTP row Off: the name does not load and its server is not asked.
      check('plain.eth, with only a content.http record, ends in the page for a kind of site that cannot be loaded', await open(started.chrome, 'plain.eth', 'This kind of site is not supported'))
      check(`and the plain server was not asked (${JSON.stringify(plain.requests)})`, plain.requests.length === 0)
      await closeElectronApp(shown)
      running = undefined

      // With the HTTP row On the same name loads, wearing the red Unprotected mark everywhere it is shown; with the HTTPS row set to Ask a name stops at an offer.
      started = await launch(encodeLoadOrder(setMode(setMode(DEFAULT_LOAD_ORDER, 'http', 'on'), 'https', 'ask')))
      running = started.app
      const unprotected = running
      check('plain.eth loads over plain http with the HTTP row On', await open(started.chrome, 'plain.eth', 'plain home'))
      const mark = await readShield(started.chrome)
      check(`the address bar wears the Unprotected mark (${JSON.stringify(mark)})`, mark.level === '1' && mark.mark === 'Unprotected')
      const style = await started.chrome.evaluate(() => {
        const el = document.querySelector<HTMLElement>('#web3-mark')
        return el === null ? undefined : { background: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color, mark: el.getAttribute('data-mark') }
      })
      check(`the mark is the danger red with white ink (${JSON.stringify(style)})`, style?.mark === 'Unprotected' && style.background === DANGER_RED && style.color === 'rgb(255, 255, 255)')
      const httpInfo = await readSiteInfo(unprotected, started.chrome)
      check(`the site info says it is unprotected and names the record (${httpInfo.slice(0, 300).replaceAll('\n', ' | ')})`, httpInfo.includes('unprotected') && httpInfo.includes('content.http'))

      await started.chrome.click('#web3-mark')
      const cardUp = await waitFor(async () => await popoverShown(unprotected, 'overlay=web3-score'), 5_000)
      const card = unprotected.windows().find((w) => w.url().includes('overlay=web3-score') && !w.isClosed())
      if (!cardUp || card === undefined) throw new Error('the Web3 Score card did not open from the mark')
      await card.waitForSelector('.ws-level.ws-here')
      const rows = await card.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('.ws-level'), (row) => ({
        level: row.dataset['level'] ?? '',
        mark: row.querySelector('.web3-mark')?.getAttribute('data-mark') ?? '',
        here: row.classList.contains('ws-here')
      })))
      const levelOne = rows.find((row) => row.level === '1')
      const others = rows.filter((row) => row.level !== '1')
      check(`the card marks Level 1 as this site, with the red Unprotected mark (${JSON.stringify(rows)})`, rows.length === 4 && levelOne?.here === true && levelOne.mark === 'Unprotected')
      check('and the other levels keep the marks they have', others.length === 3 && others.every((row) => !row.here && row.mark !== '' && row.mark !== 'Unprotected'))
      check('every request to the plain server was a GET with no Upgrade or Cookie', plain.requests.length > 0 && plain.requests.every((request) => request.method === 'GET' && !request.upgrade && request.headers['cookie'] === undefined), JSON.stringify(plain.requests.map((request) => request.method)))

      check('ask.eth, whose HTTPS row is set to Ask, stops at the error page', await open(started.chrome, 'ask.eth', 'Cannot check this site right now'))
      const offerView = findViewShowing(unprotected, started.chrome, 'https://ask.eth/')
      if (offerView === undefined) throw new Error('no view shows the offer for ask.eth')
      const offered = await offerView.locator('#load-through-https').textContent({ timeout: 10_000 }).catch(() => null)
      const offerText = await evaluateRetrying(offerView, () => document.body.innerText)
      check(`it offers "${ROW_WORDS['https'].offer}" and names the server (${String(offered)}; ${offerText.slice(0, 300).replaceAll('\n', ' | ')})`, offered === ROW_WORDS['https'].offer && offerText.includes('site.example'))

      // A page over plain HTTP that links a manifest and a hash tree of its own is still only a website: it is never installed or pinned, and the person is never asked to.
      check('manifest.eth, whose plain-HTTP page links an app manifest, loads as a website', await open(started.chrome, 'manifest.eth', 'manifest home'))
      await delay(ABSENCE_SETTLE_MS * 2)
      const userData = await unprotected.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
      check('no install question is asked', await questionGone(unprotected))
      check('nothing is pinned for it', !existsSync(pinPath(userData, 'https://manifest.eth')))
      check('and no grant is saved', savedGrants(userData, 'https://manifest.eth').length === 0)
    } finally {
      if (running !== undefined) await closeElectronApp(running)
      await Promise.all([site.close(), anchored.close(), plain.close(), manifested.close()])
      rmSync(dir, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
