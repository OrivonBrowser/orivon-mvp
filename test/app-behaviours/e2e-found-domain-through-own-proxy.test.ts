// A domain is found by what a tab on the person's own proxy opens. The SOCKS5 fixture stands in for a proxy that resolves names no DNS can: it maps `site.tunnelled` to a page
// on loopback and refuses every other name it was not told. With the whole browser on that proxy, a tab that opens `http://site.tunnelled/` loads, the name reaching the
// proxy unresolved, and `.tunnelled` is recorded for the proxy: it is a group of the name router's table on the engine path and the file the profile keeps lists it.
// Discovery only watches, so what is found is what a site answered:
//   - a name under a domain the root zone holds loads and records nothing, and so does a picture or a frame under a domain no DNS holds (only the page itself counts);
//   - a name the proxy did not know is answered by Orivon's own page, which says the tunnel could not reach the site and names no tunnel failure; it is an HTTP answer too and
//     records nothing;
//   - once found, the domain opens through the proxy and by no other route: with the whole browser taken off the proxy the same address is refused before anything looks it up;
//   - a tab on no proxy opens the same kind of name, fails on the computer's DNS as any name does, asks the proxy nothing and records nothing, and so does a name the
//     computer's DNS does answer (the launch maps it, as a resolver would): only a tab that goes through the proxy finds a domain for it.
//   - a name typed with no scheme under a domain not found yet opens over http on the first visit, as no public certificate can cover a name outside the root zone, and
//     the domain is then found.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-found-domain-through-own-proxy.test.ts
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { foundDomainsList, foundDomainsOnDisk, foundDomainsSeamReady, foundTable } from '../support/found-domains-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { popoverShown, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { openSettings } from '../support/web3sites-kept-support.js'

/** The domain no DNS holds that the proxy resolves, and the name under it a tab opens. */
const DOMAIN = '.tunnelled'
const SITE = 'site.tunnelled'
const SITE_TITLE = 'resolved-by-the-proxy'
/** A name under a domain the root zone holds, which the proxy carries too. */
const ROOT_ZONE = 'page.example.com'
/** Names a page asks for as a picture and a frame, under domains no DNS holds. */
const PICTURE = 'picture.tunnelledpicture'
const FRAME = 'frame.tunnelledframe'
/** A name the proxy was not told, so it answers "host unreachable" to it. */
const UNKNOWN = 'other.tunnelled2'
const SITE_UNREACHABLE_TITLE = 'This site can\'t be reached'
const SITE_UNREACHABLE = 'The tunnel could not reach this site. It may be down, or the address may have a typing mistake.'
/** A name under a domain no DNS holds that the launch's resolver rules do answer, standing for a computer whose DNS knows it. */
const BY_DNS = 'answered.tunnelleddns'
/** The name typed with no scheme on the first visit to its domain, which the proxy resolves. */
const FIRST_VISIT = 'first.tunnelled'

const EMBEDDING = `<!doctype html><title>loading</title><body>
<img src="http://${PICTURE}/a.png"><iframe src="http://${FRAME}/"></iframe>
<script>let done = 0; const finished = () => { done += 1; if (done === 2) document.title = 'both-answered' }
document.querySelector('img').onload = finished; document.querySelector('img').onerror = finished; document.querySelector('iframe').onload = finished</script></body>`

let page: Server
let pageHosts: string[] = []

