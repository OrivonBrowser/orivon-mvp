// Visual QA of the questions that say who answers a name: the one a site is asked for NAMES_0_1 while a second name resolver is installed (each answerer on a
// line of its own with the endings it serves, then the note that the ending of a name picks who answers it), the same with a resolver that serves many endings
// in the smallest window the shell keeps, the one a site is asked for NAMES_PAY_0_1 (which account a name is paid to, with the note that only the first resolver of an ending answers it), and the install question of a name
// resolver, which says that sites already allowed to look up names will reach it.
// Each state is audited in light and in dark, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader
// (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, panelFits, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { readRows } from '../integrations/use-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import type { CodeGrantPlan } from '../../src/broker/use-contracts.js'
import { nameResolutionRow } from '../../src/standards/risk-table.js'
import { codeGrantQuestion, describeCodeGrant } from '../../src/main/consent/code-grant-words.js'
import type { AnswererLine, CodeFacts } from '../../src/main/consent/code-grant-words.js'
import { describeInstall } from '../../src/main/integrations/install-prompt.js'
import { OFFICIAL_MODULES } from '../../src/standards/official/index.js'
import type { PromptItem } from '../../src/main/integrations/install-prompt.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

const SMALLEST_WINDOW = 500
const SITE = 'bisq.eth'
const ENS: AnswererLine = { name: "Orivon's ENS resolver", where: 'this computer', connection: { level: 2, by: 'Orivon' }, endings: ['.eth'] }
const ALT: AnswererLine = { name: 'Alt names', where: 'a hidden page of alt.example', connection: 'not rated', endings: ['.alt'] }
const CROWDED: AnswererLine = {
  name: 'Names of many systems',
  where: 'a hidden program of names.example',
  connection: { level: 1, by: 'Attila' },
  endings: ['.alt', '.sol', '.bit', '.lens', '.nft', '.dao', '.xyz', '.art', '*']
}
const PAYER: AnswererLine = { name: 'Example names', where: 'a hidden program of names.example', connection: { level: 1, by: 'Attila' }, endings: ['.example'] }
const NO_SOFTENING = { enabled: true, firstPriorityLevel4: false, anyWarning: false }
const NOT_RATED = { level: undefined, badge: undefined }

const plan = (): CodeGrantPlan => ({
  origin: `https://${SITE}`,
  unasked: true,
  codes: [{ code: 'NAMES_0_1', known: true, declined: false, groups: [{ id: 'resolve', words: 'Look up names such as bisq.eth and what they point to', risk: 1, section: 'read', alreadyGranted: false }] }]
})

/** The question a site is asked for NAMES_0_1: built by the functions the browser asks with, over the answerers handed in. */
function namesQuestion (...answerers: AnswererLine[]): ReturnType<typeof codeGrantQuestion> {
  const facts: CodeFacts = {
    title: 'Names',
    icon: 'code-network',
    learns: { resolve: 'the names the site asks about' },
    answeredBy: { resolve: ENS },
    answerers: { resolve: answerers }
  }
  return codeGrantQuestion(SITE, describeCodeGrant(SITE, plan(), () => facts, NO_SOFTENING), NOT_RATED, [])
}

/** The question a site is asked for NAMES_PAY_0_1: the code's own title and group words, over the answerers handed in. */
function payQuestion (...answerers: AnswererLine[]): ReturnType<typeof codeGrantQuestion> {
  const module = OFFICIAL_MODULES.find((candidate) => candidate.code === 'NAMES_PAY_0_1')
  const group = module?.groups['pay-to']
  if (module === undefined || group === undefined) throw new Error('NAMES_PAY_0_1 is not an official module with a pay-to group')
  const payPlan: CodeGrantPlan = {
    origin: `https://${SITE}`,
    unasked: true,
    codes: [{ code: 'NAMES_PAY_0_1', known: true, declined: false, groups: [{ id: 'pay-to', words: group.words, risk: group.risk, section: group.section, alreadyGranted: false }] }]
  }
  const facts: CodeFacts = { title: module.title, icon: 'code-network', learns: { 'pay-to': group.learns }, answeredBy: { 'pay-to': answerers[0] as AnswererLine }, answerers: { 'pay-to': answerers }, firstAnswers: { 'pay-to': true } }
  return codeGrantQuestion(SITE, describeCodeGrant(SITE, payPlan, () => facts, NO_SOFTENING), NOT_RATED, [])
}

