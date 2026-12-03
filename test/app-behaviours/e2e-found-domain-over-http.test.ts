// A website under a domain found for the person's own proxy (`.tunnelled`, which the root zone does not hold) that the person sends through that proxy: the name
// reaches the SOCKS5 server unresolved, the only way a proxy that resolves its own names can carry it, and the page loads. The SOCKS5 fixture stands in for that
// proxy: it maps the name to a page on loopback and records what it was asked for. A name typed with no scheme opens over http, on port 80, even with "Always use
// secure connections" on: no public certificate can cover a name outside the root zone, and the https upgrade skips a name under a found domain.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-found-domain-over-http.test.ts
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { foundDomainsList, foundDomainsSeamReady, seedFoundDomains } from '../support/found-domains-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor, waitForTab } from '../support/smoke-helpers.mjs'

/** A name under the found domain that exists nowhere but in the fixture. */
const NAME = 'orivonexamplenamesentunresolvedtotheproxyxxxxxxxxxxxxxxxxx.tunnelled'
const SITE = `http://${NAME}`
/** A second name for the address typed with no scheme, so the proxy's record of it cannot come from the first test. */
const BARE_NAME = 'orivonexamplenametypedwithnoschemexxxxxxxxxxxxxxxxxxx.tunnelled'
const BARE_SITE = `http://${BARE_NAME}`
const TITLE = 'through-the-proxy'
const BARE_TITLE = 'typed-without-a-scheme'

let dir: string
let app: ElectronApplication
let chrome: Page
let socks: Socks5Fixture
let page: Server

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-found-domain-proxy-e2e-'))
  page = createServer((request, response) => {
    const title = request.headers.host?.startsWith(BARE_NAME) === true ? BARE_TITLE : TITLE
    response.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>${title}</title><body>${title}</body>`)
  })
  await new Promise<void>((resolve) => { page.listen(0, '127.0.0.1', resolve) })
  const port = (page.address() as AddressInfo).port
  socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true, names: { [`${NAME}:80`]: { host: '127.0.0.1', port }, [`${BARE_NAME}:80`]: { host: '127.0.0.1', port } } })
  const launched = await launchShell({
    seedProfile: async (userDataDir) => {
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 2, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}`, 'privacy.httpsOnly': true } }))
      seedFoundDomains(userDataDir, [{ domain: '.tunnelled', carrier: { kind: 'socks5', address: `127.0.0.1:${String(socks.port)}` } }])
      writeFileSync(join(userDataDir, 'routes.json'), JSON.stringify({ version: 1, profiles: 1, kinds: 1, origins: [SITE, BARE_SITE], via: { [SITE]: 'socks5', [BARE_SITE]: 'socks5' }, off: [], apart: [], apartProxy: [], apartDirect: [] }))
    }
  })
  app = launched.app
  chrome = launched.chrome
  expect(await waitFor(async () => await foundDomainsSeamReady(app))).toBe(true)
  expect((await foundDomainsList(app)).map((record) => record.domain)).toEqual(['.tunnelled'])
}, 240_000)

afterAll(async () => {
  await app?.close().catch(() => {})
  await socks?.close()
  await new Promise<void>((resolve) => { page?.close(() => { resolve() }) })
  rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:found-domain-site-through-own-proxy] a name under a domain found for the person\'s own proxy loads through it over http, even with secure connections only, its name reaching the SOCKS5 server unresolved', async () => {
  await clickAddressBarRetrying(chrome, `${SITE}/`)
  expect((await waitForTab(chrome, { address: `${SITE}/`, title: TITLE }, 60_000)).ok, 'the page loaded through the proxy').toBe(true)
  const asked = socks.requests.filter((request) => request.destination === NAME)
  expect(asked.length, JSON.stringify(socks.requests)).toBeGreaterThan(0)
  expect(asked.every((request) => request.addressType === 'domain' && request.port === 80), 'the name itself, on the port the address names').toBe(true)
  expect(socks.requests.every((request) => request.addressType === 'domain'), 'no address was resolved in its place').toBe(true)
}, 4 * QA_TEST_TIMEOUT_MS)

it('[app:found-domain-address-typed-without-a-scheme] a name under a found domain typed with no scheme opens over http on port 80 and loads through the person\'s own proxy', async () => {
  await clickAddressBarRetrying(chrome, BARE_NAME.toUpperCase())
  expect((await waitForTab(chrome, { address: `${BARE_SITE}/`, title: BARE_TITLE }, 60_000)).ok, 'the bare name opened as an http address and loaded').toBe(true)
  const asked = socks.requests.filter((request) => request.destination === BARE_NAME)
  expect(asked.length, JSON.stringify(socks.requests)).toBeGreaterThan(0)
  expect(asked.every((request) => request.addressType === 'domain' && request.port === 80), 'the name itself, on port 80 and never 443').toBe(true)
}, 4 * QA_TEST_TIMEOUT_MS)