async function startPages (): Promise<number> {
  pageHosts = []
  page = createServer((request, response) => {
    const host = (request.headers.host ?? '').replace(/:\d+$/, '')
    pageHosts.push(host)
    if (host === ROOT_ZONE) response.writeHead(200, { 'content-type': 'text/html' }).end(EMBEDDING)
    else if (host === PICTURE) response.writeHead(200, { 'content-type': 'image/gif' }).end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'))
    else response.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>${host === SITE ? SITE_TITLE : host}</title><body>${host}</body>`)
  })
  await new Promise<void>((resolve) => { page.listen(0, '127.0.0.1', resolve) })
  return (page.address() as AddressInfo).port
}

const stopPages = async (): Promise<void> => {
  page?.closeAllConnections()
  await new Promise<void>((resolve) => { page?.close(() => { resolve() }) })
}

describe('with the whole browser on the person\'s own SOCKS5 proxy', () => {
  let app: ElectronApplication
  let chrome: Page
  let socks: Socks5Fixture
  let userData = ''

  beforeAll(async () => {
    const port = await startPages()
    const served = { host: '127.0.0.1', port }
    socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true, names: { [`${SITE}:80`]: served, [`${ROOT_ZONE}:80`]: served, [`${PICTURE}:80`]: served, [`${FRAME}:80`]: served } })
    const launched = await launchShell({
      seedProfile: async (userDataDir) => {
        userData = userDataDir
        writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 2, values: { 'network.tunnel.everywhere': true, 'network.route.kind': 'socks5', 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } }))
      }
    })
    app = launched.app
    chrome = launched.chrome
  }, 240_000)

  afterAll(async () => {
    await app?.close().catch(() => {})
    await socks?.close()
    await stopPages()
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  const found = async (): Promise<string[]> => (await foundDomainsList(app)).map((record) => record.domain)

  it('records nothing for a page under a domain the root zone holds, nor for a picture or a frame under one no DNS holds, though the proxy carried every one of them', async () => {
    expect(await waitFor(async () => await foundDomainsSeamReady(app))).toBe(true)
    await clickAddressBarRetrying(chrome, `http://${ROOT_ZONE}/`)
    expect((await waitForTab(chrome, { address: `http://${ROOT_ZONE}/`, title: 'both-answered' }, 60_000)).ok, 'the page loaded and its picture and frame answered').toBe(true)
    expect(socks.requests.map((request) => request.destination), 'the proxy carried the page, the picture and the frame').toEqual(expect.arrayContaining([ROOT_ZONE, PICTURE, FRAME]))
    expect(await found(), 'only the page itself is a name a tab opened').toEqual([])
  }, 4 * QA_TEST_TIMEOUT_MS)

  it('records nothing for the answer Orivon gives when the proxy did not know the name, which names the site and not the tunnel', async () => {
    await clickAddressBarRetrying(chrome, `http://${UNKNOWN}/`)
    expect((await waitForTab(chrome, { address: `http://${UNKNOWN}/`, title: SITE_UNREACHABLE_TITLE }, 60_000)).ok, 'the tab shows the page Orivon answered with').toBe(true)
    const shown = app.windows().find((window) => window.url() === `http://${UNKNOWN}/` && !window.isClosed())
    expect(await shown?.locator('body').innerText(), 'the proxy answered "host unreachable", so the page says the tunnel could not reach the site').toContain(SITE_UNREACHABLE)
    expect(await shown?.locator('body').innerText()).not.toContain('did not carry')
    expect(socks.requests.some((request) => request.destination === UNKNOWN), 'the proxy was asked, and refused').toBe(true)
    expect(await found(), 'an answer that says nothing of the name finds nothing').toEqual([])
  }, 4 * QA_TEST_TIMEOUT_MS)

  it('[app:found-domain-through-own-proxy] a name only the person\'s proxy resolves loads in a tab on it, unresolved here, and its top-level domain is recorded for the proxy', async () => {
    await clickAddressBarRetrying(chrome, `http://${SITE}/`)
    expect((await waitForTab(chrome, { address: `http://${SITE}/`, title: SITE_TITLE }, 60_000)).ok, 'the page loaded through the proxy').toBe(true)
    const asked = socks.requests.filter((request) => request.destination === SITE)
    expect(asked.length, JSON.stringify(socks.requests)).toBeGreaterThan(0)
    expect(asked.every((request) => request.addressType === 'domain' && request.port === 80), 'the name itself, on the port the address names').toBe(true)
    expect(await waitFor(async () => (await found()).length > 0), 'the domain was recorded').toBe(true)
    expect(await foundDomainsList(app)).toMatchObject([{ domain: DOMAIN, carrier: { kind: 'socks5', address: `127.0.0.1:${String(socks.port)}` }, state: 'on' }])
    const table = await foundTable(app, SITE, `other.${DOMAIN.slice(1)}`)
    expect(table.snapshot.engine, 'a group of the router\'s table, on the engine path').toContain(DOMAIN.slice(1))
    expect(table.paths).toEqual({ [SITE]: 'engine', [`other.${DOMAIN.slice(1)}`]: 'engine' })
    expect(foundDomainsOnDisk(userData), 'the profile keeps it').toEqual([DOMAIN])
  }, 4 * QA_TEST_TIMEOUT_MS)

  it('[app:found-domain-through-own-proxy] once found, the domain opens through the proxy and by no other route: a tab that is no longer on the proxy is refused before the name is looked up', async () => {
    const settings = await openSettings(app, chrome, '/tunnels')
    const answer = await settings.evaluate(async () => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('settings', { type: 'set', key: 'network.tunnel.everywhere', value: false }))
    expect(answer).toMatchObject({ ok: true })
    await settings.close()
    // The sessions follow the setting a moment later: a load that still goes through the proxy is tried again until the refusal shows.
    expect(await waitFor(async () => {
      await clickAddressBarRetrying(chrome, `http://${SITE}/`)
      return await waitFor(async () => await popoverShown(app, 'overlay=load-error'), 10_000)
    }, 90_000), 'the sheet over the tab appeared').toBe(true)
    const overlay = app.windows().find((window) => window.url().includes('overlay=load-error') && !window.isClosed())
    expect(await waitFor(async () => /\.tunnelled open through your proxy/.test((await overlay?.locator('.load-error').innerText().catch(() => '')) ?? ''), 15_000), 'the sheet says the proxy opens the domain').toBe(true)
    expect(await found(), 'the record is still the proxy\'s').toEqual([DOMAIN])
  }, 8 * QA_TEST_TIMEOUT_MS)
})

