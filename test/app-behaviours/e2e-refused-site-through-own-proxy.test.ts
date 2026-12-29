// A site that refuses a tab's connection through the person's own proxy is named on the sheet as the site, not the tunnel. The SOCKS5 fixture stands in for a proxy that
// answers each connection with a reply code of its own: "connection refused" for a site that does not listen on 443, "host unreachable" for one it could not reach, and a rule
// of its own (reply 2) for a connection it would not make for anyone. A tab on that proxy opens each over https, where Chromium reports a tunnel that did not connect either way:
//   - connection refused: the sheet says the site refused it and that plain http may be the way in, and the tunnel is not blamed, nor a report offered;
//   - host unreachable: the sheet says the tunnel could not reach the site, with no report either;
//   - a reply that says nothing of the site: the sheet keeps the tunnel's words and the report, as for every other failure of the tunnel.
// A plain http page the proxy refuses is answered by Orivon's own page, which has a body to say it with: the same words under the same title, naming the site, and a reply that says
// nothing of the site keeps the page that says the tunnel did not carry it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-refused-site-through-own-proxy.test.ts
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { popoverShown, waitFor, waitForTab } from '../support/smoke-helpers.mjs'

/** A site that does not listen on 443, one the proxy could not reach, and one it would not connect to for anyone. */
const CLOSED = 'closed.example'
const FAR = 'far.example'
const BARRED = 'barred.example'
const REFUSED = 'The tunnel tried to reach this site, and the site refused the connection. If the site serves its pages over plain http, open the address with http:// in front.'
const OUT_OF_REACH = 'The tunnel could not reach this site. It may be down, or the address may have a typing mistake.'
const NOT_CARRIED = 'The tunnel did not carry this page, and nothing was sent outside it.'
/** What the page of a plain http load says when the proxy refused it: the sentence of the sheet without the way in over plain http, which that page has taken. */
const REFUSED_PLAIN = 'The tunnel tried to reach this site, and the site refused the connection.'
const SITE_TITLE = 'This site can\'t be reached'
const TUNNEL_TITLE = 'The tunnel did not carry this page'
const TUNNEL_SENTENCE = 'Nothing was sent outside it.'

