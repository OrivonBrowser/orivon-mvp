// Visual QA of what the Integrations work adds to the question panel: a risk chip on every row (Low grey, Medium amber,
// High red, Severe black on red with a stop icon, never green), the asker's score beside the origin, short fact lines, the
// line that says a high-risk row makes a button need two presses, and a pick-one list. Each state is reached by asking the
// panel a question through the e2e build's test hook, in light and in dark, audited, compared with a machine-local pixel
// baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, readQuestion, stubNativeDialogs, switchRow, waitDoubleNote, waitQuestion } from '../support/question-support.js'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit, type FixtureServer } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import type { QuestionSpec } from '../../src/main/shell/question/question-spec.js'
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

/** The panel's card sits whole inside its own view: nothing is clipped at an edge and nothing scrolls. */
async function panelFits (panel: Page): Promise<{ fits: boolean, detail: string }> {
  const m = await panel.evaluate(() => {
    const card = (document.querySelector('.q') as HTMLElement).getBoundingClientRect()
    const root = document.documentElement
    return { left: card.left, top: card.top, right: window.innerWidth - card.right, bottom: window.innerHeight - card.bottom, scrolls: root.scrollHeight > root.clientHeight || root.scrollWidth > root.clientWidth }
  })
  return { fits: m.left >= 0 && m.top >= 0 && m.right >= 0 && m.bottom >= 0 && !m.scrolls, detail: JSON.stringify(m) }
}

/** The colour the badge's shield is drawn in, as the page computes it. */
const shieldColour = async (panel: Page): Promise<string> => await panel.evaluate(() => getComputedStyle(document.querySelector('.q-badge .web3-shield') as Element).color)

/** One row of each level, the first on, as a code-grant question draws them; the buttons that grant turn double-press while a high or severe row is on. */
function riskQuestion (badge: QuestionSpec['badge']): QuestionSpec {
  return {
    kind: 'consent',
    origin: 'bisq.eth',
    ...(badge === undefined ? {} : { badge }),
    message: 'bisq.eth wants to use things from your browser',
    choices: [
      { id: 'read', icon: 'fs', message: 'Read your Ethereum balances', tag: 'ETH_NET_0_1_READONLY', risk: 'low', on: true },
      { id: 'sign', icon: 'id', message: 'Sign messages with your account', risk: 'medium', on: true },
      { id: 'send', icon: 'secrets', message: 'Send transactions you have signed', risk: 'high' },
      { id: 'wipe', icon: 'fs', message: 'Erase everything this site keeps', tag: 'STORAGE_0_1_WIPE', risk: 'severe' }
    ],
    facts: ['What it learns: the addresses and contracts this site asks about'],
    buttons: ['Not now', 'Only this time', 'Allow on this site'],
    cancelId: 0,
    guarded: [1, 2],
    doublePressWhenRisky: [1, 2],
    focus: 'dialog'
  }
}

const OPTIONS_QUESTION: QuestionSpec = {
  kind: 'consent',
  origin: 'bisq.eth',
  badge: { level: 4, by: 'Attila' },
  title: 'bisq.eth needs Monero support',
  message: 'It asks for XMR_0_1 and your browser has none yet. Pick who answers it.',
  options: [
    { id: 'own', message: 'Use the site\'s own', detail: 'Runs only inside bisq.eth', tag: 'Score L3' },
    { id: 'xmr', message: 'Monero by xmr.eth', detail: 'Added to the browser, from Explore', tag: 'Score L4' },
    { id: 'cake', message: 'Cake by cake.eth', detail: 'Added to the browser, from Explore', tag: 'Score L3' }
  ],
  buttons: ['Not now', 'Use'],
  cancelId: 0,
  guarded: [1],
  focus: 'dialog'
}

