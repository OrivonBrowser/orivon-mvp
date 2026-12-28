// What a site uses from the browser, in the site info popover: the main page's row that counts it, the Uses page with a switch for each
// group of each standard code the site holds (who answers it, whether it lasts this visit only) and the browser's choice of tunnel
// with a way to change it, and the switch that takes a use back. A website on a name the browser maps to this computer stands for a
// real site, because a loopback address is never sent through a tunnel and so would show no tunnel row.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-site-info-uses.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { askUse, askUseTracked, callHeld, closeSiteInfo, dismissMissingProviderSheet, holdHandle, leaveBitcoinUnprovided, NAMED_HOST_RULES, openSiteInfo, readUses, registerBareSite, startAppServer, underName } from './use-support.js'
import type { AppServer } from './use-support.js'

const WEB3_SCORE_PROVIDER = 'Your Web3 Score provider (the Web3 Score providers you have on)'
const NO_PROVIDER = 'No provider yet'
/** How long a question that must not appear is given to appear. */
const ABSENCE_SETTLE_MS = 600

let app: ElectronApplication
let chrome: Page
const servers: AppServer[] = []

beforeAll(async () => {
  const launched = await launchShell({ args: [NAMED_HOST_RULES] })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  await leaveBitcoinUnprovided(app)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A site on its own origin, open in the tab and holding nothing. */
async function newSite (id: string): Promise<{ site: AppServer, view: Page }> {
  const served = await startAppServer()
  servers.push(served)
  const site = underName(served)
  await registerBareSite(app, site.origin, id)
  return { site, view: await visit(app, chrome, `${site.origin}/`) }
}

/** The site holds Web3 Score for good, and Bitcoin network (both groups) for this visit only. */
async function holdThree (site: AppServer, view: Page): Promise<void> {
  const score = askUseTracked(site, view, ['WEB3_SCORE_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await score.outcome).toMatchObject({ handles: [{ code: 'WEB3_SCORE_0_1' }] })
  const bitcoin = askUseTracked(site, view, ['BTC_NET_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Only this time')
  expect(await bitcoin.outcome).toMatchObject({ handles: [null] })
  // Nothing provides the Bitcoin network, so the sheet that offers to look for one follows the answer; it is left for now.
  await dismissMissingProviderSheet(app)
}

const summaryText = async (popup: Page): Promise<string | null> => await popup.locator('#uses-summary').textContent()

async function openUsesPage (popup: Page): Promise<void> {
  await popup.click('#uses-summary')
  await popup.waitForSelector('#uses-list')
}

it('[app:use-revoked-from-site-info] a use is taken back with a switch on the Uses page: the site is asked again, a handle it already holds is denied, and no Revoke button is offered', async () => {
  const { site, view } = await newSite('uses-revoke')
  await holdThree(site, view)
  await holdHandle(site, view, 'WEB3_SCORE_0_1')

  const popup = await openSiteInfo(app, chrome)
  expect(await summaryText(popup)).toBe('Uses 3 things from your browser')
  await openUsesPage(popup)
  expect(await readUses(popup)).toEqual([
    { code: 'BTC_NET_0_1', group: 'broadcast', words: 'Bitcoin network (broadcast)', tag: 'BTC_NET_0_1', provider: NO_PROVIDER, once: true, on: true },
    { code: 'BTC_NET_0_1', group: 'read', words: 'Bitcoin network (read)', tag: 'BTC_NET_0_1', provider: NO_PROVIDER, once: true, on: true },
    { code: 'WEB3_SCORE_0_1', group: 'read', words: 'Web3 Score (read)', tag: 'WEB3_SCORE_0_1', provider: WEB3_SCORE_PROVIDER, once: false, on: true }
  ])
  expect(await popup.locator('button:has-text("Revoke")').count()).toBe(0)

  // The switch takes the grant back at once, and the row stays listed, off, so it can be put back.
  await popup.click('.use-row[data-code="WEB3_SCORE_0_1"] .switch')
  await popup.waitForSelector('.use-row[data-code="WEB3_SCORE_0_1"].off')
  expect((await readUses(popup)).map((row) => `${row.code} ${row.group} ${row.on ? 'on' : 'off'}`)).toEqual(['BTC_NET_0_1 broadcast on', 'BTC_NET_0_1 read on', 'WEB3_SCORE_0_1 read off'])
  await popup.click('#uses-page .back-row')
  await popup.waitForSelector('#uses-summary')
  expect(await summaryText(popup)).toBe('Uses 2 things from your browser')
  await closeSiteInfo(app, popup)

  // The handle the page took before is refused, and asking for the code again draws the question.
  expect(await callHeld(site, view, 'websiteScore', ['https://example.com/'])).toBe('denied')
  const again = askUseTracked(site, view, ['WEB3_SCORE_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Not now')
  expect(await again.outcome).toEqual({ error: 'denied' })
  expect(await noNativeDialogs(app)).toEqual([])

  // A popover opened afterwards lists what is still held, and no longer the use that was taken back.
  const reopened = await openSiteInfo(app, chrome)
  expect(await summaryText(reopened)).toBe('Uses 2 things from your browser')
  await closeSiteInfo(app, reopened)
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:use-revoked-from-site-info] the switch put back on gives the use back for good, and the site is asked nothing', async () => {
  const { site, view } = await newSite('uses-restore')
  await holdThree(site, view)

  const popup = await openSiteInfo(app, chrome)
  await openUsesPage(popup)
  const bitcoinRead = '.use-row[data-code="BTC_NET_0_1"][data-group="read"]'
  await popup.click(`${bitcoinRead} .switch`)
  await popup.waitForSelector(`${bitcoinRead}.off`)
  await popup.click(`${bitcoinRead} .switch`)
  await popup.waitForSelector(`${bitcoinRead}:not(.off)`)

  // Put back on, the use is remembered: it no longer says Only this time, the other row still does, and the site asks for nothing.
  expect((await readUses(popup)).map((row) => `${row.group} ${row.once ? 'once' : 'kept'} ${row.on ? 'on' : 'off'}`)).toEqual(['broadcast once on', 'read kept on', 'read kept on'])
  await closeSiteInfo(app, popup)
  expect(await askUse(site, view, ['BTC_NET_0_1'])).toMatchObject({ handles: [null] })
  await delay(ABSENCE_SETTLE_MS)
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:use-revoked-from-site-info] the Uses page names the tunnel the browser chose, with a Change that opens the tunnels page and a way back', async () => {
  const { site, view } = await newSite('uses-tunnel')
  const score = askUseTracked(site, view, ['WEB3_SCORE_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  await score.outcome

  const popup = await openSiteInfo(app, chrome)
  await openUsesPage(popup)
  expect(await popup.locator('#chosen-list .chosen-row').allTextContents()).toEqual(['Tunnel: None (browser default)Change'])
  await popup.click('#chosen-list .chosen-row .link-button')
  await popup.waitForSelector('#tunnels-page #tunnels-back')
  expect(await popup.locator('#uses-page').isHidden()).toBe(true)
  await popup.click('#tunnels-back')
  await popup.waitForSelector('#uses-list')
  expect(await readUses(popup)).toHaveLength(1)
  await closeSiteInfo(app, popup)
}, QA_TEST_TIMEOUT_MS)

it('[app:use-revoked-from-site-info] a site that holds no use has no row for it, and a page opened from the address bar\'s tunnel button has no way back', async () => {
  const { view } = await newSite('uses-none')
  expect(view.url()).toContain('uses.test')
  const popup = await openSiteInfo(app, chrome)
  expect(await popup.locator('#uses-summary').count()).toBe(0)
  await closeSiteInfo(app, popup)

  await chrome.click('#tunnel-btn')
  expect(await waitFor(async () => app.windows().some((w) => w.url().includes('/site-info/') && !w.isClosed()))).toBe(true)
  const tunnels = app.windows().find((w) => w.url().includes('/site-info/')) as Page
  await tunnels.waitForSelector('#tunnels-page .tunnel-section')
  expect(await tunnels.locator('#tunnels-back').count()).toBe(0)
  await closeSiteInfo(app, tunnels)
}, QA_TEST_TIMEOUT_MS)
