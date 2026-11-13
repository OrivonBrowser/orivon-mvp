// A host on the engine path is judged by Chromium's own verdict, never by the run's certificate. `.eth` is still sent to the verifier by the
// launch map, so putting Chromium above Orivon's ENS resolver makes the verifier answer a host the table says the engine takes: the
// handshake meets the run's certificate, which chains to no trusted root, and the tab shows the certificate sheet. The same name
// loads from the verifier before the move, so the failure is the move's and not the rig's, and the gateway is never asked for the content.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-engine-first-certificate.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, popoverShown, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { launchPhase, startRig } from '../web3/app-update-support.js'

const ENS = "Orivon's ENS resolver"
const ENGINE = 'Chromium'
const HEADING = 'Names ending .eth'
const REFUSED = 'The certificate was not issued by an authority this computer trusts.'
const KEPT = 'Orivon has changed how it checks this name since this computer last did, and this computer keeps its earlier answer until Orivon is restarted.'
const PAGES = {
  control: { 'index.html': '<!doctype html><meta charset="utf-8"><title>control fixture</title><body>served by the verifier</body>' },
  engine: { 'index.html': '<!doctype html><meta charset="utf-8"><title>engine fixture</title><body>never shown</body>' }
}
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 20 + APP_CLOSE_RACE_MS + 240_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const group = (page: Page, heading: string): Locator => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: heading }) })

/** The newest certificate-error sheet: a closed sheet's page stays listed, so the first match may be a dead one. */
const sheetPage = (app: ElectronApplication): Page | undefined => app.windows().filter((w) => w.url().includes('overlay=cert-error') && !w.isClosed()).at(-1)
/** The sheet's host and its sentence, once it is shown. */
const sheetSays = async (app: ElectronApplication): Promise<string> =>
  await popoverShown(app, 'overlay=cert-error') ? `${await sheetPage(app)?.locator('.origin').textContent({ timeout: 1_000 }).catch(() => '') ?? ''}: ${await sheetPage(app)?.locator('.cert-error-text').textContent({ timeout: 1_000 }).catch(() => '') ?? ''}` : ''

it('refuses the run\'s certificate for a host the table puts on the engine path: a .eth name opens from the verifier with ENS first and fails with Chromium above ENS', async () => {
  await runPhase('engine-first-certificate', async (check) => {
    const rig = await startRig(PAGES, {})
    try {
      const app = await launchPhase(rig, { names: { 'control.eth': 'control', 'engine.eth': 'engine' } })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)

      await clickAddressBarRetrying(chrome, 'https://control.eth/')
      check('with ENS first the name opens from the verifier, under the run\'s certificate', (await waitForTab(chrome, { title: 'control fixture' }, 60_000)).ok)

      const page = await openIntegrations(app, chrome, '/type/name-resolution')
      check('the .eth names list ENS first and Chromium after it', await waitFor(async () => JSON.stringify(await namesUnder(page, HEADING)) === JSON.stringify([ENS, ENGINE])))
      await group(page, HEADING).locator('.irow', { hasText: ENS }).locator('.drag-grip').focus()
      await page.keyboard.press('Alt+ArrowDown')
      check('ENS moved below Chromium, which now answers the .eth names first', await waitFor(async () => JSON.stringify(await namesUnder(page, HEADING)) === JSON.stringify([ENGINE, ENS])))

      await clickAddressBarRetrying(chrome, 'https://engine.eth/')
      check('the name the engine takes is refused for the certificate the verifier shows', await waitFor(async () => await sheetSays(app) === `engine.eth: ${REFUSED}`, 60_000))
      check('no title of that page was ever shown', (await waitForTab(chrome, { title: 'engine fixture' }, 3_000)).ok === false)
      check(`the gateway was never asked for its content (${String(rig.gateway.requests.length)} requests)`, !rig.gateway.requests.some((request) => request.includes(rig.gateway.roots['engine']!)))

      await clickAddressBarRetrying(chrome, 'https://control.eth/')
      check('the name that opened before the move does not open from the verifier now that the engine answers .eth first', (await waitForTab(chrome, { title: 'control fixture' }, 8_000)).ok === false)

      const again = await openIntegrations(app, chrome, '/type/name-resolution')
      await group(again, HEADING).locator('.irow', { hasText: ENS }).locator('.drag-grip').focus()
      await again.keyboard.press('Alt+ArrowUp')
      check('ENS moved back above Chromium', await waitFor(async () => JSON.stringify(await namesUnder(again, HEADING)) === JSON.stringify([ENS, ENGINE])))
      await clickAddressBarRetrying(chrome, 'https://engine.eth/')
      check('the name the engine refused is refused still, and the sheet says the computer kept its earlier answer, which only a restart drops', await waitFor(async () => await sheetSays(app) === `engine.eth: ${REFUSED} ${KEPT}`, 60_000))
      check('no title of that page was shown after the move back either', (await waitForTab(chrome, { title: 'engine fixture' }, 3_000)).ok === false)
      await clickAddressBarRetrying(chrome, 'https://control.eth/')
      check('the name that opened at first opens again, judged by the run\'s certificate', (await waitForTab(chrome, { title: 'control fixture' }, 60_000)).ok)
      expect(await noNativeDialogs(app)).toEqual([])
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
