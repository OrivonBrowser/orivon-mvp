// Visual QA of what the Integrations work adds to the question panel: a risk chip on every row (Low grey, Medium amber,
// High red, Severe black on red with a stop icon, never green), the asker's score beside the origin, short fact lines, the
// line that says a high-risk row makes a button need two presses, a pick-one list, and the sheet for a code nothing provides;
// and of orivon://settings/integrations with the network nodes (an ordered list under a code, a row switched off, a code nobody
// answers) and the link schemes (a built-in and an installed integration for one scheme, and what going back looks like),
// and of the site info popover's Uses page, reached by a site's real asks. A question is asked through the e2e build's
// test hook and the page's rows are described through its own, in light and in dark, audited, compared with a machine-local
// pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The address pill's
// status chip is drawn while a .eth name's resolution is held.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { askHeldNameAgain, chipReads } from '../support/integration-chip-support.js'
import { loadingColumnMasks } from '../support/loading-screen-masks.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, panelFits, readQuestion, readSwitches, stubNativeDialogs, switchRow, waitDoubleNote, waitQuestion } from '../support/question-support.js'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit, type FixtureServer } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { DOUBLE_PRESS_MS, type QuestionSpec } from '../../src/main/shell/question/question-spec.js'
import type { CodeGrantPlan } from '../../src/broker/use-contracts.js'
import { manifestWith } from '../../src/broker/tests/index.test-helpers.js'
import { codeGrantQuestion, describeCodeGrant } from '../../src/main/consent/code-grant-words.js'
import type { CodeFacts } from '../../src/main/consent/code-grant-words.js'
import { describeInstallPanel, installConsentQuestion } from '../../src/main/consent/install-consent-panel.js'
import { hidInstallQuestion, installQuestion } from '../support/install-question-support.js'
import { missingProviderQuestion } from '../../src/main/consent/missing-provider-sheet.js'
import { linkPickerQuestion } from '../../src/main/shell/link-picker-question.js'
import type { ElectronApplication, Locator } from 'playwright'
import type { Integration } from '../../src/contracts/index.js'
import { ALL_BUILT_INS, MINE, CODE, FEEDS, builtIn, describeBuiltIns, installedRow, namesUnder, openIntegrations, redraw, rowFacts, rowNamed, seedInstalled, scrollSidebarTo, servedNamesUnder, turnOff } from '../support/integrations-page-support.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { declarationHashOf } from '../../src/loader/manifest/integrations.js'
import { serializeBuiltInChoices } from '../../src/main/integrations/entry-codec.js'
import { searchSource } from '../../src/main/integrations/builtins/search.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { feedCid, feedText } from '../integrations/catalogue-support.js'
import { askUseTracked, closeSiteInfo, dismissMissingProviderSheet, leaveBitcoinUnprovided, NAMED_HOST_RULES, openSiteInfo, readUses, registerBareSite, startAppServer, underName } from '../integrations/use-support.js'

/** The address text of a fixture page: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }
/** The tab's loading ring turns. */
const TAB_ICON: Rect = { x: 10, y: 8, width: 30, height: 26 }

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

/**
 * Presses `button` until the panel has given `answers` answers. A double press counts only when its second press comes within the
 * panel's window of the first, and the screenshot of the armed state is taken in between: a loaded machine can outlast the window, and
 * then the press only arms the button again, so it is pressed once more.
 */
async function pressToAnswer (app: ElectronApplication, button: Locator, answers: number): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    await button.click().catch(() => undefined)
    if (await waitFor(async () => (await devQuestionResults(app)).length === answers, Math.floor(DOUBLE_PRESS_MS / 3))) return true
  }
  return await waitFor(async () => (await devQuestionResults(app)).length === answers, 4_000)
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

/** The question a bitcoin: link raises when three apps can take it: built by the function the browser asks with. */
const LINK_PICKER_QUESTION: QuestionSpec = linkPickerQuestion(
  { scheme: 'bitcoin', url: 'bitcoin:bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4?amount=0.001&label=Shop', origin: 'https://shop.example' },
  [{ origin: 'https://alpha.example', name: 'Alpha wallet' }, { origin: 'https://beta.example', name: 'Beta wallet' }, { origin: 'https://gamma.example', name: 'Gamma wallet' }]
)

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
  const score: CodeFacts = { title: 'Web3 Score', icon: 'code-score', learns: { read: 'the sites you ask about' }, answeredBy: { read: { name: 'Attila', where: 'the Web3 Score providers you have on', connection: { level: 3, by: 'Attila' } } } }
  const content = describeInstallPanel('https://bisq.eth', { ...manifestWith({ fs: {} }), name: 'Bisq' }, ['fs'], undefined, [], true, { plan, factsOf: (code) => code === 'ETH_NET_0_1' ? network : score })
  return installConsentQuestion(content.title, content, content.detail, { level: undefined, badge: { level: 4, by: 'Attila' } })
}

