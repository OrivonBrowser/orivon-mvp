// The address of a scheme a protocol integration serves, reached every way an address is reached, in the real shell, while the browser
// runs and with no restart. With the protocol of test/apps/integrations/fixture-protocol/ added, `fixproto://Hello/` typed in the address
// bar, linked from a page and opened by a page's own `window.open` loads from the scheme's endpoint and is shown as the address written,
// and the question about handing a link to another program is never raised for it. A frame and a subresource of a page cannot load it. A
// link scheme the protocol serves is refused when a site offers it to apps. With the protocol removed the same text is a search,
// and a tab on the endpoint says that no integration serves the scheme. Nothing answers the pages yet, so the page loaded says that.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-protocol-addresses.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { startAppServer, type AppServer } from '../app-behaviours/app-behaviour-support.js'
import { fixtureLinkSchemeSiteFiles } from '../apps/integrations/fixture-link-scheme/site.mjs'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, evaluateRetrying, findChrome, findViewShowing, tabIds, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { openIntegrations, pressRowMenu } from '../support/integrations-page-support.js'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { visit } from '../support/qa-helpers.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { rowIds, startInstall } from './install-seam-support.js'
import { installedOutcomes, NAME_A, ORIGIN_A, protocolRows, SITE_A } from './protocol-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 4 + 600_000
const HTML = 'text/html; charset=utf-8'
const SITE_LINK = 'fixclaimed.eth'
const ORIGIN_LINK = `https://${SITE_LINK}`
const NAMES = { [SITE_A]: 'a', [SITE_LINK]: 'link' }
const ENDPOINT = 'https://fixproto.orivon'
const TITLE = 'No integration serves this address'
const CLAIMED_WORDS = `${NAME_A} claims fixproto:// addresses, and nothing has answered this one.`
const UNCLAIMED_WORDS = 'No integration serves fixproto:// addresses.'

const SITE_PAGE = `<!doctype html><title>links</title><body>
<a id="link" href="fixproto://Hello/linked?x=1#top">link</a>
<button id="open" onclick="window.open('fixproto://Hello/opened')">open</button>
<iframe id="frame" src="fixproto://Hello/frame"></iframe>
<script>
window.__sub = 'pending'
fetch('fixproto://Hello/sub').then(function () { window.__sub = 'loaded' }, function () { window.__sub = 'failed' })
</script></body>`

