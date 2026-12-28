// Visual QA of a site that brings a logic component of its own (test/apps/integrations/component-logic/), installed and answering:
// the first-visit question's row for the code the component provides, and the site info popover's Uses page after a page of the
// site called it. Both say who answers in plain words ("a hidden program of <host>"). Light and dark, audited, compared with a
// machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { askFromPage, seam } from '../integrations/component-page-support.js'
import { closeSiteInfo, openSiteInfo, readUses } from '../integrations/use-support.js'
import { clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, answeringWith, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { findChrome } from '../support/smoke-helpers.mjs'
import { eventually, launchPhase, ownedByPublisher, runsAsApp, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { componentLogicSiteFiles } from '../apps/integrations/component-logic/site.mjs'

const SITE = 'component-logic.eth'
const ORIGIN = `https://${SITE}`
const CODE = 'CALC_0_1@component-logic.eth'
/** What the browser calls the integration's host in the line that says who answers. */
const ANSWERED_BY = 'Calculator (a hidden program of component-logic.eth)'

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

for (const scheme of SCHEMES) {
  it(`a site's component integration is named "a hidden program of" its host on the first-visit question and on the Uses page (${scheme})`, async () => {
    const rig = await startRig({ v1: await withDeclaredTree(componentLogicSiteFiles()) }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: ownedByPublisher(SITE), scheme })
      const running = app
      const chrome = findChrome(app)
      await stubNativeDialogs(app)
      await runPhase('visual states of a component integration', async (check) => {
        const installed = await seam<{ outcome: string }>(running, 'install', `${ORIGIN}/`)
        if (installed.outcome !== 'installed') throw new Error(`the site was not installed: ${JSON.stringify(installed)}`)

        await clickAddressBarRetrying(chrome, SITE)
        const panel = await waitQuestion(running)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        const details = await panel.locator('.q-choice-detail').allTextContents()
        check('the question names the site', said.origin.includes(SITE), JSON.stringify(said))
        check(`the row of the code says it is answered by "${ANSWERED_BY}"`, details.some((line) => line.startsWith(`Answered by ${ANSWERED_BY}`)), JSON.stringify(details))
        await state(check, running, `first-visit-component-code-${scheme}`, {
          expected: 'A question panel floats under the address pill, its top edge crossing into the toolbar, over the unstyled page of the site (cut off at the card\'s left edge). Its header reads "ipfs://component-logic.eth" and, at the right end of the same line, a small shield outline with "Not rated", because no Web3 Score provider has judged the site. Under it, in bold, "This Web3site wants to:", then one boxed row: a small network icon at the left, the words "Work out sums and texts on this computer", the code "CALC_0_1@component-logic.eth" in a small monospace, the dim line "Answered by Calculator (a hidden program of component-logic.eth) · Integration not rated" wrapping onto a second line, the dim line "What it learns: the numbers, text and bytes you pass in" wrapping onto a second line, and at the right a grey "Low" chip beside a switch that is off. Below the row a grey paragraph beginning "Claims to be", then the buttons Close and Grant all. Every line wraps inside the card, nothing is cut off at its edge, and the buttons are in view.',
          action: 'Installed the site\'s component integration with the test build\'s install seam and opened the site for the first time, so the browser asked what the site may use.'
        })
        await answerQuestion(running, 'Grant all')

        const pageUrl = `${ORIGIN}/`
        expect(await eventually(async () => await runsAsApp(running, pageUrl), 60_000)).toBe(true)
        const added = await answeringWith(running, 'Allow on this site', askFromPage(running, pageUrl, CODE, 'add', [2, 40]))
        check(`the page's call is answered by the component (${JSON.stringify(added)})`, added?.value === 42)

        const popup = await openSiteInfo(running, chrome)
        await popup.click('#uses-summary')
        await popup.waitForSelector('#uses-list')
        await popup.mouse.move(1, 1)
        const rows = await readUses(popup)
        check(`the Uses page row for the code names the same host (${JSON.stringify(rows.map((row) => row.provider))})`, rows.some((row) => row.code === CODE && row.provider === ANSWERED_BY))
        await state(check, running, `site-info-uses-component-${scheme}`, {
          expected: 'The site info popup under the key button is open on its Uses page: a back arrow and the bold title "Uses from your browser", the grey sentence "Switch off anything you do not want this site to use. It can ask again." wrapping onto a second line, then one rounded row with a network icon, the title "Calculator (compute)", two dim lines "CALC_0_1@component-logic.eth · Calculator (a hidden program of component-logic.eth)" wrapping before the end and a switch that is on at the right. Under it the heading "CHOSEN FOR THIS SITE" and the row "Tunnel: None (browser default)" with a "Change" link. The provider words wrap inside the row and stop short of the switch; nothing overlaps or is cut off.',
          action: 'Allowed the call a page of the site made to the component, opened the key and pressed the Uses row.'
        })
        await closeSiteInfo(running, popup)
        check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
      })
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}