/** The first-visit question of a site that declares three versions of the IPFS standard: the groups the versions word and answer alike are one row, built by the same functions the browser asks with. */
function mergedCodeQuestion (): QuestionSpec {
  const group = (id: string, words: string, risk: number): CodeGrantPlan['codes'][number]['groups'][number] => ({ id, words, risk, section: 'read', alreadyGranted: false })
  const groups = [group('read', 'Read files from IPFS', 2), group('store', 'Keep files on this computer through IPFS', 4)]
  const plan: CodeGrantPlan = {
    origin: 'https://bisq.eth',
    unasked: true,
    codes: ['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3'].map((code) => ({ code, known: true, declined: false, groups }))
  }
  const answer = { name: 'Orivon IPFS node', where: 'this computer', connection: { level: 2, by: 'Orivon' } } as const
  const files: CodeFacts = { title: 'IPFS', icon: 'code-storage', learns: { read: 'the content ids and paths the site asks for', store: 'the files the site adds' }, answeredBy: { read: answer, store: answer } }
  const content = describeInstallPanel('https://bisq.eth', { ...manifestWith({ fs: {} }), name: 'Bisq' }, ['fs'], undefined, [], true, { plan, factsOf: () => files })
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
        expect(await pressToAnswer(app, armed.locator('.q .btn-row .btn[data-button="2"]'), 2)).toBe(true)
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

  it(`the link picker lists the apps that can take a link, then the system's app selected, with the box for Always (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the link picker', async (check) => {
        await visit(app, chrome, `${server.origin}/`)
        await askDevQuestion(app, LINK_PICKER_QUESTION)
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the heading names the scheme, the link is shown, and the page asking is in the header', said.title === 'Open bitcoin: link with' && said.message.startsWith('bitcoin:bc1q') && said.origin.includes('shop.example'), JSON.stringify(said))
        check('three apps then the system\'s app, which is selected, and Cancel and Open', said.options.join('|') === 'Alpha wallet|Beta wallet|Gamma wallet|Your system\'s app' && said.picked === 'Your system\'s app' && said.buttons.join('|') === 'Cancel|Open', JSON.stringify(said))
        await panel.locator('.q-option[data-option="app-2"]').click()
        check('picking the third app moves the selection', await waitFor(async () => (await readQuestion(panel)).picked === 'Gamma wallet'))
        await panel.check('.q-check input')
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `external-link-picker-${scheme}`, {
          expected: 'A question panel under the address pill. Its header names "shop.example". The heading reads "Open bitcoin: link with" and under it the whole link, "bitcoin:bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4?amount=0.001&label=Shop". Then four radio rows, one under another: "Alpha wallet" with the dim line "https://alpha.example", "Beta wallet" with "https://beta.example", "Gamma wallet" with "https://gamma.example", and "Your system\'s app" with "Asked about every time." Exactly one radio is filled and its row has an accent outline and a faint accent wash: the third, "Gamma wallet". Below the rows a ticked box "Always use the one I pick for bitcoin: links", then two buttons, Cancel (outlined) and Open (filled). There is no chip, no badge and no line about pressing twice. Nothing is cut or overlaps.',
          action: 'Asked the panel the question a bitcoin: link raises when three apps can take it, through the test hook, picked the third app and ticked Always.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Open')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        const answered = (await devQuestionResults(app))[0]
        check('Open answers with the app picked and Always ticked', answered?.option === 'app-2' && answered.checkboxChecked, JSON.stringify(answered))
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
        check('two rows on, a Medium and a Low chip, the broadest first, and the code under each', said.risks.join('|') === 'Medium|Low' && said.choices.length === 2, JSON.stringify(said))
        check('each row says who would answer it and its integration level', (await panel.locator('.q-choice-detail').allTextContents()).every((line) => line.startsWith('Answered by Helios (this computer) \u00b7 Integration L2 \u00b7 Orivon\nWhat it learns: ')))
        check('no line about pressing twice while no high-risk row is on', said.doubleNote === '')
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `use-prompt-one-code-${scheme}`, {
          expected: 'A question panel floats under the address pill, its top edge crossing into the toolbar. Its header names "bisq.eth" and, at the right end of the same line, a small green shield with "L4 · Attila". The title reads "bisq.eth wants to use your Ethereum network", with the message "Switch off anything you do not want it to use." and no other line under it. Two rows, each with a round network icon, its words ("Send transactions you have signed", then "Read your Ethereum balances and contract state"), the code "ETH_NET_0_1" in small grey type, and two dim lines, "Answered by Helios (this computer) · Integration L2 · Orivon" and under it "What it learns: the transactions you send" (the second row: "...the addresses and contracts this site asks about"). At the right end of each row a rounded chip ("Medium" on amber, then "Low" grey) and a switch that is on and filled. Below the rows three buttons: Not now and Allow on this site as plain text, Only this time filled. There is no line about pressing twice. Nothing is cut or overlaps.',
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
        check('the rows read High and Low, the broadest first', (await readQuestion(panel)).risks.join('|') === 'High|Low')
        await panel.locator('.q-message').hover()
        await panel.locator('.q .btn-row .btn[data-button="2"]').hover()
        await panel.locator('.q .btn-row .btn[data-button="2"]').click()
        check('the first press waits: the button says Press again and nothing is answered', await waitFor(async () => (await panel.locator('.q .btn-row .btn[data-button="2"]').textContent()) === 'Press again') && (await devQuestionResults(app)).length === 0)
        await state(check, app, `use-prompt-red-armed-${scheme}`, {
          expected: 'The same panel as for a code with no high row, but the first row\'s chip reads "High" in red text on pale red, and a bold red-brown line "Press Only this time or Allow on this site twice: a high-risk row is on." sits just above the buttons, wrapping inside the panel. The filled button, which was Allow on this site, now reads "Press again" and has an outline around it (the first press has been made). The other two buttons keep their words. Both switches are on. Nothing overlaps and nothing is cut.',
          action: 'Asked the panel the question orivon.use draws for a code with a high-risk group and pressed Allow on this site once.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        expect(await pressToAnswer(app, panel.locator('.q .btn-row .btn[data-button="2"]'), 1)).toBe(true)
        check('the second press answered with both rows left on', JSON.stringify((await devQuestionResults(app))[0]?.chosen) === JSON.stringify(['r0', 'r1']))
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)

  it(`orivon://settings/integrations lists the network nodes in their order, with one switched off and a code nobody answers (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(MINE, CODE)]) } })
    try {
      await runPhase('visual state of the network nodes on the Integrations page', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, '/type/network-node')
        await rowNamed(page, 'Beta feed').locator('.switch').click()
        check('the second row reads Off', await waitFor(async () => (await rowNamed(page, 'Beta feed').locator('.row-health').textContent()) === 'Off'))
        check('the four rows are in order under the code', (await namesUnder(page, FEEDS)).join() === 'Alpha feed,Beta feed,Gamma feed,My feed', (await namesUnder(page, FEEDS)).join())
        check('the browser\'s Chainlink prices ends the list as a row that serves the code', (await servedNamesUnder(page, FEEDS)).join() === 'Chainlink prices', (await servedNamesUnder(page, FEEDS)).join())
        // The browser ships rows of its own above these, so the list is scrolled to the group the state is about.
        await page.locator('h3.group-head', { hasText: FEEDS }).evaluate((heading) => { heading.scrollIntoView({ block: 'start' }); document.querySelector('.content')?.scrollBy(0, -96) })
        await scrollSidebarTo(page)
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-network-nodes-${scheme}`, {
          expected: 'orivon://settings/integrations is open on "Nodes", scrolled down so that its line and the small grey heading "Price nodes" stand at the top of the pane (the page\'s own heading "Integrations", the link "Integrations" and the title "Nodes" are scrolled out of view above them); the window, its tab strip and the address "orivon://settings/integrations/type/network-node" stay as they are. In the Settings sidebar the one line "Integrations" (a network glyph) is highlighted with a small orange dot at its right end, and no line is nested under it. Directly under "Price nodes" the heading "Bitcoin price · BTC_PRICE_0_1" holds five rows one under another: each of the first four has a grip of six dots at its left, the number 1 to 4, a round coloured letter tile, the name ("Alpha feed", "Beta feed", "Gamma feed", "My feed") over a small grey line ("Built in" for the first three, "site.example" for the last), a small grey "Web?" mark (a grey dot before the word, as no provider has judged these rows), a status ("Working", "Off", "Working", "Working") with a small coloured dot, a switch (on and filled, except the second, which is off) and a round "more" button with three dots at the right end. The fifth row is "Chainlink prices" over "Built in" and a second line "Uses ETH_NET_0_1_READONLY: nothing answers it", with "Uses" in grey and the rest, from the code on, in amber (a dark amber in the light scheme) like the status, because this run keeps the light client off, with the blue hexagon of Chainlink in place of a letter tile, the same grey "Web?" mark, the amber status "Needs setup: no Ethereum node" read in full on two lines beside its orange dot, the dot level with the first line, a switch that is on and the "more" button like the others, and an empty column where the grip and the number would be, because its place is under the Ether price. The second row is drawn dimmer than the others, and no row is lit as if the pointer were on it. Under the five rows a small link "Back to built-in" at the left (the second row is off, so there is something to go back to). Below the link comes the heading "Ether price · ETH_PRICE_0_1" over one row, "Chainlink prices" again, drawn as in the group above (a grip and the number 1 at its left, the blue hexagon, "Built in" and the line "Uses ETH_NET_0_1_READONLY: nothing answers it", the same grey "Web?" mark, the amber status "Needs setup: no Ethereum node" on two lines and a switch that is on), then the small grey heading "Network nodes" with the heading "IPFS · IPFS_0_1" directly under it, over one built-in row with the teal cube of the IPFS node and the same grey "Web?" mark, cut off at the foot of the window. There is no "Add from a site" button. Rows share the same left and right edges, nothing overlaps and nothing is cut',
          action: 'Described three built-ins for one code, started with an installed integration for it, opened orivon://settings/integrations and switched the second built-in off.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://settings/integrations reads a row Orivon turned off with its reason, a Remove in place of the switch, and no way to turn it on (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(MINE, CODE)]) } })
    try {
      await runPhase('visual state of a row Orivon turned off on the Integrations page', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, '/type/network-node')
        await turnOff(app, { 'https://site.example#mine': 'It sent addresses away.', 'builtin:beta-feed': 'Its provider was compromised.' })
        await redraw(page)
        check('the installed row reads why Orivon turned it off', (await rowNamed(page, 'My feed').locator('.row-health').textContent()) === 'Turned off by Orivon: It sent addresses away.')
        check('only the two rows Orivon left on have a switch', (await page.locator('.irow', { hasText: /feed/ }).locator('.switch').count()) === 2)
        check('only the installed row has a Remove', (await page.getByRole('button', { name: /^Remove/ }).count()) === 1)
        await page.locator('h3.group-head', { hasText: FEEDS }).evaluate((heading) => { heading.scrollIntoView({ block: 'start' }); document.querySelector('.content')?.scrollBy(0, -96) })
        await scrollSidebarTo(page)
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-turned-off-${scheme}`, {
          expected: 'orivon://settings/integrations is open on "Nodes", scrolled down so that its line and the small grey heading "Price nodes" stand at the top of the pane (the title "Nodes" is just out of view above them). Directly under "Price nodes" the heading "Bitcoin price · BTC_PRICE_0_1" holds five rows one under another, the first four each with a grip, its number 1 to 4, a round letter tile, its name ("Alpha feed", "Beta feed", "Gamma feed", "My feed") over a small grey line ("Built in" for the first three, "site.example" for the last) and a round "more" button at the right end. "Alpha feed" and "Gamma feed" read "Working" with a green dot and have an on switch. "Beta feed" reads "Turned off by Orivon: Its provider was compromised." and "My feed" reads "Turned off by Orivon: It sent addresses away.", each in full-strength text (not dimmed like an off row) that wraps onto a second line inside the same status column as the other rows, with a grey dot level with its first line, never green; neither has a switch. "My feed" has a small red-outlined button "Remove" where a switch would be; "Beta feed" has nothing there. The fifth row is "Chainlink prices" over "Built in" and a second line "Uses ETH_NET_0_1_READONLY: nothing answers it", with "Uses" in grey and the rest, from the code on, in amber (a dark amber in the light scheme) like the status, because this run keeps the light client off, with the blue hexagon of Chainlink in place of a letter tile, the amber status "Needs setup: no Ethereum node" read in full on two lines beside its orange dot, the dot level with the first line, an on switch and the "more" button, and an empty column where the grip and the number would be, because it is stored under the Ether price. Below the box comes the heading "Ether price · ETH_PRICE_0_1" over the same Chainlink prices row, with a grip and the number 1 and the same amber status and switch, then the small grey heading "Network nodes" with "IPFS · IPFS_0_1" directly under it, over one built-in row with the teal cube of the IPFS node, and the heading "Swarm · SWARM_0_1" over the top of its row, cut off at the foot of the window. In the Settings sidebar the one line "Integrations" (a network glyph) is highlighted with a small orange dot at its right end, since integrations need the person, and no line is nested under it. No row is lit as if the pointer were on it, rows share the same left and right edges, nothing overlaps and nothing is cut.',
          action: 'Described three built-ins for one code, started with an installed integration for it, opened orivon://settings/integrations, marked the second built-in and the installed integration as turned off by Orivon, and drew the page again.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://settings/integrations lists the link schemes with the active one marked and what going back says (${scheme})`, async () => {
    const seedbox: Integration = { type: 'link-scheme', id: 'seedbox', name: 'Seedbox', schemes: ['magnet'] }
    const relay: Integration = { type: 'link-scheme', id: 'relay-client', name: 'Relay client', schemes: ['nostr'] }
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(seedbox, 'magnet'), installedRow(relay, 'nostr', 'https://relay.example')], [], [builtIn('Torrents in Orivon', 'link-scheme', 'magnet')]) }
    })
    try {
      await runPhase('visual state of the link schemes on the Integrations page', async (check) => {
        await describeBuiltIns(app, [builtIn('Torrents in Orivon', 'link-scheme', 'magnet')])
        const page = await openIntegrations(app, chrome, '/type/link-scheme')
        await rowNamed(page, 'Seedbox').getByRole('button', { name: 'Make Seedbox the default' }).click()
        check('Seedbox reads Default', await waitFor(async () => (await rowNamed(page, 'Seedbox').locator('.default-badge').count()) === 1))
        check('Relay client, the only app for its scheme, reads Default from the start', await rowNamed(page, 'Relay client').locator('.default-badge').count() === 1)
        await page.mouse.move(1230, 420)
        check('each group offers its way back: the built-in, and asking each time', (await page.locator('.back-to').allTextContents()).join('|') === 'Back to built-in|Ask each time', (await page.locator('.back-to').allTextContents()).join('|'))
        const bitcoin = JSON.stringify(await rowFacts(page, 'bitcoin: links'))
        check('the bitcoin group, which stands under the window, reads the payment sheet as the Default one and "Ask each time" with Make default, each with the Orivon mark', bitcoin === JSON.stringify([{ name: 'Orivon payment sheet (built in)', origin: 'Built in', health: 'Working', badge: 1, makeDefault: false, orivonMark: 1 }, { name: 'Ask each time', origin: 'Built in', health: 'Not the one in use', badge: 0, makeDefault: true, orivonMark: 1 }]), bitcoin)
        await state(check, app, `integrations-link-schemes-${scheme}`, {
          expected: 'orivon://settings/integrations/type/link-scheme is open on "Link schemes". In the Settings sidebar the one line "Integrations" (a network glyph) is highlighted at the foot of the list with a small orange dot at its right end, and no line is nested under it. The pane shows the page\'s heading "Integrations" with its grey line and the button "Add from a site..." at the right, under them a small link "Integrations" in the accent colour with a chevron pointing left before it, then the title "Link schemes" and the sentence "Links such as mailto: and magnet: open in the one you choose here, or the browser asks each time." Groups, each under a small heading. "magnet: links" holds three rows: "Seedbox" (small grey "site.example", status "Working") with a green "Default" badge where a button would be, then "Torrents in Orivon" and "Ask each time" (small grey "Built in", status "Not the one in use" with a grey dot), each with a small outlined button "Make default"; no row is lit as if the pointer were on it; each row ends with a round "more" button. Under that group a small link "Back to built-in". "nostr: links" holds "Relay client" ("relay.example", "Working") with the green "Default" badge, then "Ask each time" with "Make default", and under it a small link "Ask each time". A third group, "bitcoin: links", has only its small heading at the foot of the window, with the top edge of its first row, "Orivon payment sheet (built in)" ("Built in", "Working", the green "Default" badge), showing under it; that row and the "Ask each time" row with "Make default" after it are below the window, so the page is read for them: the payment sheet row says "Built in", "Working", wears the green "Default" badge and the round blue Orivon mark, and the "Ask each time" row has "Make default" and the same mark. There is no grip and no number on the rows (the choice is one, not an order) and no switch. The rows of "Ask each time" carry the round blue Orivon mark where the other rows have a coloured letter tile (the payment sheet row\'s mark is below the window and is read from the page). Nothing overlaps and nothing is cut except by the window edge.',
          action: 'Described one built-in for the magnet scheme, started with an installed integration for magnet and one for nostr, opened the Link schemes list and pressed Make default on the one for magnet.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the install question draws the integration's own grants, the codes it uses, the score and the tests that ran (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the install question', async (check) => {
        await visit(app, chrome, `${server.origin}/`)
        await askDevQuestion(app, installQuestion())
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the title names the integration', said.title === 'Add Attila Score to your browser?', said.title)
        check('three rows, the Web3 Score provider\'s own grant first', said.choices.length === 3 && said.choices[0]?.startsWith('Web3 Score provider: judges every site you visit') === true, JSON.stringify(said))
        check('the score badge sits beside the origin', said.badge === 'L3 \u00b7 Attila', said.badge)
        check('the buttons are Cancel and Add to browser', said.buttons.join('|') === 'Cancel|Add to browser', JSON.stringify(said.buttons))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `integration-install-prompt-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its header names "https://score.example" and, at the right end of the same line, a small amber shield outline with "L3 · Attila". The title reads "Add Attila Score to your browser?" and the message "Attila Score from https://score.example will be used by your browser for every site." Two dim fact lines, "Web3 Score: L3 by Attila" and "Checked: 12 tests passed". Three rows, each with a small icon at the left, its words and a rounded risk chip at the right: "Web3 Score provider: judges every site you visit" and "Ethereum network (read) · answered by Helios" carry the dim word "Required" under their words and have no switch, and "Runs while the browser runs" has a switch that is on and filled. Under "Ethereum network (read)" there is the code "ETH_NET_0_1_READONLY" in small grey type and two dim lines, "Read your Ethereum balances and contract state" and "Answered by Helios (this computer)". Below the rows two buttons: Cancel as plain text and Add to browser filled. There is no line about pressing twice. Nothing is cut or overlaps.',
          action: 'Asked the panel the question an install of a Web3 Score provider draws, through the test hook.',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Cancel')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('Cancel answers with the button that cancels', (await devQuestionResults(app))[0]?.response === 0)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the install question draws the USB row of a hardware wallet's Account in the broad grants' red, with what a device is asked (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the install question with a USB row', async (check) => {
        await visit(app, chrome, `${server.origin}/`)
        await askDevQuestion(app, hidInstallQuestion())
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the Account\'s own row comes first and the USB row names the vendor', said.choices.length === 2 && said.choices[1]?.startsWith('Use USB devices that match: Ledger (vendor 2c97)') === true, JSON.stringify(said.choices))
        check('the USB row can be switched off, because the Account works without a device', await panel.locator('.q-choice').nth(1).locator('.q-switch').count() === 1)
        await state(check, app, `integration-install-hid-row-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its header names "https://ledger.example" and, at the right end of the same line, a small amber shield outline with "L3 · Attila". The title reads "Add Ledger Account to your browser?" and the message "Ledger Account from https://ledger.example will be used by your browser for every site." Two dim fact lines, "Web3 Score: L3 by Attila" and "Uses from your browser: none". Two rows, each with a small icon at the left, its words and a rounded risk chip at the right: "Account: holds your keys and signs for you" with the dim word "Required" under it, a red "Severe" chip and no switch, and "Use USB devices that match: Ledger (vendor 2c97)" with a small USB icon, a pink "High" chip, a switch that is on and filled, and under its words the dim lines "You pick the device when the Account asks. Devices of one model that report the same serial number count as one." Under the rows, in red, "Press Add to browser twice: a high-risk row is on." Then two buttons: Cancel as plain text and Add to browser filled. Nothing is cut or overlaps.',
          action: 'Asked the panel the question an install of a hardware wallet\'s Account draws, through the test hook.',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Cancel')
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the address pill shows the status chip while a name is slow to resolve (${scheme})`, async () => {
    const gateway = await startFixtureGateway({ slow: { 'index.html': '<!doctype html><meta charset="utf-8"><title>slow name fixture</title><body>slow name</body>' } })
    const { app, chrome } = await launchShell({
      scheme,
      env: {
        ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'slow.eth': { contenthash: `ipfs://${gateway.roots['slow']!}`, delayMs: '30000' } }),
        ORIVON_TEST_IPFS_GATEWAYS: gateway.url
      }
    })
    try {
      await runPhase('visual state of the address pill with the integration chip', async (check) => {
        const listening = await waitFor(async () => await app.evaluate(() => {
          const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures
          seam?.start?.()
          return seam?.listening === true
        }), 20_000)
        check('the verifier host is listening', listening)
        await visit(app, chrome, `${server.origin}/`)
        await clickAddressBarRetrying(chrome, 'https://slow.eth/')
        const shown = await chipReads(chrome)
        check('the chip reads "Asking your Ethereum node..." after half a second', shown)
        const live = await chrome.evaluate(() => {
          const region = document.getElementById('integration-chip')
          const text = document.querySelector<HTMLElement>('#integration-chip .integration-chip-text')
          return { role: region?.getAttribute('role'), live: region?.getAttribute('aria-live'), clipped: text !== null && text.scrollWidth > text.clientWidth }
        })
        check('it is a polite status region and its words are not cut', live.role === 'status' && live.live === 'polite' && !live.clipped, JSON.stringify(live))
        // The spinner and the tab's loading ring would differ in every capture; the loading screen's seconds and bar are masked by what they cover.
        await chrome.emulateMedia({ reducedMotion: 'reduce' })
        await prepareWindow(app)
        await state(check, app, `toolbar-integration-chip-${scheme}`, {
          expected: 'The window shows one tab, loading (a ring where its icon is), still titled "Fixture page", with the address bar still reading the loopback address of that page. The page area shows the browser\'s loading screen, one centred column: the bold title "Loading", the dim address "https://slow.eth/", a ruler of three marks joined by a line, "Name" lit as the stage in progress (a filled accent dot with a soft halo, its word bold) and "Content" and "Page" empty grey rings with grey words, then the bold line "fixture, then ENS" followed by a dim count of seconds that rises while the load is held, the dim line "Finding where slow.eth points" and, last, a thin short bar with a segment of the accent colour on a pale track. At the right end of the address pill, before the orange "Web2" mark and so before the tunnel button, sits a small rounded chip in the pill\'s dim text colour on a faint grey plate: a 12 px ring (a spinner, held still) on its left and the words "Asking your Ethereum node..." beside it, in the same small bold type as the Web2 mark, which stands just to its right. The chip is level with the other marks of the pill, its words are whole with no ellipsis and no letter cut at the bottom, and nothing in the pill overlaps or is cut. The words are readable in this colour scheme.',
          action: 'Typed a .eth name whose resolution the test holds for 30 seconds, and waited for the chip.',
          audit: { pages: [chrome] },
          ignore: [FIXTURE_ADDRESS, TAB_ICON, ...await loadingColumnMasks(app)]
        })
        // A narrower window: the words are cut short, then the chip is the ring alone, and at the floor it takes the level mark's place.
        await askHeldNameAgain(chrome, 'https://slow.eth/', check)
        await prepareWindow(app, { width: 700, height: 500 })
        checkState(check, await captureState(app, `toolbar-integration-chip-mid-${scheme}`, {
          expected: 'At 700 by 500 the toolbar is one row and the address pill still shows its address at the start: the shield, the key and the address text, which is cut short. At the right end of the pill, before the orange "Web2" mark and the tunnel button, the chip is there with its ring and its words cut short with an ellipsis ("Asking your..."), level with the mark, which follows it, with nothing overlapping, cut or pushed out of the pill. The loading screen stays centred in the page area, whole, with its title, address, ruler of three marks, step line with its count, dim line and bar.',
          action: 'Shrank the window to 700 by 500 while the chip showed.',
          audit: { pages: [chrome] },
          ignore: [FIXTURE_ADDRESS, TAB_ICON, ...await loadingColumnMasks(app)]
        }))
        await askHeldNameAgain(chrome, 'https://slow.eth/', check)
        await prepareWindow(app, { width: 500, height: 400 })
        checkState(check, await captureState(app, `toolbar-integration-chip-narrow-${scheme}`, {
          expected: 'At 500 by 400, the least room a window has, the toolbar is still one row. In the address pill the shield and the key come first, and at its right end the "Web2" mark is gone: the chip, a small rounded plate holding only its ring (held still), stands in its place before the tunnel button, with no words drawn. The pill holds everything inside its border, and the tunnel button, the Extensions button, the side-panel button and the menu button follow it without one covering another. The loading screen is centred in the page area with its title, address, ruler of three marks, step line with its count, dim line and bar all whole.',
          action: 'Shrank the window to its smallest size, 500 by 400, while the chip showed.',
          audit: { pages: [chrome] },
          ignore: [FIXTURE_ADDRESS, TAB_ICON, ...await loadingColumnMasks(app)]
        }))
      })
    } finally {
      await closeElectron(app)
      await gateway.close()
    }
  }, QA_TEST_TIMEOUT_MS)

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
          expected: 'A question panel floats under the address pill, its top edge crossing into the toolbar. Its header names "https://bisq.eth" and, at the right end of the same line, a small green shield with "L4 · Attila". Under it, in bold, "This Web3site wants to:", then a list of rows that scrolls (a thin scrollbar at its right edge). Each row has a round icon, its words, and at the right end a rounded chip and a switch that is off. The first row is "Store files in a private folder for this site on this device" with a grey "Low" chip. The second, "Read your Ethereum balances and contract state", has a network icon, the code "ETH_NET_0_1" in small grey type under its words, two dim lines "Answered by Helios (this computer) · Integration L2 · Orivon" and "What it learns: the addresses and contracts this site asks about", and a grey "Low" chip. The third row, "Send transactions you have signed" with the same code, is cut off by the bottom of the list. Below the list a dim line "This Web3site asked for these together; turning one off may break it.", then the dim lines \'Claims to be "Bisq".\' and "If you allow anything, Orivon keeps it offline: its checked files stay on this computer." (wrapping to two lines). At the bottom right two buttons: Close as plain text and Grant all filled. Both buttons sit inside the card with room below them; nothing at the card\'s lower edge is cut. There is no line about pressing twice, and no chip, switch or row is green.',
          action: 'Asked the panel the question a first visit draws for a site that asks for one permission and declares two codes, through the test hook.',
          ignore: [FIXTURE_ADDRESS]
        })
        await panel.locator('.q-choice-list').evaluate((list) => { list.scrollTop = list.scrollHeight })
        const bottom = await panel.evaluate(() => { const list = document.querySelector('.q-choice-list') as HTMLElement; return list.scrollTop + list.clientHeight >= list.scrollHeight - 1 })
        check('scrolling the rows to the end shows the last row, and the buttons stay in view', bottom && (await panelFits(panel)).fits)
        await state(check, app, `first-visit-code-rows-scrolled-${scheme}`, {
          expected: 'The same panel with its list of rows scrolled to the end. The rows now in view are "Send transactions you have signed" (network icon, the code "ETH_NET_0_1", the dim line "Answered by Helios (this computer) · Integration L2 · Orivon" and "What it learns: the transactions you send", an amber "Medium" chip) and "See what your Web3 Score provider says about sites" (a score icon, the code "WEB3_SCORE_0_1", the dim lines "Answered by Attila (the Web3 Score providers you have on) · Integration L3 · Attila" and "What it learns: the sites you ask about", a grey "Low" chip). Every switch is off. The lines below the list and the Close and Grant all buttons are in the same place as before, inside the card.',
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

  it(`the first-visit question draws one row for a group that several declared versions of a code say alike, naming every code it covers (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the first-visit question with merged code rows', async (check) => {
        await visit(app, chrome, `${server.origin}/`)
        await askDevQuestion(app, mergedCodeQuestion())
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('three rows: a permission, then the read group and the store group, each once though three versions are declared', said.choices.length === 3 && said.choices.slice(-2).join('|') === 'Read files from IPFS|Keep files on this computer through IPFS', JSON.stringify(said))
        const tags = await panel.locator('.q-choice-tag').allTextContents()
        const details = await panel.locator('.q-choice-detail').allTextContents()
        check(`the tags name the first code and how many more each row covers (${JSON.stringify(tags)})`, tags.slice(-2).join('|') === 'IPFS_0_1 +2|IPFS_0_1 +2')
        check('each merged row opens its detail with every code it covers', details.slice(-2).every((line) => line.startsWith('Covers IPFS_0_1, IPFS_0_2, IPFS_0_3\nAnswered by Orivon IPFS node')), JSON.stringify(details))
        check('every switch starts off', (await readSwitches(panel)).every((row) => !row.on), JSON.stringify(await readSwitches(panel)))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `first-visit-merged-code-rows-${scheme}`, {
          expected: 'A question panel floats under the address pill, its header naming "https://bisq.eth" with a small green shield "L4 · Attila" at the right end. Under the bold "This Web3site wants to:" there are three rows, each with a round icon, its words and a rounded risk chip at the right end: a permission row, then "Read files from IPFS" (a Low chip) and "Keep files on this computer through IPFS" (a Medium chip), each with a switch that is off. Each of the two code rows shows the small monospace tag "IPFS_0_1 +2" and, in the dim lines under its words, "Covers IPFS_0_1, IPFS_0_2, IPFS_0_3", then "Answered by Orivon IPFS node (this computer) \u00b7 Integration L2 \u00b7 Orivon" and what it learns. The two rows are each drawn once, though three versions of the code are declared. The buttons read Grant all and Close. Nothing is cut at an edge.',
          action: 'Asked the panel the question a first visit draws for a site that declares three versions of one standard, through the test hook.',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Close')
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the missing-provider sheet offers Explore beside a selected Not now, lists a catalogue's candidates with their shields above them, and in a private window says nothing can be added (${scheme})`, async () => {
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

        const candidate = (id: string, name: string, detail: string, score: 1 | 2 | 3 | 4 | null): { option: { id: string, message: string, detail: string, score: 1 | 2 | 3 | 4 | null }, choose: () => void } =>
          ({ option: { id, message: `Add ${name} to the browser`, detail, score }, choose: () => {} })
        await askDevQuestion(app, missingProviderQuestion(request, [
          candidate('catalogue-0', 'Bitcoin node', 'from Orivon Featured · Score L4', 4),
          candidate('catalogue-1', 'Second node', 'from Orivon Featured · Score L2', 2),
          candidate('catalogue-2', 'Unrated node', 'from Orivon Featured · Not rated', null)
        ]))
        const listed = await waitQuestion(app)
        await listed.waitForSelector('.q:not(.arming)')
        const offered = await readQuestion(listed)
        check('three candidates come first, then Explore and Not now', offered.options.join('|') === 'Add Bitcoin node to the browser|Add Second node to the browser|Add Unrated node to the browser|Look for one in Explore|Not now', JSON.stringify(offered.options))
        check('each candidate carries a shield', await listed.locator('.q-option[data-option^="catalogue-"] .q-badge').count() === 3)
        const listedFit = await panelFits(listed)
        check('the longer list sits inside its view, uncut and unscrolled', listedFit.fits, listedFit.detail)
        await state(check, app, `missing-provider-sheet-candidates-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its heading reads "https://bisq.eth needs Bitcoin network (BTC_NET_0_1). Your browser has none yet." and under it five radio rows: three "Add ... to the browser" rows each with a dim line "from Orivon Featured" and the score, and a small shield at the right in the colour of its level (L4 green, L2 amber, not rated grey), then "Look for one in Explore" and "Not now" with Not now selected. Cancel and Continue sit at the bottom. Nothing is cut or scrolled.',
          action: 'Asked the panel the question the missing-provider sheet draws when three catalogue entries provide the code, through the test hook.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Continue')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 2)).toBe(true)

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
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 3)).toBe(true)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}

/** The address text of the site on a mapped name: its port changes on every run. */
const NAMED_ADDRESS: Rect = { x: 240, y: 44, width: 300, height: 24 }

for (const scheme of SCHEMES) {
  it(`the site info popover lists what a site uses from the browser, with a switch for each and the tunnel the browser chose (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, args: [NAMED_HOST_RULES] })
    const served = await startAppServer()
    try {
      await stubNativeDialogs(app)
      await leaveBitcoinUnprovided(app)
      await runPhase('visual states of the Uses page', async (check) => {
        const site = underName(served)
        await registerBareSite(app, site.origin, 'visual-uses')
        const view = await visit(app, chrome, `${site.origin}/`)
        const score = askUseTracked(site, view, ['WEB3_SCORE_0_1'])
        await waitQuestion(app)
        await answerQuestion(app, 'Allow on this site')
        await score.outcome
        const bitcoin = askUseTracked(site, view, ['BTC_NET_0_1'])
        await waitQuestion(app)
        await answerQuestion(app, 'Only this time')
        await bitcoin.outcome
        await dismissMissingProviderSheet(app)

        const popup = await openSiteInfo(app, chrome)
        check('the main page counts three uses', await popup.locator('#uses-summary').textContent() === 'Uses 3 things from your browser')
        await popup.click('#uses-summary')
        await popup.waitForSelector('#uses-list')
        await popup.mouse.move(1, 1)
        check('three rows, the two Bitcoin ones for this visit only', (await readUses(popup)).map((row) => `${row.code} ${row.once ? 'once' : 'kept'}`).join('|') === 'BTC_NET_0_1 once|BTC_NET_0_1 once|WEB3_SCORE_0_1 kept')
        await state(check, app, `site-info-uses-${scheme}`, {
          expected: 'The site info popup under the key button is open on its Uses page: a back arrow and the bold title "Uses from your browser", the grey sentence "Switch off anything you do not want this site to use. It can ask again.", then three rounded rows with an icon, two lines of text and a switch that is on at the right. 1 "Bitcoin network (broadcast)" with a small indigo "Only this time" tag, which sits under the words when it does not fit beside them, and under it in grey "BTC_NET_0_1 · No provider yet". 2 "Bitcoin network (read)" with the same tag beside it and the same grey line. 3 "Web3 Score (read)" with no tag, and under it in grey "WEB3_SCORE_0_1 · Your Web3 Score provider (the Web3 Score providers you have on)", which wraps onto a second line. Under the list a rule, the small grey heading "CHOSEN FOR THIS SITE" and one row "Tunnel: None (browser default)" with the underlined link "Change" at its right end. Nothing overlaps, nothing is cut at the popup edge, there is no Revoke button, and the page does not scroll sideways.',
          action: 'Visited a website on a mapped name, allowed Web3 Score on the site and the Bitcoin network for this time only, opened the key and pressed the Uses row.',
          ignore: [NAMED_ADDRESS]
        })

        await popup.click('.use-row[data-code="WEB3_SCORE_0_1"] .switch')
        await popup.waitForSelector('.use-row[data-code="WEB3_SCORE_0_1"].off')
        await popup.mouse.move(1, 1)
        await state(check, app, `site-info-uses-switched-off-${scheme}`, {
          expected: 'The same Uses page after the Web3 Score switch was pressed: the "Web3 Score (read)" row is still listed, its switch is off (grey track, knob at the left) and its words and icon are dimmer and not bold. The two Bitcoin rows are as before with their switches on. The Tunnel row is unchanged. Nothing moved or overlaps, and no row was removed.',
          action: 'Pressed the switch of the Web3 Score row.',
          ignore: [NAMED_ADDRESS]
        })
        await closeSiteInfo(app, popup)
      })
    } finally {
      await closeElectron(app)
      await served.close()
    }
  }, QA_TEST_TIMEOUT_MS * 3)

  it(`the Uses page lists the integrations a site brings of its own, each with a button that adds it (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, args: [NAMED_HOST_RULES] })
    const served = await startAppServer()
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the Brings its own section', async (check) => {
        const site = underName(served)
        const feed = `ipfs://${await feedCid(feedText('Atlas picks', [{ address: 'fixture.eth', name: 'Fixture entry' }]))}`
        await registerBareSite(app, site.origin, 'visual-brings', [
          { type: 'web3-score', id: 'score', name: 'Atlas score', address: 'atlas.eth' },
          { type: 'catalogue', id: 'picks', name: 'Atlas picks, a catalogue with a name long enough to wrap onto a second line', feed },
          { type: 'search', id: 'find', name: 'Atlas search', url: 'https://search.example/?q=%s' }
        ])
        const view = await visit(app, chrome, `${site.origin}/`)
        const score = askUseTracked(site, view, ['WEB3_SCORE_0_1'])
        await waitQuestion(app)
        await answerQuestion(app, 'Allow on this site')
        await score.outcome
        const popup = await openSiteInfo(app, chrome)
        check('the main page counts the one use the site holds', await popup.locator('#uses-summary').textContent() === 'Uses 1 thing from your browser')
        await popup.click('#uses-summary')
        await popup.waitForSelector('#brings-list')
        await popup.mouse.move(1, 1)
        const brings = await popup.locator('#brings-list .brings-row').evaluateAll((rows) => rows.map((row) => `${row.querySelector('.brings-name')?.textContent ?? ''}${row.querySelector('.brings-type')?.textContent ?? ''}|${row.querySelector('.brings-add')?.textContent ?? ''}`))
        check(`three rows, each with its type in words and a button (${JSON.stringify(brings)})`, brings.join('/') === 'Atlas score · Web3 Score|Add to browser/Atlas picks, a catalogue with a name long enough to wrap onto a second line · catalogue|Add to browser/Atlas search · search|Add to browser')
        await state(check, app, `site-info-brings-its-own-${scheme}`, {
          expected: 'The site info popup under the key button is open on its Uses page: the back arrow and the bold title "Uses from your browser", the grey sentence, one rounded row "Web3 Score (read)" with its switch on, a rule, the small grey capitals "CHOSEN FOR THIS SITE" over the row "Tunnel: None (browser default)" with the link "Change", then a second rule and the small grey capitals "BRINGS ITS OWN" in the same style. Under that heading three rounded rows with no icon. 1 "Atlas score" with " · Web3 Score" after it in grey and, at the right end, a bordered button "Add to browser". 2 "Atlas picks, a catalogue with a name long enough to wrap onto a second line" with " · catalogue" in grey, wrapped onto two lines, and the same button at the right, centred on the height of the row. 3 "Atlas search" with " · search" in grey and the same button. The buttons are whole and on the same right edge, and nothing is cut at the popup edge, overlaps or scrolls sideways.',
          action: 'Visited a website on a mapped name whose manifest declares a Web3 Score provider, a catalogue and a search engine, allowed Web3 Score on the site, opened the key and pressed the Uses row.',
          ignore: [NAMED_ADDRESS]
        })
        await closeSiteInfo(app, popup)
      })
    } finally {
      await closeElectron(app)
      await served.close()
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}