for (const scheme of SCHEMES) {
  it(`the question panel shows a risk chip on every row, the asker's score, and the double press a high-risk row asks for (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual states of the question panel with risk rows', async (check) => {
        await visit(app, chrome, `${server.origin}/`)

        await askDevQuestion(app, riskQuestion({ level: 4, by: 'Attila' }))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('four rows with the chips Low, Medium, High and Severe, and the asker\'s score beside the origin', said.risks.join('|') === 'Low|Medium|High|Severe' && said.badge === 'L4 · Attila', JSON.stringify(said))
        check('no line about double presses while no high-risk row is on', said.doubleNote === '')
        check('a Level 4 shield is drawn green', await shieldColour(panel) === 'rgb(21, 128, 61)', await shieldColour(panel))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `question-risk-rows-${scheme}`, {
          expected: 'A question panel floats under the address pill, its top edge crossing into the toolbar. Its header names "bisq.eth" and, at the right end of the same line, a small green shield with "L4 · Attila". Under the message "bisq.eth wants to use things from your browser" there is one dim line "What it learns: the addresses and contracts this site asks about", then four rows. Each row has a round icon, its words, a switch at the right end (the first two on, the last two off) and, left of the switch, a rounded chip: "Low" grey, "Medium" on amber, "High" red text on pale red, and "Severe" black on solid red with a small octagon stop icon before the word. The first and last rows have a small grey code under their words ("ETH_NET_0_1_READONLY", "STORAGE_0_1_WIPE"). All four rows are visible at once with no scrollbar. No chip, row or text is green. Below the rows three buttons: Not now and Allow on this site as plain text, and Only this time filled. There is no line about pressing twice. Nothing is cut or overlaps, and the chips are readable in this colour scheme.',
          action: 'Visited a loopback page and asked the panel a question with a row of each risk level, through the test hook.',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Not now')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)

        await askDevQuestion(app, riskQuestion({ level: 1, by: 'Attila' }))
        const armed = await waitQuestion(app)
        await armed.waitForSelector('.q:not(.arming)')
        check('a Level 1 shield is drawn red', await shieldColour(armed) === 'rgb(185, 28, 28)' && (await readQuestion(armed)).badge === 'L1 \u00b7 Attila', await shieldColour(armed))
        await switchRow(armed, 'wipe')
        const note = await waitDoubleNote(armed, 'Press Only this time or Allow on this site twice: a high-risk row is on.')
        check('switching the severe row on says which buttons need two presses', note === 'Press Only this time or Allow on this site twice: a high-risk row is on.', note)
        await armed.locator('.q-message').hover()
        await armed.locator('.q .btn-row .btn[data-button="2"]').hover()
        await armed.locator('.q .btn-row .btn[data-button="2"]').click()
        check('the first press waits: the button says Press again and nothing is answered', await waitFor(async () => (await armed.locator('.q .btn-row .btn[data-button="2"]').textContent()) === 'Press again') && (await devQuestionResults(app)).length === 1)
        await state(check, app, `question-risk-armed-${scheme}`, {
          expected: 'The same panel with a red Level 1 shield and "L1 · Attila" at the right end of the header. The Severe row is now switched on (its switch is on and filled), and a bold red-brown line "Press Only this time or Allow on this site twice: a high-risk row is on." sits just above the buttons, wrapping inside the panel. Allow on this site, shown as plain text at the right end, now reads "Press again" with an outline around it (the first press has been made); Only this time stays filled. The Not now button keeps its words. Nothing overlaps and nothing is cut.',
          action: 'Switched the Severe row on and pressed Allow on this site once.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await armed.locator('.q .btn-row .btn[data-button="2"]').click().catch(() => undefined)
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 2)).toBe(true)
        check('the second press answered with the rows left on', JSON.stringify((await devQuestionResults(app))[1]?.chosen) === JSON.stringify(['read', 'sign', 'wipe']))
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)

  it(`the question panel shows a pick-one list with one entry selected (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the question panel with a pick-one list', async (check) => {
        await visit(app, chrome, `${server.origin}/`)
        await askDevQuestion(app, OPTIONS_QUESTION)
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('three entries, the first selected', said.options.length === 3 && said.picked === 'Use the site\'s own', JSON.stringify(said))
        await panel.locator('.q-option[data-option="xmr"]').click()
        check('picking the second moves the selection', await waitFor(async () => (await readQuestion(panel)).picked === 'Monero by xmr.eth'))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `question-options-${scheme}`, {
          expected: 'A question panel under the address pill. Its header names "bisq.eth" with a green shield and "L4 · Attila" at the right end. The title "bisq.eth needs Monero support" and the message "It asks for XMR_0_1 and your browser has none yet. Pick who answers it." Then three radio rows, one under another, each with a round radio button, its words and a dim line under them, and a small grey rounded badge at the right end ("Score L3", "Score L4", "Score L3"). Exactly one radio is filled and its row has an accent outline and a faint accent wash: the second, "Monero by xmr.eth". The other two rows are plain. Below, two buttons, Not now (outlined) and Use (filled). There is no chip and no line about pressing twice. Nothing is cut or overlaps.',
          action: 'Asked the panel a question with three options, through the test hook, and picked the second.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Use')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('Use answers with the picked option', (await devQuestionResults(app))[0]?.option === 'xmr')
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
