// A site the person lets in as an app starts its replaced page from what the page before it started from, and keeps the referrer
// that page had. The first visit shows the site as an ordinary page while it asks; the answer replaces that page with the same
// address in a view built for an app (src/main/shell/load-in-tab.ts). In a browser the page would have run once, with the tab's
// session storage and referrer as they were when it began, so a sign-in that keeps its challenge there, reads and removes it,
// asks the person once and carries on finds both where it left them: a key the first run wrote is there, and a key it removed
// is back.
//
// RUN THIS WITH:
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/sites/e2e-site-let-in-keeps-its-page-state.test.ts
import { afterAll, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, mismatch, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, shellWindowCount, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { pageValue, withDeclaredTree } from '../web3/first-visit-support.js'

// The page reads what is there, removes the key meant to be read once, and writes both keys the first time it runs, so its title says
// what the run found and which page referred it. The link back to the same address is a second run.
const VISIT_SCRIPT = `
  const challenge = sessionStorage.getItem('challenge')
  const token = sessionStorage.getItem('token')
  sessionStorage.removeItem('token')
  if (challenge === null) { sessionStorage.setItem('challenge', 'challenge-1'); sessionStorage.setItem('token', 'token-1') }
  document.title = (challenge === null ? 'first' : 'again') + ':' + (challenge ?? '') + ':' + token + '|ref=' + document.referrer
`

const siteFiles = (): Record<string, string> => ({
  'index.html': '<!doctype html><meta charset="utf-8"><title>visit</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>Visit<a id="again" href="/">Again</a><script src="visit.js"></script></body>',
  'visit.js': VISIT_SCRIPT,
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: 'let.in.keeps.page.state', name: 'Let in fixture', version: '1.0.0', entry: 'index.html', assets: ['visit.js'], capabilities: { fs: { quotaBytes: 1_048_576 } } })
})

let websiteServer: Server | undefined

afterAll(async () => {
  if (websiteServer !== undefined) await new Promise<void>((resolve) => { (websiteServer as Server).close(() => { resolve() }) })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS + 180_000

it('[app:site-let-in-keeps-its-page-state] the page that replaces a site\'s page, once the site is let in as an app, starts from the same sessionStorage and the same referrer', async () => {
  await runPhase('a site let in as an app keeps its sessionStorage and referrer', async (check) => {
    const gateway = await startNamedGateway({ visit: await withDeclaredTree(siteFiles()) })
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
        env: { ORIVON_TEST_ETH_FIXTURES: '{}', ...ipfsGatewayEnv(gateway) }
      })
      const running = app
      await stubNativeDialogs(running)
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      await waitFor(async () => await shellWindowCount(running) === 2)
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
      const firstTitle = `first::null|ref=${referrerOrigin}/`
      await waitFor(async () => { first = await pageValue(running, `${siteOrigin}/`, 'document.title'); return first === firstTitle }, 30_000)
      check(`the first page found no sessionStorage and was referred by the page the person came from (${JSON.stringify(first)})`, first === firstTitle)

      // Before the question is answered the person follows the page's link to its own address: a second run, which finds what the first wrote and removes `token`.
      const sitePage = running.windows().find((page) => page.url() === `${siteOrigin}/`)
      check('the first page\'s link is reachable to click', sitePage !== undefined)
      await sitePage?.click('#again')
      const secondTitle = `again:challenge-1:token-1|ref=${siteOrigin}/`
      let second: unknown = null
      await waitFor(async () => { second = await pageValue(running, `${siteOrigin}/`, 'document.title'); return second === secondTitle }, 30_000)
      check(`the second run found what the first left in sessionStorage, and was referred by the first (${JSON.stringify(second)})`, second === secondTitle)

      await answerQuestion(running, 'Grant all')

      // The page that replaces it runs as an app, and starts as the second run did: `token`, which that run removed, is back, and the referrer is the first page's.
      let again: unknown = null
      let hasProcess: unknown = null
      await waitFor(async () => {
        again = await pageValue(running, `${siteOrigin}/`, 'document.title')
        hasProcess = await pageValue(running, `${siteOrigin}/`, 'typeof process !== "undefined"')
        return hasProcess === true && again === secondTitle
      }, 90_000)
      check(`the page is an app's now (${JSON.stringify(hasProcess)})`, hasProcess === true)
      check(`the replaced page started from the same sessionStorage and referrer as the page it replaced (${JSON.stringify(again)})`, again === secondTitle)
      expect(await noNativeDialogs(running)).toEqual([])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)