const ENGINE_ORIGIN = 'https://search.example'
const ENGINE_DECLARATION = { type: 'search', id: 'search', name: 'Site search', url: `${ENGINE_ORIGIN}/?q=%s`, suggest: `${ENGINE_ORIGIN}/suggest?q=%s` } as Integration

/** A profile that added a search engine from a site and made it the Web2 engine: the engines Orivon ships keep their places, the added one follows them. */
async function seedAddedEngine (dir: string): Promise<void> {
  await mkdir(join(dir, 'integrations'), { recursive: true })
  const shipped = searchSource()
  const choices = shipped.map((row, order) => ({ id: row.id, key: row.key, order, state: 'on' as const, ...(order === 0 ? { isDefault: true as const } : {}) }))
  await writeFile(join(dir, 'integrations', 'builtins.json'), serializeBuiltInChoices(choices))
  await writeFile(join(dir, 'integrations', 'installed.json'), JSON.stringify({
    version: 1,
    entries: [{
      id: `${ENGINE_ORIGIN}#search`, principal: integrationPrincipal(ENGINE_ORIGIN, 'search'), type: 'search', key: 'search', origin: ENGINE_ORIGIN, state: 'on', order: shipped.length,
      declarationHash: declarationHashOf(ENGINE_DECLARATION), declaration: ENGINE_DECLARATION, installedAt: 2
    }]
  }))
  await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'search.mode': 'web2', 'search.engine': `${ENGINE_ORIGIN}#search` } }))
}

