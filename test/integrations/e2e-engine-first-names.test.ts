// A name the table puts on the engine path is Chromium's: with the engine above Orivon's ENS resolver, `.eth` is looked up in the public
// DNS, which has no such name, so the tab ends in Chromium's own DNS error and never in a certificate sheet, because the run's certificate is
// only ever shown to a host the verifier serves. The same names open from the verifier before the move and after the move back, so the failure
// is the move's and not the rig's, the gateway is never asked for the content, and no earlier answer is kept: nothing needs a restart.
// ("Nothing here" for a name no row answers belongs to a resolver above Orivon: e2e-name-resolver-live.)
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-engine-first-names.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { loadFailures, recordLoadFailures, visitReporting } from '../web3/system-proxy-support.js'
import { launchPhase, startRig } from '../web3/app-update-support.js'

const ENS = "Orivon's ENS resolver"
const ENGINE = 'Orivon'
const HEADING = 'Names ending .eth'
const DNS_ERROR = 'ERR_NAME_NOT_RESOLVED'
const PAGES = {
  control: { 'index.html': '<!doctype html><meta charset="utf-8"><title>control fixture</title><body>served by the verifier</body>' },
  engine: { 'index.html': '<!doctype html><meta charset="utf-8"><title>engine fixture</title><body>served by the verifier</body>' }
}
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 6 + DEFAULT_ACTION_TIMEOUT_MS * 24 + APP_CLOSE_RACE_MS + 240_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const group = (page: Page, heading: string): Locator => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: heading }) })

/** Opens `url` in a tab of its own, so the page of an earlier visit is not read for this one. */
async function visitFresh (app: ElectronApplication, chrome: Page, url: string, title: string): Promise<Awaited<ReturnType<typeof visitReporting>>> {
  await chrome.click('#new-tab')
  return await visitReporting(app, chrome, url, title, 60_000)
}

/** Opens `url` in a tab of its own and waits for Chromium's own "no such name" failure of its main frame: the engine path's ending. */
async function visitEngineName (app: ElectronApplication, chrome: Page, url: string): Promise<boolean> {
  await chrome.click('#new-tab')
  await clickAddressBarRetrying(chrome, url)
  return await waitFor(async () => (await loadFailures(app)).includes(`main ${DNS_ERROR} ${url}`), 60_000)
}

/** Nudges the ENS row one place with the keys a person without a mouse uses, answering the sheet a move above Orivon may ask, and waits for the order. */
async function moveEns (app: ElectronApplication, chrome: Page, direction: 'below' | 'above'): Promise<boolean> {
  const page = await openIntegrations(app, chrome, '/type/name-resolution')
  await group(page, HEADING).locator('.irow', { hasText: ENS }).locator('.drag-grip').focus()
  await page.keyboard.press(direction === 'below' ? 'Alt+ArrowDown' : 'Alt+ArrowUp')
  const sheet = page.locator('.engine-sheet')
  if (direction === 'above' && await sheet.waitFor({ state: 'visible', timeout: 3_000 }).then(() => true, () => false)) await sheet.getByRole('button', { name: 'Move above the built-in engine' }).click()
  const wanted = direction === 'below' ? [ENGINE, ENS] : [ENS, ENGINE]
  return await waitFor(async () => JSON.stringify(await namesUnder(page, HEADING)) === JSON.stringify(wanted), 30_000)
}

it('ends in a DNS error from the engine, never a certificate sheet, for a .eth name the engine takes, and opens it from the verifier again once ENS is above Orivon', async () => {
  await runPhase('engine-first-names', async (check) => {
    const rig = await startRig(PAGES, {})
    try {
      const app = await launchPhase(rig, { names: { 'control.eth': 'control', 'engine.eth': 'engine' } })
      await recordLoadFailures(app)
      await stubNativeDialogs(app)
      const chrome = findChrome(app)

      const before = await visitReporting(app, chrome, 'https://control.eth/', 'control fixture', 60_000)
      check(`with ENS first the name opens from the verifier, under the run's certificate (${JSON.stringify(before)})`, before.result === 'page')

      const page = await openIntegrations(app, chrome, '/type/name-resolution')
      check('the .eth names list ENS first and Orivon after it', await waitFor(async () => JSON.stringify(await namesUnder(page, HEADING)) === JSON.stringify([ENS, ENGINE])))
      check('ENS moved below Orivon, which now answers the .eth names first', await moveEns(app, chrome, 'below'))

      check(`the name the engine takes ends in Chromium's own ${DNS_ERROR}, as a name no DNS has`, await visitEngineName(app, chrome, 'https://engine.eth/'))
      check('no certificate sheet was shown for it', !await popoverShown(app, 'overlay=cert-error'))
      check(`the gateway was never asked for its content (${String(rig.gateway.requests.length)} requests)`, !rig.gateway.requests.some((request) => request.includes(rig.gateway.roots['engine']!)))

      check(`the name that opened before the move ends in ${DNS_ERROR} now that the engine answers .eth first`, await visitEngineName(app, chrome, 'https://control.eth/'))

      check('ENS moved back above Orivon', await moveEns(app, chrome, 'above'))
      const again = await visitFresh(app, chrome, 'https://engine.eth/', 'engine fixture')
      check(`the name the engine took opens from the verifier once ENS is above, with no restart (${JSON.stringify(again)})`, again.result === 'page')
      const last = await visitFresh(app, chrome, 'https://control.eth/', 'control fixture')
      check(`the name that opened at first opens again, judged by the run's certificate (${JSON.stringify(last)})`, last.result === 'page')
      expect(await noNativeDialogs(app)).toEqual([])
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
