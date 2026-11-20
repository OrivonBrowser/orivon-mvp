// A site the person lets in as an app keeps what its first page wrote to sessionStorage, and the referrer that page had.
// The first visit shows the site as an ordinary page while it asks; the answer replaces that page with the same address in
// a view built for an app (src/main/shell/tab-view.ts, `did-navigate`). In a browser the tab's session storage and the
// page's referrer would be what they were, so a sign-in that keeps its challenge there, asks the person once and carries on
// finds both where it left them.
//
// RUN THIS WITH:
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/sites/e2e-site-let-in-keeps-its-page-state.test.ts
import { afterAll, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, mismatch, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { pageValue, withDeclaredTree } from '../web3/first-visit-support.js'

// The page reads what is there before it writes, so its title says what the page found and which page referred it.
const VISIT_SCRIPT = `
  const had = sessionStorage.getItem('challenge')
  if (had === null) sessionStorage.setItem('challenge', 'challenge-1')
  document.title = (had === null ? 'first:' : 'again:') + (had ?? '') + '|ref=' + document.referrer
`

const siteFiles = (): Record<string, string> => ({
  'index.html': '<!doctype html><meta charset="utf-8"><title>visit</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>Visit<script src="visit.js"></script></body>',
  'visit.js': VISIT_SCRIPT,
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: 'let.in.keeps.page.state', name: 'Let in fixture', version: '1.0.0', entry: 'index.html', assets: ['visit.js'], capabilities: { fs: { quotaBytes: 1_048_576 } } })
})

let websiteServer: Server | undefined

afterAll(async () => {
  if (websiteServer !== undefined) await new Promise<void>((resolve) => { (websiteServer as Server).close(() => { resolve() }) })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS + 180_000

it('[app:site-let-in-keeps-its-page-state] the page that replaces a site\'s first page, once the site is let in as an app, reads the same sessionStorage and the same referrer', async () => {
  await runPhase('a site let in as an app keeps its sessionStorage and referrer', async (check) => {
    const gateway = await startFixtureGateway({ visit: await withDeclaredTree(siteFiles()) })
    const root = gateway.roots['visit']!
    const siteOrigin = `https://${root}.ipfs.orivon`
    // The page the person comes from: its address is the referrer the site's first page has.
    websiteServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end(`<!doctype html><title>start</title><a id="open" href="${siteOrigin}/">Open the site</a>`)
    })
    await new Promise<void>((resolve) => { (websiteServer as Server).listen(0, '127.0.0.1', resolve) })
    const websiteAddress = (websiteServer as Server).address()
    if (websiteAddress === null || typeof websiteAddress === 'string') throw new Error('fixture server did not report a port')
    const referrerOrigin = `http://127.0.0.1:${String(websiteAddress.port)}`
    const startUrl = `${referrerOrigin}/`
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_TEST_ETH_FIXTURES: '{}', ORIVON_TEST_IPFS_GATEWAYS: gateway.url }
      })
      const running = app
      await stubNativeDialogs(running)
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      await waitFor(() => running.windows().length === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)

      await clickAddressBarRetrying(chrome, startUrl)
      const started = await waitForTab(chrome, { address: startUrl, title: 'start' })
      check('the page the person comes from is open', started.ok, mismatch({ address: startUrl, title: 'start' }, started.info))
      const startPage = running.windows().find((page) => page.url() === startUrl)
      check('its link is reachable to click', startPage !== undefined)
      await startPage?.click('#open')

      // The first visit: an ordinary page, which wrote its challenge to sessionStorage, while the person is asked.
      await waitQuestion(running, 60_000)
      let first: unknown = null
      const firstTitle = `first:|ref=${referrerOrigin}/`
      await waitFor(async () => { first = await pageValue(running, `${siteOrigin}/`, 'document.title'); return first === firstTitle }, 30_000)
      check(`the first page found no sessionStorage and was referred by the page the person came from (${JSON.stringify(first)})`, first === firstTitle)

      await answerQuestion(running, 'Grant all')

      // The page that replaces it runs as an app, and finds the challenge and the referrer its first page had.
      const againTitle = `again:challenge-1|ref=${referrerOrigin}/`
      let again: unknown = null
      let hasProcess: unknown = null
      await waitFor(async () => {
        again = await pageValue(running, `${siteOrigin}/`, 'document.title')
        hasProcess = await pageValue(running, `${siteOrigin}/`, 'typeof process !== "undefined"')
        return hasProcess === true && again === againTitle
      }, 90_000)
      check(`the page is an app's now (${JSON.stringify(hasProcess)})`, hasProcess === true)
      check(`the replaced page read the first page's sessionStorage and referrer (${JSON.stringify(again)})`, again === againTitle)
      expect(await noNativeDialogs(running)).toEqual([])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)