let site: AppServer
beforeAll(async () => { site = await startAppServer({ '/': { type: HTML, body: SITE_PAGE } }) })
afterAll(async () => {
  await site.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The address of every web contents the browser holds, committed or failed. */
const heldUrls = async (app: ElectronApplication): Promise<string[]> => await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((wc) => !wc.isDestroyed()).map((wc) => wc.getURL()))

/** What a tab at `url` shows: its title and the words of its page. */
async function pageAt (app: ElectronApplication, chrome: Page, url: string): Promise<{ title: string, text: string } | undefined> {
  if (!await waitFor(() => findViewShowing(app, chrome, url) !== undefined, 30_000)) return undefined
  const view = findViewShowing(app, chrome, url) as Page
  await view.waitForLoadState('load')
  return await evaluateRetrying(view, () => ({ title: document.title, text: document.body.innerText }))
}

it('[app:protocol-address-opens-from-every-path] an address in a scheme a protocol serves opens typed, linked and from window.open, is refused to apps as a link scheme, and is a search once the protocol is removed', async () => {
  await runPhase('protocol-addresses', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({
        a: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.a.example', protocolId: 'fix', protocolName: NAME_A })),
        link: await withDeclaredTree(fixtureLinkSchemeSiteFiles({ appId: 'fixture.claimed.example', integrationId: 'fixproto-links', name: 'Fixproto links', scheme: 'fixproto' }))
      }, {})
      app = await launchPhase(rig, { names: NAMES })
      const running = app
      const chrome = findChrome(app) as Page
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // ---- 1. the protocol is added, and its row opens the scheme ----
      await startInstall(app, ORIGIN_A)
      await waitQuestion(app, 90_000)
      await answerQuestion(app, 'Add to browser')
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 1, 90_000)).toBe(true)
      check(`the protocol is added as the one that opens fixproto (${JSON.stringify(protocolRows(userData))})`, JSON.stringify(protocolRows(userData)) === JSON.stringify([[NAME_A, 'fixproto', 'on']]))

      // ---- 2. a site that offers the scheme to apps is turned away before anyone is asked: the browser opens its links itself ----
      await startInstall(app, ORIGIN_LINK)
      const refused = (await waitFor(async () => (await installedOutcomes(running)).length === 2, 90_000)) ? (await installedOutcomes(app))[1] : undefined
      const reason = refused?.refusals?.[0]
      check(`its install is refused (${JSON.stringify(refused)})`, refused?.outcome === 'refused' && refused.refusals?.length === 1 && reason?.code === 'claimed-scheme')
      check(`the words say which scheme and which integration opens it (${reason?.words})`, reason?.words === `fixproto: links open in the browser through ${NAME_A}, which serves fixproto:// addresses, so no app can take them.`)
      check('nobody was asked, and only the protocol was written', await questionGone(app) && rowIds(userData).length === 1 && readStoredGrants(userData).length === 1)

      // ---- 3. typed in the address bar: the endpoint loads, the bar shows the address as typed, nothing is asked about another program ----
      await clickAddressBarRetrying(chrome, 'fixproto://Hello/')
      const typed = await waitForTab(chrome, { address: 'fixproto://Hello/' }, 30_000)
      check(`the bar shows the address typed (${JSON.stringify(typed.info)})`, typed.ok)
      const typedPage = await pageAt(app, chrome, `${ENDPOINT}/Hello/`)
      check(`the tab is on the scheme's endpoint, spelled as typed (${JSON.stringify(await heldUrls(app))})`, typedPage !== undefined)
      check(`the page says the scheme is claimed and nothing has answered (${JSON.stringify(typedPage)})`, typedPage?.title === TITLE && typedPage.text.includes(CLAIMED_WORDS))
      check('no question was raised', await questionGone(app))

      // ---- 4. linked from a page: the click opens the address in the tab, a frame and a subresource of the page cannot load it ----
      const siteView = await visit(app, chrome, `${site.origin}/`)
      check('a fetch of the address from a page fails', await waitFor(async () => (await evaluateRetrying(siteView, () => (window as unknown as { __sub: string }).__sub)) === 'failed', 20_000))
      await delay(ABSENCE_SETTLE_MS)
      check(`no frame of the page holds an address of the scheme's endpoint (${JSON.stringify(siteView.frames().map((frame) => frame.url()))})`, siteView.frames().every((frame) => !frame.url().includes('.orivon')))
      check('and the endpoint was not asked for anything but the pages opened so far', (await heldUrls(app)).every((url) => !url.startsWith(`${ENDPOINT}/Hello/frame`) && !url.startsWith(`${ENDPOINT}/Hello/sub`)))
      await siteView.click('#link')
      const linked = await waitForTab(chrome, { address: 'fixproto://Hello/linked?x=1#top' }, 30_000)
      check(`the click opens the address in the tab, shown as written (${JSON.stringify(linked.info)})`, linked.ok)
      check(`and the tab is on the endpoint (${JSON.stringify(await heldUrls(app))})`, (await heldUrls(app)).includes(`${ENDPOINT}/Hello/linked?x=1`) || (await heldUrls(app)).includes(`${ENDPOINT}/Hello/linked?x=1#top`))
      check('with no question about another program', await questionGone(app))

      // ---- 5. opened by the page's own window.open: a tab of its own opens on the address ----
      const siteAgain = await visit(app, chrome, `${site.origin}/`)
      const tabsBefore = (await tabIds(chrome)).length
      await siteAgain.click('#open')
      const opened = await waitForTab(chrome, { address: 'fixproto://Hello/opened' }, 30_000)
      check(`window.open shows the address in a new tab (${JSON.stringify(opened.info)})`, opened.ok && (await tabIds(chrome)).length === tabsBefore + 1)
      check('with no question about another program', await questionGone(app))

      // ---- 6. the protocol removed from the Integrations page: the tab on the endpoint says no integration serves the scheme, and the same text typed is a search ----
      const page = await openIntegrations(app, chrome, '/type/protocol')
      await pressRowMenu(page.locator('.irow', { hasText: NAME_A }))
      await page.getByRole('menuitem', { name: 'Remove' }).click()
      await page.getByRole('button', { name: `Confirm removing ${NAME_A}` }).click()
      const removed = await waitFor(() => protocolRows(userData).length === 0, 30_000)
      check(`its row is gone (${JSON.stringify(protocolRows(userData))})`, removed)
      const endpointView = findViewShowing(app, chrome, `${ENDPOINT}/Hello/opened`) as Page | undefined
      check('the tab opened by the page is still on the endpoint', endpointView !== undefined)
      const reloaded = await waitFor(async () => {
        await endpointView?.reload({ waitUntil: 'load' })
        return (await evaluateRetrying(endpointView as Page, () => document.body.innerText)).includes(UNCLAIMED_WORDS)
      }, 30_000)
      check('a reload of it says that no integration serves fixproto:// addresses', reloaded)
      await clickAddressBarRetrying(chrome, 'fixproto://x')
      check(`the same text typed is searched for, and the endpoint is not asked for it (${JSON.stringify(await heldUrls(app))})`, await waitFor(async () => (await heldUrls(running)).some((url) => decodeURIComponent(url).includes('fixproto://x') && !url.startsWith(ENDPOINT)), 30_000) && (await heldUrls(app)).every((url) => !url.startsWith(`${ENDPOINT}/x`)))

      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
