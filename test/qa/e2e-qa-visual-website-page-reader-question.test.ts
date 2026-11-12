// Visual QA of the question a page is asked for the right to read web pages as text: the one an ordinary website draws (the warning style, the words about a
// page whose server chooses its code, a second press on both buttons that accept) in the window the shell opens and in the smallest it keeps, and the one a
// registered Web3site draws, with no website words; and the question a site is then asked about one website, with its third answer, Refuse all, in the same two
// windows. Each state is audited in light and in dark, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, panelFits, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import type { CodeGrantPlan } from '../../src/broker/use-contracts.js'
import { codeGrantQuestion, describeCodeGrant } from '../../src/main/consent/code-grant-words.js'
import type { CodeFacts } from '../../src/main/consent/code-grant-words.js'
import { formatOriginForDisplay } from '../../src/main/consent/grant-prompt-origin.js'
import { NOT_NOW, REFUSE_ALL, readQuestion as websiteQuestion } from '../../src/main/standards/web-fetch/read-question.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

const SMALLEST_WINDOW = 500
const HOST = 'shop.example'
const WEBSITE_READ = new URL('https://pages.example/news/today?edition=2')

const READER: CodeFacts = {
  title: 'Web page reader',
  icon: 'code-network',
  learns: { read: 'the addresses of the pages you read' },
  answeredBy: { read: { name: 'Orivon', where: 'this computer', connection: 'not rated' } },
  sends: { read: 'Can send what it sees out through the addresses of web pages it reads' }
}
const PLAN = (origin: string): CodeGrantPlan => ({ origin, unasked: true, codes: [{ code: 'WEB_FETCH_0_1', known: true, declined: false, groups: [{ id: 'read', words: 'Read web pages as text', risk: 5, section: 'read', alreadyGranted: false }] }] })
const NO_SOFTENING = { enabled: true, firstPriorityLevel4: false, anyWarning: false }