for (const scheme of SCHEMES) {
  it(`Settings > Search lists an engine a site added with the site it came from, no keyword, and no way to edit it there (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: seedAddedEngine })
    try {
      await runPhase('visual state of the search engines list with an added engine', async (check) => {
        const settings = await openSettings(app, chrome, '/search')
        await settings.waitForSelector('#row-search-engines .engine-item')
        const added = settings.locator('.engine-item', { has: settings.locator('.engine-name', { hasText: /^Site search$/ }) })
        check('the added engine is listed once', await added.count() === 1)
        check('it says where it came from, in place of a keyword', await added.locator('.engine-origin').textContent() === `from ${ENGINE_ORIGIN}` && await added.locator('kbd').count() === 0)
        check('it is the default, and has neither Edit nor Remove', await added.locator('.badge.ok').textContent() === 'Default' && await added.locator('.engine-edit, .engine-remove').count() === 0)
        check('the Web2 choice shows it', await settings.locator('#row-search-engine select').inputValue() === `${ENGINE_ORIGIN}#search`)
        await settings.evaluate(() => { document.querySelector('#row-search-engines')?.scrollIntoView({ block: 'center' }) })
        await prepareWindow(app)
        await settings.mouse.move(1180, 300)
        checkState(check, await captureState(app, `settings-engines-installed-${scheme}`, {
          expected: 'orivon://settings is open on Search, scrolled to the list of search engines inside one boxed list with a hairline border. Each row has a small round-cornered coloured square with the engine\'s first letter, its name, a small grey key cap with its keyword ("ddg" for DuckDuckGo, "sp" for Startpage, "brave", "eco", "qw", "mj", "bing", "g" for Google), a dim web address in the middle and, at the right end, the words "Make default" as a link. The row "Site search" comes after Google and before Wikipedia. Where the others have a key cap it has the dim words "from https://search.example", and at the right end a green "Default" badge instead of the link; the dim address in its middle reads "https://search.example/?q=%s". It has no pencil and no cross, and the space where they would be is empty, so "Make default" and "Default" line up down the column. The rows of the site engines Wikipedia, YouTube, GitHub and OpenStreetMap keep their pencil and cross. Under the list, the button "Add search engine". Nothing is cut or overlaps, the dim text is readable in this colour scheme, and no row is lit as if the pointer were on it.',
          action: 'Started with a profile that had added a search engine from a site and chosen it for the Web2, opened Settings > Search and scrolled to the engines.'
        }))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
