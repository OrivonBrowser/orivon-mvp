// Visual QA of what the Integrations work adds to the question panel: a risk chip on every row (Low grey, Medium amber,
// High red, Severe black on red with a stop icon, never green), the asker's score beside the origin, short fact lines, the
// line that says a high-risk row makes a button need two presses, a pick-one list, and the sheet for a code nothing provides. Each state is reached by asking the
// panel a question through the e2e build's test hook, in light and in dark, audited, compared with a machine-local pixel
// baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, readQuestion, readSwitches, stubNativeDialogs, switchRow, waitDoubleNote, waitQuestion } from '../support/question-support.js'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit, type FixtureServer } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import type { QuestionSpec } from '../../src/main/shell/question/question-spec.js'
import type { CodeGrantPlan } from '../../src/broker/use-contracts.js'
import { manifestWith } from '../../src/broker/tests/index.test-helpers.js'
import { codeGrantQuestion, describeCodeGrant } from '../../src/main/consent/code-grant-words.js'
import type { CodeFacts } from '../../src/main/consent/code-grant-words.js'
import { describeInstallPanel, installConsentQuestion } from '../../src/main/consent/install-consent-panel.js'
import { missingProviderQuestion } from '../../src/main/consent/missing-provider-sheet.js'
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

/** The question `orivon.use` asks for the Ethereum network: built by the same function the browser asks with, so what is drawn is what a site's first ask draws. */
function codeGrantQuestionFor (sendRisk: number): QuestionSpec {
  const group = (id: string, words: string, risk: number): CodeGrantPlan['codes'][number]['groups'][number] => ({ id, words, risk, section: 'read', alreadyGranted: false })
  const plan: CodeGrantPlan = {
    origin: 'https://bisq.eth',
    unasked: true,
    codes: [{ code: 'ETH_NET_0_1', known: true, declined: false, groups: [group('read', 'Read your Ethereum balances and contract state', 2), group('broadcast', 'Send transactions you have signed', sendRisk)] }]
  }
  const facts: CodeFacts = {
    title: 'Ethereum network',
    icon: 'code-network',
    learns: { read: 'the addresses and contracts this site asks about', broadcast: 'the transactions you send' },
    answeredBy: {
      read: { name: 'Helios', where: 'this computer', connection: { level: 2, by: 'Orivon' } },
      broadcast: { name: 'Helios', where: 'this computer', connection: { level: 2, by: 'Orivon' } }
    }
  }
  const softening = { enabled: true, firstPriorityLevel4: false, anyWarning: false }
  return codeGrantQuestion('bisq.eth', describeCodeGrant('bisq.eth', plan, () => facts, softening), { level: undefined, badge: { level: 4, by: 'Attila' } }, [])
}