/** The question the prompt composes for the page reader, for a website or for a registered Web3site. */
function readerQuestion (website: boolean): ReturnType<typeof codeGrantQuestion> {
  const display = formatOriginForDisplay(`https://${HOST}`)
  const content = describeCodeGrant(display, PLAN(`https://${HOST}`), () => READER, NO_SOFTENING, 'site')
  return codeGrantQuestion(display, content, { level: undefined, badge: undefined }, [], undefined, false, website)
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

for (const scheme of SCHEMES) {
  it(`the question a website is asked for the right to read web pages warns, says what a website is and what the group lets it do, and needs a second press on both accepting buttons (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual states of the question an ordinary website is asked for the page reader', async (check) => {
        await askDevQuestion(app, readerQuestion(true))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the card is drawn in the warning style', said.warning)
        check('it says the page is an ordinary website, what its code is and what the read lets it do', said.message.includes('ordinary website, not a Web3site') && said.detail.includes('whatever its server sends') && said.detail.includes('through this computer'), `${said.message} / ${said.detail}`)
        check('the three answers are offered, and the two that accept ask for a second press', said.buttons.join('|') === 'Not now|Only this time|Allow on this site' && /twice/.test(said.doubleNote), `${said.buttons.join('|')} / ${said.doubleNote}`)
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        checkState(check, await captureState(app, `website-page-reader-question-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its head is the bold origin "https://shop.example", and the heading reads "https://shop.example wants to use your Web page reader". Under the heading, in the warning colour (red-brown in light, orange in dark) and bold, the line "This is an ordinary website, not a Web3site. Switch off anything you do not want it to use." One grey switch card "Read web pages as text" with the code WEB_FETCH_0_1, a yellow Medium chip, the switch on, and a first line "Can send what it sees out through the addresses of web pages it reads". Below the card, two short grey paragraphs: a Web3site\'s code is fixed by its address and checked against it when it loads while this page\'s code is whatever its server sends; and if allowed the page can read other websites\' pages through this computer and send what it knows out in the addresses it asks for. A bold warning-coloured line says to press Only this time or Allow on this site twice because Orivon cannot check the code of this page. The buttons read Not now, Only this time (filled) and Allow on this site. Nothing is cut at an edge.',
          action: 'Asked the panel the question the code prompt draws for the page reader when the asker is an ordinary website, through the test hook.',
          pointer: 'keep'
        }))
        await answerQuestion(app, 'Not now')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)

        await prepareWindow(app, { width: SMALLEST_WINDOW, height: 800 })
        await askDevQuestion(app, readerQuestion(true))
        const narrow = await waitQuestion(app)
        await narrow.waitForSelector('.q:not(.arming)')
        const narrowFit = await panelFits(narrow)
        check('in the smallest window the card sits inside its view, uncut and unscrolled', narrowFit.fits, narrowFit.detail)
        checkState(check, await captureState(app, `website-page-reader-question-smallest-window-${scheme}`, {
          expected: 'A window 500 px wide, the smallest the shell keeps: the tab strip and the address bar are cut to what fits. The question panel is as wide as the window leaves it, its right edge inside the window; the paragraphs wrap on the same lines as in the wide window, the switch card stays whole, and the three buttons stay on screen.',
          action: 'Asked the website question in the smallest window the shell keeps, 500 px wide.',
          audit: { pages: [narrow], verticalScroll: 'forbid' },
          pointer: 'keep'
        }))
        await answerQuestion(app, 'Not now')
        check('the narrow question is answered and gone', await waitFor(async () => await questionGone(app)))
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the question a registered Web3site is asked for the right to read web pages has no warning style, no website words and a single press (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the question a Web3site is asked for the page reader', async (check) => {
        await askDevQuestion(app, readerQuestion(false))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the card is in the ordinary style and has none of the website words', !said.warning && !said.message.includes('ordinary website') && !said.detail.includes('ordinary website') && said.doubleNote === '', JSON.stringify({ warning: said.warning, detail: said.detail, note: said.doubleNote }))
        check('the three answers are offered', said.buttons.join('|') === 'Not now|Only this time|Allow on this site', said.buttons.join('|'))
        checkState(check, await captureState(app, `web3site-page-reader-question-${scheme}`, {
          expected: 'A question panel under the address pill in the ordinary colours. Its head is the bold origin "https://shop.example", the heading reads "https://shop.example wants to use your Web page reader" and under it, in the ordinary dark text, "Switch off anything you do not want it to use." One grey switch card "Read web pages as text" as in the website question, with its first line about sending out through the addresses it reads and its Medium chip. There are no paragraphs about websites and no line about pressing twice. The buttons read Not now, Only this time (filled) and Allow on this site.',
          action: 'Asked the panel the same question as for a website, through the test hook, but for a registered Web3site.',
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

  it(`the question a site is asked about one website has Refuse all as a third answer, says what it does, and fits the smallest window (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual states of the question a site is asked about a website', async (check) => {
        await askDevQuestion(app, websiteQuestion({ site: `https://${HOST}` }, WEBSITE_READ))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the card is in the ordinary style', !said.warning && said.doubleNote === '', JSON.stringify({ warning: said.warning, note: said.doubleNote }))
        check('it names the site and the website, shows the address in full, and a line under it says what Refuse all does', said.title === 'Read a web page?' && said.message.includes(`https://${HOST} wants to read https://pages.example`) && said.detail === WEBSITE_READ.href && said.facts.join('|') === 'Refuse all: turns down every other website this site asks about, until Orivon closes', `${said.title} / ${said.message} / ${said.detail} / ${said.facts.join('|')}`)
        check('Not now is first, Allow is the main answer and Refuse all is the third', said.buttons.join('|') === 'Not now|Allow|Refuse all', said.buttons.join('|'))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        checkState(check, await captureState(app, `site-website-read-question-${scheme}`, {
          expected: 'A question panel under the address pill in the ordinary colours, as for any question. The heading reads "Read a web page?" and, on the right of the bold message, a yellow Medium chip. The bold message reads "https://shop.example wants to read https://pages.example. It will see the page as text, and the website will see the address below." Under it, in ordinary dim text, not bold, one line says "Refuse all: turns down every other website this site asks about, until Orivon closes"; under that the address "https://pages.example/news/today?edition=2" in full. Three buttons in a row: Not now, Allow (filled, the main answer) and Refuse all (outlined, last). Nothing is cut at an edge.',
          action: 'Asked the panel the question a site draws before it reads a website, through the test hook.',
          pointer: 'keep'
        }))
        await answerQuestion(app, 'Refuse all')
        check('Refuse all answers with its own number', await waitFor(async () => (await devQuestionResults(app)).at(-1)?.response === REFUSE_ALL))

        await prepareWindow(app, { width: SMALLEST_WINDOW, height: 800 })
        await askDevQuestion(app, websiteQuestion({ site: `https://${HOST}` }, WEBSITE_READ))
        const narrow = await waitQuestion(app)
        await narrow.waitForSelector('.q:not(.arming)')
        const narrowFit = await panelFits(narrow)
        check('in the smallest window the card sits inside its view, uncut and unscrolled', narrowFit.fits, narrowFit.detail)
        check('and all three answers are there', (await readQuestion(narrow)).buttons.join('|') === 'Not now|Allow|Refuse all')
        checkState(check, await captureState(app, `site-website-read-question-smallest-window-${scheme}`, {
          expected: 'A window 500 px wide, the smallest the shell keeps: the tab strip and the address bar are cut to what fits. The question panel is as wide as the window leaves it, its right edge inside the window, with the same words as in the wide window; the message wraps on four lines, the Refuse all line on two, and the three buttons Not now, Allow (filled) and Refuse all stay on one row, all on screen. Nothing is cut or scrolled.',
          action: 'Asked the question a site draws before it reads a website in the smallest window the shell keeps, 500 px wide.',
          audit: { pages: [narrow], verticalScroll: 'forbid' },
          pointer: 'keep'
        }))
        await answerQuestion(app, 'Not now')
        check('Not now answers with its own number', await waitFor(async () => (await devQuestionResults(app)).at(-1)?.response === NOT_NOW))
        check('the narrow question is gone', await waitFor(async () => await questionGone(app)))
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
