// An app that holds a `tcp.listen` grant may load media from its own loopback port and no other (ADR-0069). That rule is about what
// its page loads, never about where its tab goes: from an app that listens, every way to another page on this computer opens it, and
// what the app's page loads from a port it does not hold is refused as before.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-listener-tab-moves-on.test.ts
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { appManifest, grantApp } from './app-behaviour-support.js'
import { serveApp } from '../node-runtime/pinned-app.js'
import { clickAddressBarRetrying, closeElectronApp } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { popoverShown, waitFor, waitForTab } from '../support/smoke-helpers.mjs'

/** An app of a name, served from its pin in a partition of its own. */
const NAMED = 'https://listener-moves-on.orivon.test'
/** What the apps' listen grants name. Nothing listens there: the grant alone is what the rule reads. */
const LISTEN = '8947'

const servers: Server[] = []
let first = ''
let second = ''
let plain = ''
let plainPictures = 0

const page = (title: string): string => `<!doctype html><title>${title}</title><body>${title}</body>`

/** A site on a loopback port of its own: `/go?<address>` sends the tab on to that address. */
async function site (title: string, onPicture: () => void = () => {}): Promise<string> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://site')
    if (url.pathname === '/go') { response.writeHead(302, { location: decodeURIComponent(url.search.slice(1)) }).end(); return }
    if (url.pathname === '/picture.svg') {
      onPicture()
      response.writeHead(200, { 'content-type': 'image/svg+xml' }).end('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>')
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(page(title))
  })
  servers.push(server)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
}

beforeAll(async () => {
  first = await site('first')
  second = await site('second')
  plain = await site('plain', () => { plainPictures += 1 })
})

afterAll(async () => {
  for (const server of servers) { server.close(); server.closeAllConnections() }
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** What the tab in front shows once it is at `address`: the page's title, or the name of the error on the sheet over it. */
async function shown (app: ElectronApplication, chrome: Page, address: string, title: string): Promise<string> {
  let error = ''
  await waitFor(async () => {
    if ((await waitForTab(chrome, { address, title }, 100)).ok) return true
    if (!await popoverShown(app, 'overlay=load-error')) return false
    const sheet = app.windows().filter((window) => window.url().includes('overlay=load-error') && !window.isClosed()).at(-1)
    error = await sheet?.locator('.load-error-name').textContent({ timeout: 1_000 }).catch(() => '') ?? ''
    return error !== ''
  })
  const { ok, info } = await waitForTab(chrome, { address, title }, 1_000)
  return ok ? title : error === '' ? `neither: ${JSON.stringify(info)}` : error
}

it('[app:listening-app-tab-goes-on-to-loopback-pages] a tab that shows an app that listens opens another page on this computer however it gets there, and the app still loads nothing from a port it does not hold', async () => {
  const { app, chrome } = await launchShell()
  try {
    const listens = appManifest('moves-on', { net: { tcp: { listen: { local: [LISTEN] } } } })
    for (const origin of [first, second]) await grantApp(app, origin, listens, [{ capability: 'tcp.listen.local', patterns: [LISTEN] }])
    expect(await serveApp(app, NAMED, listens, 'tcp.listen.local', { '/index.html': new TextEncoder().encode(page('named')) }, [LISTEN])).toEqual({ granted: true, registered: true })

    const goesOn = (address: string) => async (view: Page): Promise<void> => { await view.evaluate((to) => { location.assign(to) }, address) }
    const link = (address: string) => async (view: Page): Promise<void> => {
      await view.evaluate((to) => { const a = document.createElement('a'); a.href = to; a.textContent = 'a link'; document.body.append(a) }, address)
      await view.click('a', { noWaitAfter: true })
    }
    const type = (address: string) => async (): Promise<void> => { await clickAddressBarRetrying(chrome, address) }
    const ways: ReadonlyArray<readonly [name: string, from: string, go: (view: Page) => Promise<void>, to: string, title: string]> = [
      ['typed', first, type(`${second}/`), `${second}/`, 'second'],
      ['a link', first, link(`${second}/`), `${second}/`, 'second'],
      ['a script', first, goesOn(`${second}/`), `${second}/`, 'second'],
      ['a redirect', first, goesOn(`${first}/go?${encodeURIComponent(`${second}/`)}`), `${second}/`, 'second'],
      ['a new window', first, async (view) => { await view.evaluate((to) => { window.open(to) }, `${second}/`) }, `${second}/`, 'second'],
      ['typed, to a page that is no app', first, type(`${plain}/`), `${plain}/`, 'plain'],
      ['a link, to a page that is no app', first, link(`${plain}/`), `${plain}/`, 'plain'],
      ['typed, from an app of a name', NAMED, type(`${second}/`), `${second}/`, 'second'],
      ['a link, from an app of a name', NAMED, link(`${second}/`), `${second}/`, 'second'],
      ['a link, from an app of a name to a page that is no app', NAMED, link(`${plain}/`), `${plain}/`, 'plain']
    ]
    const seen: Record<string, string> = {}
    // Each way in a tab of its own, at an address of its own, so that the page driven is the one in front.
    for (const [index, [name, from, go, to, title]] of ways.entries()) {
      await chrome.click('#new-tab')
      const view = await visit(app, chrome, `${from}/?${String(index)}`)
      await go(view)
      seen[name] = await shown(app, chrome, to, title)
    }

    await chrome.click('#new-tab')
    await visit(app, chrome, `${first}/`)
    await clickAddressBarRetrying(chrome, `${second}/`)
    seen['there'] = await shown(app, chrome, `${second}/`, 'second')
    await clickAddressBarRetrying(chrome, `${first}/`)
    seen['typed again, back to the first'] = await shown(app, chrome, `${first}/`, 'first')
    await chrome.click('#back')
    seen['Back'] = await shown(app, chrome, `${second}/`, 'second')
    await chrome.click('#forward')
    seen['Forward'] = await shown(app, chrome, `${first}/`, 'first')
    await chrome.click('#reload')
    seen['Reload'] = await shown(app, chrome, `${first}/`, 'first')
    expect(seen).toEqual({
      ...Object.fromEntries(ways.map(([name, , , , title]) => [name, title])),
      there: 'second', 'typed again, back to the first': 'first', Back: 'second', Forward: 'first', Reload: 'first'
    })

    await chrome.click('#new-tab')
    const view = await visit(app, chrome, `${first}/?picture`)
    const picture = await view.evaluate(async (src) => await new Promise<string>((resolve) => {
      const image = new Image()
      image.onload = () => { resolve('loaded') }
      image.onerror = () => { resolve('error') }
      image.src = src
    }), `${plain}/picture.svg`)
    expect({ picture, plainPictures }, 'a picture from a port the app does not hold').toEqual({ picture: 'error', plainPictures: 0 })
  } finally {
    await closeElectronApp(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)