/** The install question of a name resolver that serves `.alt`: built by the function the browser asks with, over the grant row the browser gives a resolver that lists no codes. */
function resolverInstallQuestion (): ReturnType<typeof describeInstall>['question'] {
  const row = nameResolutionRow(undefined)
  const item: PromptItem = {
    id: 'https://alt.example#alt',
    name: 'Alt names',
    type: 'name-resolution',
    namespaces: ['.alt'],
    grants: [{ id: 'name-resolution', risk: row.risk, words: row.words, optional: false }],
    uses: [],
    titles: {},
    conformance: undefined
  }
  return describeInstall({ origin: 'https://alt.example', score: NOT_RATED, items: [item] }).question
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

for (const scheme of SCHEMES) {
  it(`the question for NAMES_0_1 names each name resolver with the endings it serves and says that a name's ending picks who answers (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the NAMES question with two name resolvers', async (check) => {
        await askDevQuestion(app, namesQuestion(ENS, ALT))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        const [row] = await readRows(panel)
        const lines = row?.detail.split('\n') ?? []
        check('one row, on, with the words and the code', said.choices.length === 1 && row?.on === true && row.tag === 'NAMES_0_1', JSON.stringify(row))
        check('the first line names Orivon\'s ENS resolver for .eth, the second names Alt names for .alt', lines[0] === "Answered by Orivon's ENS resolver (this computer) for .eth · Integration L2 · Orivon" && lines[1] === 'Answered by Alt names (a hidden page of alt.example) for .alt · Integration not rated', JSON.stringify(lines))
        check('the third says that the ending of a name picks who answers it, the last what it learns', lines[2]?.startsWith("A name's ending picks who answers it") === true && lines[3] === 'What it learns: the names the site asks about', JSON.stringify(lines))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        checkState(check, await captureState(app, `names-question-two-resolvers-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its head is the bold origin "bisq.eth" and the heading reads "bisq.eth wants to use your Names", with the grey line "Switch off anything you do not want it to use." under it. One switch card, on, "Look up names such as bisq.eth and what they point to" with a "Low" chip and the code "NAMES_0_1". Under its words, in dim text on separate lines: "Answered by Orivon\'s ENS resolver (this computer) for .eth · Integration L2 · Orivon", "Answered by Alt names (a hidden page of alt.example) for .alt · Integration not rated", "A name\'s ending picks who answers it, and a name system added later answers its own endings." and "What it learns: the names the site asks about". Each line wraps inside the card, nothing is cut, and the three buttons Not now, Only this time and Allow on this site are all in view.',
          action: 'Asked the panel the question a site is asked for NAMES_0_1 while a second name resolver is installed, through the test hook.',
          pointer: 'keep'
        }))
        await answerQuestion(app, 'Not now')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`a resolver that serves many endings is counted past the first six, and the card fits the smallest window with the rest of its lines a scroll away (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the NAMES question with a resolver of many endings in the smallest window', async (check) => {
        await prepareWindow(app, { width: SMALLEST_WINDOW, height: 800 })
        await askDevQuestion(app, namesQuestion(ENS, ALT, CROWDED))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const [row] = await readRows(panel)
        const lines = row?.detail.split('\n') ?? []
        check('the crowded resolver names six endings, counts the rest and says "*" is every other ending', lines[2] === 'Answered by Names of many systems (a hidden program of names.example) for .alt, .sol, .bit, .lens, .nft, .dao, 2 more endings and every other ending · Integration L1 · Attila', JSON.stringify(lines))
        const fit = await panelFits(panel)
        check('in the smallest window the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        check('the three buttons stay on screen', (await readQuestion(panel)).buttons.join('|') === 'Not now|Only this time|Allow on this site')
        checkState(check, await captureState(app, `names-question-many-endings-smallest-window-${scheme}`, {
          expected: 'A window 500 px wide, the smallest the shell keeps. The question panel is as wide as the window leaves it. The one switch card lists three answerers on lines of their own, each wrapping inside the card: the ENS resolver for .eth, Alt names for .alt and "Names of many systems (a hidden program of names.example)" for ".alt, .sol, .bit, .lens, .nft, .dao, 2 more endings and every other ending · Integration L1 · Attila". The list of rows is taller than the room it is given, so a thin scrollbar stands at its right edge and the last lines (the end of the note about the ending, and "What it learns") are below its bottom edge; nothing is cut at the right edge and the three buttons stay on screen.',
          action: 'Asked the NAMES_0_1 question with three resolvers, one of them serving nine endings, in the smallest window the shell keeps.',
          audit: { pages: [panel], verticalScroll: 'forbid' },
          pointer: 'keep'
        }))
        await panel.locator('.q-choice-list').evaluate((list) => { list.scrollTop = list.scrollHeight })
        const bottom = await panel.evaluate(() => { const list = document.querySelector('.q-choice-list') as HTMLElement; return list.scrollTop + list.clientHeight >= list.scrollHeight - 1 })
        check('scrolling the rows to the end shows the last line and leaves the buttons in view', bottom && (await panelFits(panel)).fits)
        checkState(check, await captureState(app, `names-question-many-endings-scrolled-${scheme}`, {
          expected: 'The same panel with its list of rows scrolled to the end: the answerers\' lines have gone up, and the whole of the note "A name\'s ending picks who answers it, and a name system added later answers its own endings." and the line "What it learns: the names the site asks about" are in view at the bottom of the list, above the three buttons.',
          action: 'Scrolled the rows of the same question to the end.',
          pointer: 'keep'
        }))
        await answerQuestion(app, 'Not now')
        check('the question is answered and gone', await waitFor(async () => await questionGone(app)))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the question for NAMES_PAY_0_1 asks which account names are paid to and names each resolver that answers it with the endings it serves (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the NAMES_PAY_0_1 question with two name resolvers', async (check) => {
        await askDevQuestion(app, payQuestion(ALT, PAYER))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        const [row] = await readRows(panel)
        const lines = row?.detail.split('\n') ?? []
        check('the heading names the code by its own title', said.title === 'bisq.eth wants to use your Names: payment accounts', said.title)
        check('one row, on, with the group\'s words, a Low chip and the code', said.choices.length === 1 && row?.on === true && row.tag === 'NAMES_PAY_0_1' && row.words === 'Find which account names such as alice.eth are paid to' && row.risk === 'Low', JSON.stringify(row))
        check('the first line names Alt names for .alt, the second Example names for .example', lines[0] === 'Answered by Alt names (a hidden page of alt.example) for .alt · Integration not rated' && lines[1] === 'Answered by Example names (a hidden program of names.example) for .example · Integration L1 · Attila', JSON.stringify(lines))
        check('the third says that the ending of a name picks who answers it and that only the first resolver of an ending answers, even when it is down; the last says what it learns', lines[2] === "A name's ending picks who answers it, and only the first resolver of an ending answers, even when it is down." && lines[3] === 'What it learns: the names the site asks about and the coin it asks for', JSON.stringify(lines))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        checkState(check, await captureState(app, `names-pay-to-question-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its head is the bold origin "bisq.eth" and the heading reads "bisq.eth wants to use your Names: payment accounts", with the grey line "Switch off anything you do not want it to use." under it. One switch card, on, "Find which account names such as alice.eth are paid to" with a "Low" chip and the code "NAMES_PAY_0_1". Under its words, in dim text on separate lines: "Answered by Alt names (a hidden page of alt.example) for .alt · Integration not rated", "Answered by Example names (a hidden program of names.example) for .example · Integration L1 · Attila", "A name\'s ending picks who answers it, and only the first resolver of an ending answers, even when it is down." and "What it learns: the names the site asks about and the coin it asks for". Each line wraps inside the card, nothing is cut, and the three buttons Not now, Only this time and Allow on this site are all in view.',
          action: 'Asked the panel the question a site is asked for NAMES_PAY_0_1 while two name resolvers that answer it are installed, through the test hook.',
          pointer: 'keep'
        }))
        await answerQuestion(app, 'Not now')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the install question of a name resolver says that sites already allowed to look up names will reach it for the endings it serves (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the install question of a name resolver', async (check) => {
        await askDevQuestion(app, resolverInstallQuestion())
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        const [row] = await readRows(panel)
        check('the question is about adding Alt names', said.title === 'Add Alt names to your browser?', said.title)
        check('the resolver\'s own row says that sites already allowed to look up names will reach it for .alt', row?.detail === 'Sites already allowed to look up names will reach it for the endings it serves: .alt.', JSON.stringify(row))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        checkState(check, await captureState(app, `names-install-question-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its head is the bold origin "https://alt.example" and the heading reads "Add Alt names to your browser?", with the bold line "Alt names from https://alt.example will be used by your browser for every site." under it, then the facts "Web3 Score: Not rated" and "Uses from your browser: none". One row with a Medium chip, "Name resolver: looks up the records of names, and can make a node contact a server a name\'s contract chooses" (the words of a resolver that lists no codes, wrapping onto a second line), the tag "Required" and, in dim text under it, "Sites already allowed to look up names will reach it for the endings it serves: .alt." wrapping onto a second line. The buttons Cancel and Add to browser are both in view and nothing is cut.',
          action: 'Asked the panel the install question of a name resolver that serves .alt, through the test hook.',
          pointer: 'keep'
        }))
        await answerQuestion(app, 'Cancel')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