describe('with the whole browser on the person\'s own SOCKS5 proxy and nothing found yet', () => {
  let app: ElectronApplication
  let chrome: Page
  let socks: Socks5Fixture

  beforeAll(async () => {
    const port = await startPages()
    socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true, names: { [`${FIRST_VISIT}:80`]: { host: '127.0.0.1', port } } })
    const launched = await launchShell({
      seedProfile: async (userDataDir) => {
        writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 2, values: { 'network.tunnel.everywhere': true, 'network.route.kind': 'socks5', 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } }))
      }
    })
    app = launched.app
    chrome = launched.chrome
  }, 240_000)

  afterAll(async () => {
    await app?.close().catch(() => {})
    await socks?.close()
    await stopPages()
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it('[app:found-domain-address-typed-without-a-scheme] a name under a domain not found yet, typed with no scheme, opens over http on the first visit and loads through the proxy, and its domain is then found', async () => {
    expect(await waitFor(async () => await foundDomainsSeamReady(app))).toBe(true)
    expect((await foundDomainsList(app)).map((record) => record.domain), 'nothing is found before the first visit').toEqual([])
    await clickAddressBarRetrying(chrome, 'First.Tunnelled')
    expect((await waitForTab(chrome, { address: `http://${FIRST_VISIT}/`, title: FIRST_VISIT }, 60_000)).ok, 'the bare name opened as an http address and loaded').toBe(true)
    const asked = socks.requests.filter((request) => request.destination === FIRST_VISIT)
    expect(asked.length, JSON.stringify(socks.requests)).toBeGreaterThan(0)
    expect(asked.every((request) => request.addressType === 'domain' && request.port === 80), 'the name itself, on port 80 and never 443').toBe(true)
    expect(await waitFor(async () => (await foundDomainsList(app)).length > 0), 'the domain was recorded').toBe(true)
    expect((await foundDomainsList(app)).map((record) => record.domain)).toEqual([DOMAIN])
  }, 4 * QA_TEST_TIMEOUT_MS)
})

describe('with a proxy set and a tab that does not go through it', () => {
  let app: ElectronApplication
  let chrome: Page
  let socks: Socks5Fixture

  beforeAll(async () => {
    const port = await startPages()
    socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true, names: { [`${SITE}:80`]: { host: '127.0.0.1', port } } })
    const launched = await launchShell({
      args: [`--host-resolver-rules=MAP ${BY_DNS} 127.0.0.1:${String(port)}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`],
      seedProfile: async (userDataDir) => {
        writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 2, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } }))
      }
    })
    app = launched.app
    chrome = launched.chrome
  }, 240_000)

  afterAll(async () => {
    await app?.close().catch(() => {})
    await socks?.close()
    await stopPages()
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it('[app:found-domain-through-own-proxy] a tab with no proxy fails on the computer\'s DNS as it does for any name, asks the proxy nothing, and finds nothing', async () => {
    expect(await waitFor(async () => await foundDomainsSeamReady(app))).toBe(true)
    await clickAddressBarRetrying(chrome, `http://${SITE}/`)
    expect(await waitFor(async () => await popoverShown(app, 'overlay=load-error'), 60_000), 'the page failed to load').toBe(true)
    const sheet = app.windows().find((window) => window.url().includes('overlay=load-error') && !window.isClosed())
    expect(await waitFor(async () => ((await sheet?.locator('.load-error').innerText().catch(() => '')) ?? '').includes('No server answers to this name'), 15_000), 'the sheet says no server answers, as for any name').toBe(true)
    expect(socks.requests, 'the proxy was not asked').toEqual([])
    expect(pageHosts, 'nothing reached the page').toEqual([])
    expect((await foundDomainsList(app)).map((record) => record.domain)).toEqual([])
  }, 4 * QA_TEST_TIMEOUT_MS)

  it('[app:found-domain-through-own-proxy] a tab with no proxy that opens a name the computer\'s DNS answers loads it and finds nothing: only a tab on the proxy finds a domain', async () => {
    await clickAddressBarRetrying(chrome, `http://${BY_DNS}/`)
    expect((await waitForTab(chrome, { address: `http://${BY_DNS}/`, title: BY_DNS }, 60_000)).ok, 'the page loaded, the name resolved by the computer').toBe(true)
    expect(pageHosts, 'the page was asked for by the name').toContain(BY_DNS)
    expect(socks.requests, 'the proxy was not asked').toEqual([])
    expect((await foundDomainsList(app)).map((record) => record.domain), 'a domain DNS answers is nobody\'s to find').toEqual([])
  }, 4 * QA_TEST_TIMEOUT_MS)
})