describe('with the whole browser on the person\'s own SOCKS5 proxy, which answers a connection with a reply code of its own', () => {
  let app: ElectronApplication
  let chrome: Page
  let socks: Socks5Fixture

  beforeAll(async () => {
    socks = await startSocks5Fixture({ preferAuth: true, connectReplies: { [`${CLOSED}:443`]: 0x05, [`${FAR}:443`]: 0x04, [`${BARRED}:443`]: 0x02, [`${CLOSED}:80`]: 0x05, [`${FAR}:80`]: 0x04, [`${BARRED}:80`]: 0x02 } })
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
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  /** Opens `https://<host>/` in the tab and returns the sheet over it once it says `says`, whole. */
  async function sheetFor (host: string, says: string): Promise<string> {
    await clickAddressBarRetrying(chrome, `https://${host}/`)
    expect(await waitFor(async () => await popoverShown(app, 'overlay=load-error'), 60_000), `the sheet came up for ${host}`).toBe(true)
    let text = ''
    expect(await waitFor(async () => {
      const sheet = app.windows().find((window) => window.url().includes('overlay=load-error') && !window.isClosed())
      text = (await sheet?.locator('.load-error').innerText().catch(() => '')) ?? ''
      return text.includes(says)
    }, 30_000), `the sheet says what it should for ${host}: ${text}`).toBe(true)
    return text
  }

  it('[app:refused-site-through-own-proxy] a site the proxy says refused the connection is named on the sheet as the site that refused it, with the way in over plain http, and no report is offered', async () => {
    const text = await sheetFor(CLOSED, REFUSED)
    expect(text, 'Chromium named a tunnel that did not connect').toContain('ERR_TUNNEL_CONNECTION_FAILED')
    expect(text, 'the tunnel is not blamed').not.toContain('did not carry')
    expect(text, 'nothing here is Orivon\'s to report').not.toContain('Report this problem')
    expect(text, 'Try again is still there').toContain('Try again')
    const asked = socks.requests.filter((request) => request.destination === CLOSED)
    expect(asked.length, JSON.stringify(socks.requests)).toBeGreaterThan(0)
    expect(asked.every((request) => request.addressType === 'domain' && request.port === 443), 'the name itself reached the proxy, on 443').toBe(true)
  }, 4 * QA_TEST_TIMEOUT_MS)

  it('[app:refused-site-through-own-proxy] a site the proxy could not reach is named on the sheet as out of the tunnel\'s reach, and no report is offered', async () => {
    const text = await sheetFor(FAR, OUT_OF_REACH)
    expect(text).not.toContain('did not carry')
    expect(text).not.toContain('plain http')
    expect(text).not.toContain('Report this problem')
    expect(socks.requests.some((request) => request.destination === FAR)).toBe(true)
  }, 4 * QA_TEST_TIMEOUT_MS)

  it('[app:refused-site-through-own-proxy] a reply that says nothing of the site keeps the tunnel\'s own words, and the report', async () => {
    const text = await sheetFor(BARRED, NOT_CARRIED)
    expect(text).not.toContain('refused the connection')
    expect(text).toContain('Report this problem')
    expect(socks.requests.some((request) => request.destination === BARRED)).toBe(true)
  }, 4 * QA_TEST_TIMEOUT_MS)

  /** Opens `http://<host>/` in the tab and returns the text of the page Orivon answered with, once the tab is titled `title`. */
  async function pageFor (host: string, title: string): Promise<string> {
    const address = `http://${host}/`
    await clickAddressBarRetrying(chrome, address)
    expect((await waitForTab(chrome, { address, title }, 60_000)).ok, `the tab for ${host} is titled "${title}"`).toBe(true)
    const page = app.windows().find((window) => window.url() === address && !window.isClosed())
    return (await page?.locator('body').innerText()) ?? ''
  }

  it('[app:refused-site-through-own-proxy] a plain http page the proxy says the site refused is Orivon\'s own page naming the site, and the tunnel is not blamed', async () => {
    const text = await pageFor(CLOSED, SITE_TITLE)
    expect(text).toContain(REFUSED_PLAIN)
    expect(text, 'the page is already over plain http').not.toContain('http:// in front')
    expect(text, 'the tunnel is not blamed').not.toContain('did not carry')
    const asked = socks.requests.filter((request) => request.destination === CLOSED && request.port === 80)
    expect(asked.length, JSON.stringify(socks.requests)).toBeGreaterThan(0)
    expect(asked.every((request) => request.addressType === 'domain'), 'the name itself reached the proxy, on 80').toBe(true)
  }, 4 * QA_TEST_TIMEOUT_MS)

  it('[app:refused-site-through-own-proxy] a plain http page the proxy could not reach the site for says the tunnel could not reach it', async () => {
    const text = await pageFor(FAR, SITE_TITLE)
    expect(text).toContain(OUT_OF_REACH)
    expect(text).not.toContain('did not carry')
    expect(socks.requests.some((request) => request.destination === FAR && request.port === 80)).toBe(true)
  }, 4 * QA_TEST_TIMEOUT_MS)

  it('[app:refused-site-through-own-proxy] a plain http page for a reply that says nothing of the site keeps the page that says the tunnel did not carry it', async () => {
    const text = await pageFor(BARRED, TUNNEL_TITLE)
    expect(text).toContain(TUNNEL_SENTENCE)
    expect(text).not.toContain('refused the connection')
    expect(socks.requests.some((request) => request.destination === BARRED && request.port === 80)).toBe(true)
  }, 4 * QA_TEST_TIMEOUT_MS)
})
