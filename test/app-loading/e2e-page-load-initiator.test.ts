// A page's own script can start a navigation and stop it before any request leaves, and Electron still reports the start.
// `notePageLoadsOf` tells that from a load of the person's by the frame that started it, so what it rests on is Electron's
// own answer: the page is named as the initiator for each way its script can start one, and no frame is named for a load
// that came from the browser. Its unit tests feed these events by hand; this reads them from a real window.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-loading/e2e-page-load-initiator.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'

interface Start { readonly url: string, readonly initiator: string | null }

let server: Server
let base: string

beforeAll(async () => {
  server = createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }).end(`<!doctype html><title>${request.url === '/typed' ? 'typed' : 'start'}</title><body>page</body>`)
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Records every main-frame start of a new document in the browser's tabs, as `notePageLoadsOf` sees them. */
async function recordStarts (app: ElectronApplication): Promise<void> {
  await app.evaluate(({ webContents }) => {
    const seen: Start[] = []
    ;(globalThis as unknown as { __starts: Start[] }).__starts = seen
    for (const contents of webContents.getAllWebContents()) {
      contents.on('did-start-navigation', (details) => {
        if (details.isMainFrame && !details.isSameDocument) seen.push({ url: details.url, initiator: details.initiator?.url ?? null })
      })
    }
  })
}

const startsOf = async (app: ElectronApplication, url: string): Promise<Start[]> =>
  await app.evaluate((_electron, wanted) => (globalThis as unknown as { __starts: Start[] }).__starts.filter((start) => start.url === wanted), url)

/** Waits for a start of `url` beyond the `before` there were, and gives that start. */
async function nextStart (app: ElectronApplication, url: string, before: number): Promise<Start> {
  expect(await waitFor(async () => (await startsOf(app, url)).length > before, 20_000), `a start of ${url} was reported`).toBe(true)
  return (await startsOf(app, url))[before] as Start
}

it('names the page for a navigation its own script started, stopped or not, and no frame for a load the browser started', async () => {
  const { app, chrome } = await launchShell({})
  try {
    const home = `${base}/`
    await clickAddressBarRetrying(chrome, home)
    expect((await waitForTab(chrome, { address: home, title: 'start' })).ok).toBe(true)
    await recordStarts(app)
    const page = findViewShowing(app, chrome, home) as Page

    await page.evaluate(() => { location.href = '/stopped'; window.stop() }).catch(() => {})
    expect(await nextStart(app, `${base}/stopped`, 0), 'an address the page set').toMatchObject({ initiator: home })

    const reloads = (await startsOf(app, home)).length
    await page.evaluate(() => { location.reload(); window.stop() }).catch(() => {})
    expect(await nextStart(app, home, reloads), 'a reload the page asked for').toMatchObject({ initiator: home })

    const typed = `${base}/typed`
    await clickAddressBarRetrying(chrome, typed)
    expect(await nextStart(app, typed, 0), 'an address typed in the bar').toMatchObject({ initiator: null })
    expect((await waitForTab(chrome, { address: typed, title: 'typed' })).ok).toBe(true)

    const reloadedTyped = (await startsOf(app, typed)).length
    await app.evaluate(({ webContents }, wanted) => { webContents.getAllWebContents().find((contents) => contents.getURL() === wanted)?.reload() }, typed)
    expect(await nextStart(app, typed, reloadedTyped), 'a reload from the browser').toMatchObject({ initiator: null })

    const back = (await startsOf(app, home)).length
    await app.evaluate(({ webContents }, wanted) => { webContents.getAllWebContents().find((contents) => contents.getURL() === wanted)?.navigationHistory.goBack() }, typed)
    expect(await nextStart(app, home, back), 'Back').toMatchObject({ initiator: null })
  } finally {
    await closeElectron(app)
  }
}, 2 * QA_TEST_TIMEOUT_MS)
