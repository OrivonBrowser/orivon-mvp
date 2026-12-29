// Visual QA of the question an install of a third-party Account draws: the severe grant that names what an Account can do and the
// one transport it reaches its keys through, in light and in dark, audited, compared with a machine-local pixel baseline and
// written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, noNativeDialogs, panelFits, readChoiceDetails, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit, type FixtureServer } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { accountInstallQuestion } from '../support/install-question-support.js'
import type { ElectronApplication } from 'playwright'

/** The address text of a fixture page: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

let server: FixtureServer
beforeAll(async () => {
  server = await startServer((_req, res) => {
    html(res, '<!doctype html><meta charset="utf-8"><title>Fixture page</title><body style="font:16px sans-serif;margin:32px"><h1>Fixture page</h1><p>Plain content served from 127.0.0.1.</p>')
  })
})
afterAll(async () => {
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`the install question draws a third-party Account's severe grant, what an Account can do, and the one transport it reaches its keys through (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the install question of an Account with keys held elsewhere', async (check) => {
        await visit(app, chrome, `${server.origin}/`)
        await askDevQuestion(app, accountInstallQuestion())
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the title names the Account', said.title === 'Add Savings Account to your browser?', said.title)
        check('the Account\'s own row comes first and is severe', said.choices[0]?.startsWith('Account: holds your keys and signs for you') === true && said.risks[0] === 'Severe', JSON.stringify([said.choices, said.risks]))
        check('the row says the browser cannot stop an Account from signing without asking', (await panel.locator('.q-choice').first().textContent())?.includes('Orivon cannot stop an Account from signing without asking.') === true)
        check('the one transport is named as how it reaches its keys', (await panel.locator('.q-choice').nth(1).textContent())?.includes('Reaches its keys through BTC_NET_0_1 (Bitcoin network)') === true)
        const reason = (await readChoiceDetails(panel)).find((row) => row.message.startsWith('Reaches its keys'))
        check('the transport says the Account\'s reason as the last line under its row, quoted, with the markup in it drawn as the characters it is', reason?.lines.at(-1) === 'Savings Account says: "To reach the keys it holds for <b>you</b> & nobody else."' && reason.elements === 0, JSON.stringify(reason))
        check('Add to browser needs two presses', said.doubleNote.includes('twice'), said.doubleNote)
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `integration-install-account-severe-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its header names "https://keys.example" and, at the right end of the same line, a small amber shield outline with "L3 · Attila". The title reads "Add Savings Account to your browser?". Two rows, each with a small icon at the left, its words and a rounded risk chip at the right: "Account: holds your keys and signs for you" with the dim word "Required" under it, a red "Severe" chip, no switch, and under its words the dim line "Orivon cannot stop an Account from signing without asking."; then "Reaches its keys through BTC_NET_0_1 (Bitcoin network)" with the code "BTC_NET_0_1" in small grey type under it and two dim lines, "Answered by Bitcoin node (this computer)" and "Savings Account says: \"To reach the keys it holds for <b>you</b> & nobody else.\"" with the angle brackets drawn as characters. The rows scroll inside the card by a few pixels, so a thin scrollbar stands at their right, and that last line wraps onto a second line that is whole. Under the rows, in red, "Press Add to browser twice: a high-risk row is on." Then two buttons: Cancel as plain text and Add to browser filled. No line of text is cut and nothing overlaps.',
          action: 'Asked the panel the question an install of an Account with keys held elsewhere draws, through the test hook.',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Cancel')
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
