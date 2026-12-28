// The names pages find coins under change while a tab is open: a Crypto with a door of its own is installed from its site. The tab keeps the page it shows, also when the person then opens an
// address that never commits (the site answers 204), and the next page of the same tab has the new name before its first script runs, in the same view. A window the page opens, blank or at an
// address, has the names as well, and so does the page after a reload.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-page-door-open-tab.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { stubNativeDialogs } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../support/smoke-helpers.mjs'
import { installNostrCrypto } from './nostr-crypto-support.js'
import { launchAccountRig } from './third-party-account-support.js'
import type { AccountRun } from './third-party-account-support.js'

/** The first script of every page here: what it finds of the fixture's own door, and of the name the browser's Crypto of Nostr declares. */
const FIRST = 'window.__first = { added: typeof window.TestProviders?.CoinProvider?.request, nostr: typeof window.nostr?.signEvent }'
/** A press opens a window. The blank one is read in the same task: its opener is the first script that could look. */
const OPENERS = `<button id="blank" onclick="const blank = window.open('about:blank', 'blank', 'width=300,height=200'); window.__blank = typeof blank.TestProviders?.CoinProvider?.request; blank.close()">Blank</button>
  <button id="popup" onclick="window.open('/popup', 'popup', 'width=300,height=200')">Popup</button>`
const page = (title: string): string => `<!doctype html><title>${title}</title><script>${FIRST}</script><body>${OPENERS}</body>`

let run: AccountRun
let server: Server
let origin = ''
let nothings = 0

beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === '/nothing') { nothings += 1; response.writeHead(204).end(); return }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page(request.url ?? ''))
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
  run = await launchAccountRig({ nostrCrypto: 'door', noBuildAccount: true })
  await stubNativeDialogs(run.app)
}, 180_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  server?.closeAllConnections()
  server?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const first = async (view: Page): Promise<unknown> => await view.evaluate(() => (window as unknown as { __first: unknown }).__first)

/** The web contents that shows `url`, by id: another one is another view. */
const contentsAt = async (url: string): Promise<number[]> => await run.app.evaluate(({ webContents }, at) => webContents.getAllWebContents().filter((each) => !each.isDestroyed() && each.getURL() === at).map((each) => each.id), url)

it('[app:page-door-open-tab] keeps the page of an open tab when a Crypto adds a name, and gives the name to the next page of that tab before its first script', async () => {
  const view = await visit(run.app, run.chrome, `${origin}/start`)
  expect(await first(view)).toEqual({ added: 'undefined', nostr: 'function' })
  const [contents] = await contentsAt(`${origin}/start`)
  await view.evaluate(() => { (window as unknown as { __kept: string }).__kept = 'typed by the person' })

  await installNostrCrypto(run.app, run.chrome)
  await clickAddressBarRetrying(run.chrome, `${origin}/nothing`)
  expect(await waitFor(() => nothings > 0), 'the address that never commits was asked for').toBe(true)
  await delay(ABSENCE_SETTLE_MS)
  expect(await contentsAt(`${origin}/start`), 'the tab shows the page it had, in the view it had').toEqual([contents])
  expect(await view.evaluate(() => (window as unknown as { __kept?: string }).__kept), 'the page was not loaded again').toBe('typed by the person')

  const next = await visit(run.app, run.chrome, `${origin}/next`)
  expect(await first(next)).toEqual({ added: 'function', nostr: 'function' })
  expect(await contentsAt(`${origin}/next`), 'the same view shows it').toEqual([contents])
  await next.reload()
  expect(await first(next)).toEqual({ added: 'function', nostr: 'function' })
}, QA_TEST_TIMEOUT_MS)

it('[app:page-door-open-tab] gives the names to a window the page opens, blank or at an address', async () => {
  const view = await visit(run.app, run.chrome, `${origin}/opener`)
  await view.click('#blank')
  expect(await view.evaluate(() => (window as unknown as { __blank?: string }).__blank)).toBe('function')

  await view.click('#popup')
  let popup: Page | undefined
  expect(await waitFor(() => { popup = run.app.windows().find((each) => each.url() === `${origin}/popup`); return popup !== undefined }), 'the window opened').toBe(true)
  await (popup as Page).waitForLoadState('load')
  expect(await first(popup as Page)).toEqual({ added: 'function', nostr: 'function' })
}, QA_TEST_TIMEOUT_MS)