/** The first-visit question of a site that asks for a permission and declares two codes: built by the same functions the browser asks with, so what is drawn is what a first visit draws. */
function firstVisitCodeQuestion (): QuestionSpec {
  const group = (id: string, words: string, risk: number): CodeGrantPlan['codes'][number]['groups'][number] => ({ id, words, risk, section: 'read', alreadyGranted: false })
  const plan: CodeGrantPlan = {
    origin: 'https://bisq.eth',
    unasked: true,
    codes: [
      { code: 'ETH_NET_0_1', known: true, declined: false, groups: [group('read', 'Read your Ethereum balances and contract state', 2), group('broadcast', 'Send transactions you have signed', 4)] },
      { code: 'WEB3_SCORE_0_1', known: true, declined: false, groups: [group('read', 'See what your Web3 Score provider says about sites', 2)] }
    ]
  }
  const network: CodeFacts = {
    title: 'Ethereum network',
    icon: 'code-network',
    learns: { read: 'the addresses and contracts this site asks about', broadcast: 'the transactions you send' },
    answeredBy: {
      read: { name: 'Helios', where: 'this computer', connection: { level: 2, by: 'Orivon' } },
      broadcast: { name: 'Helios', where: 'this computer', connection: { level: 2, by: 'Orivon' } }
    }
  }
  const score: CodeFacts = { title: 'Web3 Score', icon: 'code-score', learns: { read: 'the sites you ask about' }, answeredBy: { read: { name: 'Attila', where: 'the provider you chose', connection: { level: 3, by: 'Attila' } } } }
  const content = describeInstallPanel('https://bisq.eth', { ...manifestWith({ fs: {} }), name: 'Bisq' }, ['fs'], undefined, [], true, { plan, factsOf: (code) => code === 'ETH_NET_0_1' ? network : score })
  return installConsentQuestion(content.title, content, content.detail, { level: undefined, badge: { level: 4, by: 'Attila' } })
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

  it(`the code-grant question draws one row for each group of the code, who answers it, and what it learns (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the code-grant question for one code', async (check) => {
        await visit(app, chrome, `${server.origin}/`)
        await askDevQuestion(app, codeGrantQuestionFor(4))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the title names the site and the module', said.title === 'bisq.eth wants to use your Ethereum network', said.title)
        check('two rows on, a Low and a Medium chip, and the code under each', said.risks.join('|') === 'Low|Medium' && said.choices.length === 2, JSON.stringify(said))
        check('each row says who would answer it and how well connected that is', (await panel.locator('.q-choice-detail').allTextContents()).every((line) => line.startsWith('Answered by Helios (this computer) \u00b7 Connection L2 \u00b7 Orivon\nWhat it learns: ')))
        check('no line about pressing twice while no high-risk row is on', said.doubleNote === '')
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `use-prompt-one-code-${scheme}`, {
          expected: 'A question panel floats under the address pill, its top edge crossing into the toolbar. Its header names "bisq.eth" and, at the right end of the same line, a small green shield with "L4 · Attila". The title reads "bisq.eth wants to use your Ethereum network", with the message "Switch off anything you do not want it to use." and no other line under it. Two rows, each with a round network icon, its words ("Read your Ethereum balances and contract state", "Send transactions you have signed"), the code "ETH_NET_0_1" in small grey type, and two dim lines, "Answered by Helios (this computer) · Connection L2 · Orivon" and under it "What it learns: the addresses and contracts this site asks about" (the second row: "...the transactions you send"). At the right end of each row a rounded chip ("Low" grey, "Medium" on amber) and a switch that is on and filled. Below the rows three buttons: Not now and Allow on this site as plain text, Only this time filled. There is no line about pressing twice. Nothing is cut or overlaps.',
          action: 'Asked the panel the question orivon.use draws for a site that asks for the Ethereum network, through the test hook.',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Not now')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('Not now answers with the button that cancels', (await devQuestionResults(app))[0]?.response === 0)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the code-grant question with a high-risk row asks for two presses on the buttons that grant (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the code-grant question with a high-risk row', async (check) => {
        await visit(app, chrome, `${server.origin}/`)
        await askDevQuestion(app, codeGrantQuestionFor(8))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const note = await waitDoubleNote(panel, 'Press Only this time or Allow on this site twice: a high-risk row is on.')
        check('a high-risk row that starts on says which buttons need two presses', note === 'Press Only this time or Allow on this site twice: a high-risk row is on.', note)
        check('the rows read Low and High', (await readQuestion(panel)).risks.join('|') === 'Low|High')
        await panel.locator('.q-message').hover()
        await panel.locator('.q .btn-row .btn[data-button="2"]').hover()
        await panel.locator('.q .btn-row .btn[data-button="2"]').click()
        check('the first press waits: the button says Press again and nothing is answered', await waitFor(async () => (await panel.locator('.q .btn-row .btn[data-button="2"]').textContent()) === 'Press again') && (await devQuestionResults(app)).length === 0)
        await state(check, app, `use-prompt-red-armed-${scheme}`, {
          expected: 'The same panel as for a code with no high row, but the second row\'s chip reads "High" in red text on pale red, and a bold red-brown line "Press Only this time or Allow on this site twice: a high-risk row is on." sits just above the buttons, wrapping inside the panel. The filled button, which was Allow on this site, now reads "Press again" and has an outline around it (the first press has been made). The other two buttons keep their words. Both switches are on. Nothing overlaps and nothing is cut.',
          action: 'Asked the panel the question orivon.use draws for a code with a high-risk group and pressed Allow on this site once.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await panel.locator('.q .btn-row .btn[data-button="2"]').click().catch(() => undefined)
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('the second press answered with both rows left on', JSON.stringify((await devQuestionResults(app))[0]?.chosen) === JSON.stringify(['r0', 'r1']))
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
  it(`the first-visit question draws a row for each group of a declared code after the permission rows, every switch off (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the first-visit question with declared codes', async (check) => {
        await visit(app, chrome, `${server.origin}/`)
        await askDevQuestion(app, firstVisitCodeQuestion())
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the message asks what the site wants, and the origin is named once', said.message === 'This Web3site wants to:' && said.origin === 'https://bisq.eth', JSON.stringify(said))
        check('four rows: a permission, then the two groups of the network code and the score group', said.choices.length === 4 && said.risks.join('|') === 'Low|Low|Medium|Low', JSON.stringify(said))
        check('every switch starts off', (await readSwitches(panel)).every((row) => !row.on), JSON.stringify(await readSwitches(panel)))
        check('each code row says who would answer it and what it learns', (await panel.locator('.q-choice-detail').allTextContents()).slice(-3).every((line) => line.startsWith('Answered by ') && line.includes('\nWhat it learns: ')))
        check('no line about pressing twice while no row is high', said.doubleNote === '')
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `first-visit-code-rows-${scheme}`, {
          expected: 'A question panel floats under the address pill, its top edge crossing into the toolbar. Its header names "https://bisq.eth" and, at the right end of the same line, a small green shield with "L4 · Attila". Under it, in bold, "This Web3site wants to:", then a list of rows that scrolls (a thin scrollbar at its right edge). Each row has a round icon, its words, and at the right end a rounded chip and a switch that is off. The first row is "Store files in a private folder for this site on this device" with a grey "Low" chip. The second, "Read your Ethereum balances and contract state", has a network icon, the code "ETH_NET_0_1" in small grey type under its words, two dim lines "Answered by Helios (this computer) · Connection L2 · Orivon" and "What it learns: the addresses and contracts this site asks about", and a grey "Low" chip. The third row, "Send transactions you have signed" with the same code, is cut off by the bottom of the list. Below the list a dim line "This Web3site asked for these together; turning one off may break it.", then the dim lines \'Claims to be "Bisq".\' and "If you allow anything, Orivon keeps it offline: its checked files stay on this computer." (wrapping to two lines). At the bottom right two buttons: Close as plain text and Grant all filled. Both buttons sit inside the card with room below them; nothing at the card\'s lower edge is cut. There is no line about pressing twice, and no chip, switch or row is green.',
          action: 'Asked the panel the question a first visit draws for a site that asks for one permission and declares two codes, through the test hook.',
          ignore: [FIXTURE_ADDRESS]
        })
        await panel.locator('.q-choice-list').evaluate((list) => { list.scrollTop = list.scrollHeight })
        const bottom = await panel.evaluate(() => { const list = document.querySelector('.q-choice-list') as HTMLElement; return list.scrollTop + list.clientHeight >= list.scrollHeight - 1 })
        check('scrolling the rows to the end shows the last row, and the buttons stay in view', bottom && (await panelFits(panel)).fits)
        await state(check, app, `first-visit-code-rows-scrolled-${scheme}`, {
          expected: 'The same panel with its list of rows scrolled to the end. The rows now in view are "Send transactions you have signed" (network icon, the code "ETH_NET_0_1", the dim line "Answered by Helios (this computer) · Connection L2 · Orivon" and "What it learns: the transactions you send", an amber "Medium" chip) and "See what your Web3 Score provider says about sites" (a score icon, the code "WEB3_SCORE_0_1", the dim lines "Answered by Attila (the provider you chose) · Connection L3 · Attila" and "What it learns: the sites you ask about", a grey "Low" chip). Every switch is off. The lines below the list and the Close and Grant all buttons are in the same place as before, inside the card.',
          action: 'Scrolled the rows of the same question to the end.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await switchRow(panel, 'use1')
        await answerQuestion(app, 'Close')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('Close answers with the rows switched on, named as the browser reads them', JSON.stringify((await devQuestionResults(app))[0]?.chosen) === JSON.stringify(['use1']), JSON.stringify((await devQuestionResults(app))[0]))
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
  it(`the missing-provider sheet offers Explore beside a selected Not now, and in a private window says nothing can be added (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual states of the missing-provider sheet', async (check) => {
        await visit(app, chrome, `${server.origin}/`)
        const request = { code: 'BTC_NET_0_1', title: 'Bitcoin network', origin: 'https://bisq.eth', isPrivate: false }
        await askDevQuestion(app, missingProviderQuestion(request, []))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the title names the site, the module and the code', said.title === 'https://bisq.eth needs Bitcoin network (BTC_NET_0_1). Your browser has none yet.', said.title)
        check('two entries with Not now selected, and Cancel and Continue', said.options.join('|') === 'Look for one in Explore|Not now' && said.picked === 'Not now' && said.buttons.join('|') === 'Cancel|Continue', JSON.stringify(said))
        await panel.locator('.q-option[data-option="explore"]').click()
        check('picking Explore moves the selection', await waitFor(async () => (await readQuestion(panel)).picked === 'Look for one in Explore'))
        await panel.locator('.q-option[data-option="not-now"]').click()
        check('picking Not now moves it back', await waitFor(async () => (await readQuestion(panel)).picked === 'Not now'))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `missing-provider-sheet-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its header names "https://bisq.eth" and there is no score badge. The heading reads "https://bisq.eth needs Bitcoin network (BTC_NET_0_1). Your browser has none yet." and under it the line "Choose what to do about it." Then two radio rows, one under another, each with a round radio button and its words: "Look for one in Explore" with the dim line "Opens Explore in a new tab, searching for BTC_NET_0_1." under it, and "Not now". Exactly one radio is filled and its row has an accent outline and a faint accent wash: "Not now", the second. No row has a chip or a badge. Below, two buttons, Cancel (outlined) and Continue (filled). There is no line about pressing twice. Nothing is cut or overlaps.',
          action: 'Asked the panel the question the missing-provider sheet draws for a site that needs the Bitcoin network, through the test hook, picked Explore and then Not now again.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Continue')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('Continue answers with the entry picked', (await devQuestionResults(app))[0]?.option === 'not-now')

        await askDevQuestion(app, missingProviderQuestion({ ...request, isPrivate: true }, []))
        const notice = await waitQuestion(app)
        await notice.waitForSelector('.q:not(.arming)')
        const told = await readQuestion(notice)
        check('a private window says integrations cannot be added and has one button', told.message === 'Integrations cannot be added in a private window.' && told.buttons.join('|') === 'OK' && told.options.length === 0, JSON.stringify(told))
        await state(check, app, `missing-provider-sheet-private-${scheme}`, {
          expected: 'A small question panel under the address pill. Its header names "https://bisq.eth". The heading reads "https://bisq.eth needs Bitcoin network (BTC_NET_0_1). Your browser has none yet." and under it, in bold, "Integrations cannot be added in a private window." There are no radio rows, no switches and no chips. One button, OK, at the right end. Nothing is cut or overlaps.',
          action: 'Asked the panel the question the missing-provider sheet draws in a private window, through the test hook.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'OK')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 2)).toBe(true)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
