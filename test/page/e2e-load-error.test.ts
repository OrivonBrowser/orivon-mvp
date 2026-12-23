// A page that fails to load gets a sheet over its tab that says so: why, the address, the error's name and Try again.
// A server that comes back loads with nothing pressed, or on Try again; a form sent to a server that was down is not
// sent again; a page that loads, an HTTP error page with a body of its own and the tab's next navigation leave no
// sheet. A failure that may be Orivon's also offers Report this problem, which opens the report form at that failure;
// an ordinary unreachable web site is the site's problem and does not.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { clickAddressBarRetrying, waitForKeyboardAt } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit, type FixtureServer } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, popoverShown, waitFor, waitForTab } from '../support/smoke-helpers.mjs'

let server: FixtureServer

beforeAll(async () => {
  server = await startServer((req, res) => {
    if (req.url === '/gone') { html(res, '<!doctype html><title>Gone</title><h1>Not here</h1>', 404); return }
    if (req.url === '/cut') {
      // The connection ends before the body its Content-Length promises: the page has already shown what arrived.
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': '4096' })
      res.write('<!doctype html><title>Cut short</title><p>the start of the page</p>')
      setTimeout(() => { res.socket?.destroy() }, 300)
      return
    }
    html(res, '<!doctype html><title>Fine</title><p>fine</p>')
  })
})

afterAll(async () => {
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The newest sheet: a closed sheet's page stays listed, so the first match may be a dead one. */
const sheetPage = (app: ElectronApplication): Page | undefined => app.windows().filter((w) => w.url().includes('overlay=load-error') && !w.isClosed()).at(-1)
const sheetShown = async (app: ElectronApplication): Promise<boolean> => await popoverShown(app, 'overlay=load-error')
const sheetSays = async (app: ElectronApplication, name: string): Promise<boolean> =>
  await sheetShown(app) && await (sheetPage(app)?.locator('.load-error-name').textContent({ timeout: 1_000 }).catch(() => '') ?? '') === name

/** A loopback port nothing listens on, so a load of it is refused until a server takes it. */
async function closedPort (): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => { probe.listen(0, '127.0.0.1', resolve) })
  const { port } = probe.address() as AddressInfo
  await new Promise<void>((resolve) => { probe.close(() => { resolve() }) })
  return port
}

