// A website whose page failed to load, then sent through the person's own proxy from the tunnel button, loads there: the
// tab moves to the proxy's profile and loads the address again, and the sheet that said it could not load is gone. A name
// under a domain found for the proxy is the case that needs it most: nothing opens one outside the proxy, so the first try
// always fails, and the sheet says which proxy opens it. The SOCKS5 fixture stands in for the proxy and maps the name to a
// page on loopback; the domain is in the profile's record when the browser starts, so its launch rules refuse the name's
// lookup as well, and the tab on the proxy still loads it, which is what makes them a second line and no part of the way in.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-tunnel-on-a-failed-page.test.ts
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { foundDomainsSeamReady, seedFoundDomains } from '../support/found-domains-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { popoverShown, waitFor, waitForTab } from '../support/smoke-helpers.mjs'

/** A name under the domain the proxy resolves, which exists nowhere but in the fixture. */
const NAME = 'orivon-example-failed-first-then-tunnelled.tunnelled'
const SITE = `http://${NAME}`
const TITLE = 'reached-after-the-tunnel'

let app: ElectronApplication
let chrome: Page
let socks: Socks5Fixture
let page: Server

beforeAll(async () => {
  page = createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>${TITLE}</title><body>${TITLE}</body>`) })
  await new Promise<void>((resolve) => { page.listen(0, '127.0.0.1', resolve) })
  const port = (page.address() as AddressInfo).port
  socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true, names: { [`${NAME}:80`]: { host: '127.0.0.1', port } } })
  const address = `127.0.0.1:${String(socks.port)}`
  const launched = await launchShell({
    seedProfile: async (userDataDir) => {
      // The proxy is set, and no site uses it yet; the domain was found for it before this start.
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 2, values: { 'network.route.proxy': address } }))
      seedFoundDomains(userDataDir, [{ domain: '.tunnelled', carrier: { kind: 'socks5', address } }])
    }
  })
  app = launched.app
  chrome = launched.chrome
  expect(await waitFor(async () => await foundDomainsSeamReady(app))).toBe(true)
}, 240_000)

afterAll(async () => {
  await app?.close().catch(() => {})
  await socks?.close()
  await new Promise<void>((resolve) => { page?.close(() => { resolve() }) })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const windowShowing = (part: string): Page | undefined => app.windows().find((w) => w.url().includes(part) && !w.isClosed())

const sheetShown = async (): Promise<boolean> => await popoverShown(app, 'overlay=load-error')

/** The words on the sheet over the tab; under load the sheet is shown before its words are filled in, so they are read until there are some. */
async function sheetText (): Promise<string> {
  let text = ''
  await waitFor(async () => {
    const overlay = windowShowing('overlay=load-error')
    text = (await overlay?.locator('.load-error').innerText().catch(() => '')) ?? ''
    return text !== ''
  }, 15_000)
  return text
}

it('[app:tunnel-on-a-failed-page] a page that failed to load, sent through the person\'s own proxy from the tunnel button, loads through it', async () => {
  const rules = await app.evaluate(({ app: electronApp }) => electronApp.commandLine.getSwitchValue('host-resolver-rules'))
  expect(rules, 'the launch refuses the lookup of every name under the domain the record held, with and without the root dot').toContain('MAP *.tunnelled ~NOTFOUND,MAP *.tunnelled. ~NOTFOUND')

  await clickAddressBarRetrying(chrome, `${SITE}/`)
  expect((await waitForTab(chrome, { address: `${SITE}/` }, 60_000)).ok, 'the tab shows the address').toBe(true)
  expect(await waitFor(sheetShown, 30_000), 'the page could not load outside a tunnel, and the sheet says so').toBe(true)
  expect(await sheetText(), 'the sheet says the proxy opens the domain and where to choose it').toMatch(/Names ending \.tunnelled open through your proxy, which this tab does not use\. Choose it from the tunnel button/)
  expect(socks.requests, 'nothing went to the proxy yet').toEqual([])

  await chrome.click('#tunnel-btn')
  expect(await waitFor(() => windowShowing('/site-info/') !== undefined)).toBe(true)
  const popover = windowShowing('/site-info/') as Page
  await popover.waitForSelector('#tunnel-switch-socks5')
  await popover.click('#tunnel-switch-socks5')
  // The first move into the proxy's profile is asked first.
  await popover.waitForSelector('#tunnel-notice-confirm')
  await popover.click('#tunnel-notice-confirm')

  expect((await waitForTab(chrome, { address: `${SITE}/`, title: TITLE }, 60_000)).ok, 'the page loaded through the proxy, with the launch rules in place').toBe(true)
  expect(socks.requests.some((request) => request.destination === NAME && request.addressType === 'domain'), JSON.stringify(socks.requests)).toBe(true)
  expect(await waitFor(async () => !(await sheetShown()), 15_000), 'the sheet that said it could not load is gone').toBe(true)
}, 4 * QA_TEST_TIMEOUT_MS)
