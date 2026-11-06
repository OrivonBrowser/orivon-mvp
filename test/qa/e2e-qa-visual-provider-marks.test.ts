// Visual QA of a Web3 Score provider's marks: the Web3 mark of the address bar in the provider's restyle with the chip the
// evaluation names beside it, the Web3 Score card that marks this site's row the same way, and the site info popup. In light and
// in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader
// (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { captureState, checkState, popupSized, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { selfSigned } from '../support/self-signed.js'
import { popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { MARKS_FILE, startSite } from '../web3/score-provider-support.js'
import { seedProviders, startProvider } from '../integrations/score-providers-support.js'
import { closeSiteInfo, openSiteInfo } from '../integrations/use-support.js'

/** The address text of a fixture page: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }
/** The key popup's title names the fixture site's random port. */
const POPUP_ORIGIN: Rect = { x: 224, y: 86, width: 370, height: 22 }

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** A page the provider judges Level 4 and names its `audited` mark for. */
const MARKED = 'sha256:' + '3e'.repeat(32)

for (const scheme of SCHEMES) {
  it(`the address bar, the Web3 Score card and the site info draw a provider's restyled Web3 mark with the chip it added (${scheme})`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-provider-marks-visual-'))
    const tls = selfSigned(dir, ['127.0.0.1'])
    const providers = [await startProvider(tls, 'Orion', { [MARKED]: { level: 4, mark: 'audited' } }, { 'marks.json': MARKS_FILE })]
    const site = await startSite('Marked fixture', MARKED)
    const { app, chrome } = await launchShell({
      scheme,
      args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
      env: { ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_SCORE_MARKS_DELAY_MS: '0' },
      seedProfile: (profile: string) => { seedProviders(profile, providers, ['Orion']) }
    })
    try {
      await runPhase('visual states of a page whose provider draws its own marks', async (check) => {
        await visit(app, chrome, `http://127.0.0.1:${String(site.port)}/`)
        check('the shield paints the provider\'s Level 4', await waitFor(async () => await chrome.evaluate(() => document.querySelector('#web3-score-btn .web3-shield')?.getAttribute('data-level') === '4')))
        check('the Web3 mark wears the provider\'s look', await waitFor(async () => await chrome.evaluate(() => document.querySelector('#web3-mark')?.getAttribute('data-look') === 'web3'), 8_000))
        check('the added chip is shown', await chrome.evaluate(() => document.querySelector<HTMLElement>('#web3-mark-added')?.hidden === false))
        await chrome.mouse.move(1, 1)
        await state(check, app, `provider-marks-bar-${scheme}`, {
          expected: 'A fixture page in a window whose address pill ends, at the right, with the shield, a Web3 mark in violet (a small filled triangle before the word Web3, violet text on a faint violet plate) and, right beside it, a smaller blue chip reading Audited (blue text on a faint blue plate). Both are whole, the same height as the Web2 mark of other states, and nothing overlaps or is cut off.',
          action: 'Visited a page a provider judges Level 4, whose marks.json restyles Web3 and whose evaluation names its Audited mark.',
          ignore: [FIXTURE_ADDRESS]
        })

        await chrome.click('#web3-mark')
        check('the card opens sized to its content', await popupSized(app, 'overlay=web3-score'))
        await state(check, app, `provider-marks-card-${scheme}`, {
          expected: 'The Web3 Score card under the address bar\'s mark: four level rows, the Level 4 row outlined and tagged "This site", and on that row, beside the words "Level 4", the same violet Web3 mark with its triangle and the blue Audited chip; the other three rows carry Orivon\'s own orange, yellow and yellow marks without a chip.',
          action: 'Clicked the Web3 mark of the provider-marked page.',
          ignore: [FIXTURE_ADDRESS]
        })
        await chrome.click('#web3-mark')
        check('the card closes', await waitFor(async () => !(await popoverShown(app, 'overlay=web3-score'))))

        await chrome.waitForTimeout(450)
        const popup = await openSiteInfo(app, chrome)
        await popup.waitForSelector('#main-page .provider-marks .web3-mark[data-look]')
        await popup.mouse.move(1, 1)
        await state(check, app, `provider-marks-site-info-${scheme}`, {
          expected: 'The key popup over the page. In its connection row, under the glance line and left-aligned with it, a small violet Web3 mark with its triangle and the blue Audited chip beside it; the words of the row keep the width they have without the marks, the shield and the chevron are unchanged and nothing overlaps.',
          action: 'Opened the key on the provider-marked page.',
          ignore: [FIXTURE_ADDRESS, POPUP_ORIGIN]
        })
        await closeSiteInfo(app, popup)
      })
    } finally {
      await closeElectron(app)
      for (const { server } of [...providers, site]) await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
      rmSync(dir, { recursive: true, force: true })
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