it('says a page failed to load and why, with Try again focused, and loads it once the server is back', async () => {
  const { app, chrome } = await launchShell()
  try {
    await clickAddressBarRetrying(chrome, 'http://unresolvable.invalid/')
    expect((await waitForTab(chrome, { address: 'http://unresolvable.invalid/' })).ok).toBe(true)
    expect(await waitFor(async () => await sheetSays(app, 'ERR_NAME_NOT_RESOLVED'))).toBe(true)
    const sheet = sheetPage(app) as Page
    expect(await sheet.locator('.sheet-title').textContent()).toBe('This site can\'t be reached')
    expect(await sheet.locator('.load-error-text').textContent()).toBe('No server answers to this name. Check the address for a typing mistake.')
    expect(await sheet.locator('.load-error-address').getAttribute('title')).toContain('unresolvable.invalid')
    expect(await sheet.locator('.load-error .btn').allTextContents()).toEqual(['Try again'])
    expect(await waitForKeyboardAt(app, 'overlay=load-error')).toBe(true)
    expect(await sheet.evaluate(() => document.activeElement?.textContent)).toBe('Try again')

    // A server that is down: refused, then up again, and Try again loads it.
    const port = await closedPort()
    const url = `http://127.0.0.1:${String(port)}/`
    await clickAddressBarRetrying(chrome, url)
    expect((await waitForTab(chrome, { address: url })).ok).toBe(true)
    expect(await waitFor(async () => await sheetSays(app, 'ERR_CONNECTION_REFUSED'))).toBe(true)
    expect(await sheetPage(app)?.locator('.load-error-text').textContent()).toBe('The server refused the connection.')
    expect(await sheetPage(app)?.locator('.load-error-note').textContent()).toBe('Orivon tries again by itself.')
    // Past the reloads made after 1 and 5 seconds, the next is half a minute away, so the press is what loads it.
    await delay(8_000)
    const late = createServer((_request, response) => { response.setHeader('content-type', 'text/html'); response.end('<!doctype html><title>Back up</title><p>up</p>') })
    await new Promise<void>((resolve) => { late.listen(port, '127.0.0.1', resolve) })
    try {
      await sheetPage(app)?.click('.load-error .btn')
      expect((await waitForTab(chrome, { address: url, title: 'Back up' })).ok).toBe(true)
      await delay(ABSENCE_SETTLE_MS)
      expect(await sheetShown(app)).toBe(false)
    } finally {
      late.closeAllConnections()
      await new Promise<void>((resolve) => { late.close(() => { resolve() }) })
    }
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

/** Listens on `port`, counting the requests, until closed. */
async function serveLate (port: number): Promise<{ requests: string[], close: () => Promise<void> }> {
  const requests: string[] = []
  const late = createServer((request, response) => {
    requests.push(`${request.method ?? ''} ${request.url ?? ''}`)
    response.setHeader('content-type', 'text/html')
    response.end('<!doctype html><title>Back up</title><p>up</p>')
  })
  await new Promise<void>((resolve) => { late.listen(port, '127.0.0.1', resolve) })
  return { requests, close: async () => { late.closeAllConnections(); await new Promise<void>((resolve) => { late.close(() => { resolve() }) }) } }
}

it('loads a refused page by itself once the server answers, with nothing pressed, and takes the sheet away', async () => {
  const { app, chrome } = await launchShell()
  try {
    const port = await closedPort()
    const url = `http://127.0.0.1:${String(port)}/`
    await clickAddressBarRetrying(chrome, url)
    expect(await waitFor(async () => await sheetSays(app, 'ERR_CONNECTION_REFUSED'))).toBe(true)
    const late = await serveLate(port)
    try {
      expect((await waitForTab(chrome, { address: url, title: 'Back up' })).ok).toBe(true)
      expect(await waitFor(async () => !await sheetShown(app))).toBe(true)
    } finally {
      await late.close()
    }
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('sends a form only once: a submission that was refused is not made again when the server answers', async () => {
  const { app, chrome } = await launchShell()
  try {
    const port = await closedPort()
    await visit(app, chrome, `${server.origin}/`)
    const page = app.windows().find((w) => w.url() === `${server.origin}/`) as Page
    await page.evaluate((action) => {
      const form = document.createElement('form')
      form.method = 'post'
      form.action = action
      document.body.append(form)
      form.submit()
    }, `http://127.0.0.1:${String(port)}/pay`)
    expect(await waitFor(async () => await sheetSays(app, 'ERR_CONNECTION_REFUSED'))).toBe(true)
    expect(await sheetPage(app)?.locator('.load-error-note').count()).toBe(0)
    const late = await serveLate(port)
    try {
      // The first two waits of a reload would have run out by now.
      await delay(8_000)
      expect(late.requests).toEqual([])
    } finally {
      await late.close()
    }
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('leaves no sheet on an HTTP error page, and takes it away when the tab goes somewhere else', async () => {
  const { app, chrome } = await launchShell()
  try {
    await visit(app, chrome, `${server.origin}/gone`)
    await delay(ABSENCE_SETTLE_MS)
    expect(await sheetShown(app)).toBe(false)

    await clickAddressBarRetrying(chrome, 'http://unresolvable.invalid/')
    expect(await waitFor(async () => await sheetSays(app, 'ERR_NAME_NOT_RESOLVED'))).toBe(true)
    await visit(app, chrome, `${server.origin}/`)
    await delay(ABSENCE_SETTLE_MS)
    expect(await sheetShown(app)).toBe(false)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

const reportForm = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().startsWith('orivon://report/problem/') && !w.isClosed())

it('offers Report this problem only for a failure that may be Orivon\'s, and opens the report form at that problem', async () => {
  const { app, chrome } = await launchShell()
  try {
    // An ordinary unreachable web site is the site's problem: Try again alone.
    await clickAddressBarRetrying(chrome, 'https://unresolvable.invalid/')
    expect(await waitFor(async () => await sheetSays(app, 'ERR_NAME_NOT_RESOLVED'))).toBe(true)
    expect(await sheetPage(app)?.locator('.load-error .btn').allTextContents()).toEqual(['Try again'])

    // A port Chromium refuses has no words in the sheet's table, so the sheet says only that something went wrong: Orivon may be at fault.
    await clickAddressBarRetrying(chrome, 'http://127.0.0.1:1/')
    expect(await waitFor(async () => await sheetSays(app, 'ERR_UNSAFE_PORT'))).toBe(true)
    const sheet = sheetPage(app) as Page
    expect(await sheet.locator('.sheet-title').textContent()).toBe('This page couldn\'t be loaded')
    expect(await sheet.locator('.load-error .btn').allTextContents()).toEqual(['Report this problem', 'Try again'])
    expect(await waitForKeyboardAt(app, 'overlay=load-error')).toBe(true)
    expect(await sheet.evaluate(() => document.activeElement?.textContent)).toBe('Try again')

    await sheet.click('.load-error .btn:has-text("Report this problem")')
    expect(await waitFor(() => reportForm(app) !== undefined)).toBe(true)
    const form = reportForm(app) as Page
    await form.waitForSelector('#report-what')
    const id = form.url().replace('orivon://report/problem/', '')
    expect(id).toMatch(/^[0-9a-f]{16}$/)
    // The page fills the field once it has read the problems, which is after the form is drawn.
    let chosen = ''
    await waitFor(async () => { chosen = await form.inputValue('#report-crash'); return chosen !== '' })
    expect(chosen).toBe(id)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('leaves no sheet over a page that showed before its connection ended short of the body', async () => {
  const { app, chrome } = await launchShell()
  try {
    const url = `${server.origin}/cut`
    await clickAddressBarRetrying(chrome, url)
    expect((await waitForTab(chrome, { address: url, title: 'Cut short' })).ok).toBe(true)
    // The connection ends 300 ms after the page shows; the sheet would follow it at once.
    await delay(300 + ABSENCE_SETTLE_MS)
    expect(await sheetShown(app)).toBe(false)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
