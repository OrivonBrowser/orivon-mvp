// Visual QA of what the Integrations work adds to the question panel: a risk chip on every row (Low grey, Medium amber,
// High red, Severe black on red with a stop icon, never green), the asker's score beside the origin, short fact lines, the
// line that says a high-risk row makes a button need two presses, a pick-one list, and the sheet for a code nothing provides;
// and of orivon://integrations with the network nodes (an ordered list under a code, a row switched off, a code nobody
// answers) and the link schemes (a built-in and an installed integration for one scheme, and what going back looks like).
// A question is asked through the e2e build's test hook and the page's rows are described through its own, in light and in
// dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader
// (npm run qa:report lists them).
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
import type { CodeGrantPlan } from '../../src/broker/use-contracts.js'
import { codeGrantQuestion, describeCodeGrant } from '../../src/main/consent/code-grant-words.js'
import type { CodeFacts } from '../../src/main/consent/code-grant-words.js'
import { missingProviderQuestion } from '../../src/main/consent/missing-provider-sheet.js'
import type { ElectronApplication } from 'playwright'
import type { Integration } from '../../src/contracts/index.js'
import { ALL_BUILT_INS, MINE, CODE, FEEDS, builtIn, describeBuiltIns, installedRow, namesUnder, openIntegrations, seedInstalled } from '../support/integrations-page-support.js'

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

const row = (page: Page, name: string) => page.locator('.irow', { hasText: name })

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

  it(`orivon://integrations lists the network nodes in their order, with one switched off and a code nobody answers (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(MINE, CODE)]) } })
    try {
      await runPhase('visual state of the network nodes on the Integrations page', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome)
        await row(page, 'Beta feed').locator('.switch').click()
        check('the second row reads Off', await waitFor(async () => (await row(page, 'Beta feed').locator('.row-health').textContent()) === 'Off'))
        check('the four rows are in order under the code', (await namesUnder(page, FEEDS)).join() === 'Alpha feed,Beta feed,Gamma feed,My feed', (await namesUnder(page, FEEDS)).join())
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-network-nodes-${scheme}`, {
          expected: 'orivon://integrations is open on "Network nodes". At the top a "Integrations" heading with the line "What your browser uses for each job. Sites ask for these; you choose who answers." under it. Down the left a column of types, each but Loading and Health with a small count at its right end: "Network nodes" selected (highlighted, count 4), Name resolution 1, Loading, Scores 0, Tunnel 0, Catalogue 0, Search 0, Dashboard 2, Link schemes 0, Standards 0, Extensions 0, a hairline, and Health. The pane shows the title "Network nodes" and one dim sentence, then groups, each under a small heading. The heading "Bitcoin price · BTC_PRICE_0_1" holds four rows one under another: each has a grip of six dots at its left, the number 1 to 4, a round coloured letter tile, the name ("Alpha feed", "Beta feed", "Gamma feed", "My feed") over a small grey line ("Built in" for the first three, "site.example" for the last), a status ("Working", "Off", "Working", "Working") with a small coloured dot, a switch (on and filled, except the second, which is off) and a round "more" button with three dots at the right end. The second row is drawn dimmer than the others, and no row is lit as if the pointer were on it. Under the four rows a small link "Back to built-in" at the left (the second row is off, so there is something to go back to). Below it more headings ("IPFS · IPFS_0_1", "Swarm · SWARM_0_1", "Ethereum network · ETH_NET_0_1" and others, cut by the window's lower edge), each over a dashed box with the grey words "Nobody provides this yet" in place of rows. There is no "Add from a site" button. Rows share the same left and right edges, nothing overlaps and nothing is cut.',
          action: 'Described three built-ins for one code, started with an installed integration for it, opened orivon://integrations and switched the second built-in off.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://integrations lists the link schemes with the active one marked and what going back says (${scheme})`, async () => {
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
        await row(page, 'Seedbox').getByRole('button', { name: 'Make Seedbox the default' }).click()
        check('Seedbox reads Default', await waitFor(async () => (await row(page, 'Seedbox').locator('.default-badge').count()) === 1))
        check('Relay client, the only one for its scheme, reads Default from the start', await row(page, 'Relay client').locator('.default-badge').count() === 1)
        await page.mouse.move(1230, 420)
        check('each group offers its way back: the built-in, and asking each time', (await page.locator('.back-to').allTextContents()).join('|') === 'Back to built-in|Ask each time', (await page.locator('.back-to').allTextContents()).join('|'))
        await state(check, app, `integrations-link-schemes-${scheme}`, {
          expected: 'orivon://integrations is open on "Link schemes", selected in the column at the left (count 3). The pane shows the title "Link schemes" and the sentence "Links such as mailto: and magnet: open in the one you choose here, or the browser asks each time." Two groups, each under a small heading. "magnet: links" holds two rows: "Seedbox" (small grey "site.example", status "Working") with a green "Default" badge where a button would be, and "Torrents in Orivon" (small grey "Built in") with a small outlined button "Make default"; no row is lit as if the pointer were on it; each row ends with a round "more" button. Under that group a small link "Back to built-in" at the left. "nostr: links" holds one row, "Relay client" ("relay.example"), with the green "Default" badge, and under it a small link "Ask each time". There is no grip and no number on the rows (the choice is one, not an order) and no switch. Nothing overlaps and nothing is cut.',
          action: 'Described one built-in for the magnet scheme, started with an installed integration for magnet and one for nostr, opened the Link schemes list and pressed Make default on the one for magnet.'
        })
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
