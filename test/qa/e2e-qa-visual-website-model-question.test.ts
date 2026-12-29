// Visual QA of the question an ordinary website is asked for the person's AI model: the warning style, the words about a page whose server chooses its code,
// the three answers with a second press on the two that accept, a provider's warning line kept above them, a host that cannot be read whole, the smallest
// window the shell keeps, and the question a registered Web3site is asked, unchanged. Each state is audited in light and in dark, compared with a
// machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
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
import type { SofteningAnswer } from '../../src/main/consent/score-softening.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

const SMALLEST_WINDOW = 500
const HOST = 'shop.example'
const HOSTILE_HOST = 'account-verification-update.security-center.login.shop.example-store.co.uk'

const MODEL: CodeFacts = {
  title: 'AI model',
  icon: 'code-network',
  learns: { respond: 'what you ask the model and what it answers' },
  answeredBy: { respond: { name: 'Claude Code', where: 'this computer', connection: 'not rated' } },
  meters: { respond: 'tokens' }
}
const PLAN = (origin: string): CodeGrantPlan => ({ origin, unasked: true, codes: [{ code: 'LLM_0_1', known: true, declined: false, groups: [{ id: 'respond', words: 'Use your AI model', risk: 5, section: 'read', alreadyGranted: false }] }] })
const NO_SOFTENING = { enabled: true, firstPriorityLevel4: false, anyWarning: false }
const NOT_RATED: SofteningAnswer = { level: undefined, badge: undefined }
const WARNED: SofteningAnswer = { level: undefined, badge: { level: 1, by: 'Fixture provider' }, warnings: [{ by: 'Kann', kind: 'malware' }] }

/** The question the prompt composes for the model, for a website or for a registered Web3site. */
function modelQuestion (host: string, website: boolean, softening: SofteningAnswer = NOT_RATED): ReturnType<typeof codeGrantQuestion> {
  const display = formatOriginForDisplay(`https://${host}`)
  const content = describeCodeGrant(display, PLAN(`https://${host}`), () => MODEL, { ...NO_SOFTENING, anyWarning: (softening.warnings ?? []).length > 0 }, 'site')
  return codeGrantQuestion(display, content, softening, [], undefined, false, website)
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

for (const scheme of SCHEMES) {
  it(`the question a website is asked for the AI model warns, says what a website is and needs a second press on both accepting buttons (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the question an ordinary website is asked for the AI model', async (check) => {
        await askDevQuestion(app, modelQuestion(HOST, true))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the card is drawn in the warning style', said.warning)
        check('it says the page is an ordinary website and what its code is', said.message.includes('ordinary website, not a Web3site') && said.detail.includes('whatever its server sends'), `${said.message} / ${said.detail}`)
        check('the three answers are offered, and the two that accept ask for a second press', said.buttons.join('|') === 'Not now|Only this time|Allow on this site' && /twice/.test(said.doubleNote), `${said.buttons.join('|')} / ${said.doubleNote}`)
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        checkState(check, await captureState(app, `website-model-question-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its head is the bold origin "https://shop.example", and the heading reads "https://shop.example wants to use your AI model". Under the heading, in the warning colour (red-brown in light, orange in dark) and bold, the line "This is an ordinary website, not a Web3site. Switch off anything you do not want it to use." One grey switch card "Use your AI model" with the code LLM_0_1, "Answered by Claude Code (this computer)", a yellow Medium chip, the switch on and a box "Up to 200,000 tokens a day". Below the card, two short grey paragraphs: a Web3site\'s code is fixed by its address and checked against it when it loads while this page\'s code is whatever its server sends; and if allowed the page can send the model anything it likes, read every answer and send the answers anywhere, spending the model\'s usage up to the daily limit set above. A bold warning-coloured line says to press Only this time or Allow on this site twice because Orivon cannot check the code of this page. The buttons read Not now, Only this time (filled) and Allow on this site. Nothing is cut at an edge.',
          action: 'Asked the panel the question the code prompt draws for the AI model when the asker is an ordinary website, through the test hook.',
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

  it(`a provider's warning about the website stays above the website's own words, in the smallest window and with a host too long to read whole (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual states of the website question with a provider warning, a long host and the smallest window', async (check) => {
        await askDevQuestion(app, modelQuestion(HOST, true, WARNED))
        const warned = await waitQuestion(app)
        await warned.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(warned)
        check('the provider\'s warning line leads the lines under the message and the website words are still there', said.facts.length >= 1 && said.facts[0]?.includes('Kann') === true && said.message.includes('ordinary website, not a Web3site'), JSON.stringify({ facts: said.facts, message: said.message }))
        const fit = await panelFits(warned)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        checkState(check, await captureState(app, `website-model-question-warned-${scheme}`, {
          expected: 'The same panel with a score badge "L1 · Fixture provider" at the right of the origin line and, between the red headline and the switch card, a pink line "Warning from Kann: malware". The card, the two grey paragraphs, the bold line about pressing twice and the three buttons follow as in the plain question, and nothing is cut.',
          action: 'Asked the same website question with a provider warning about the asker.',
          pointer: 'keep'
        }))
        await answerQuestion(app, 'Not now')
        check('the warned question is answered and gone', await waitFor(async () => await questionGone(app)))

        await askDevQuestion(app, modelQuestion(HOSTILE_HOST, true))
        const long = await waitQuestion(app)
        await long.waitForSelector('.q:not(.arming)')
        const longFit = await panelFits(long)
        check('a host too long for the card still leaves the card inside its view', longFit.fits, longFit.detail)
        check('the buttons are all there for a long host', (await readQuestion(long)).buttons.join('|') === 'Not now|Only this time|Allow on this site')
        checkState(check, await captureState(app, `website-model-question-long-host-${scheme}`, {
          expected: 'The same question for a host of seventy characters: the origin line and the heading read "https://...example-store.co.uk", the start of the name cut and its registrable end kept, the heading wrapping onto a second line inside the card; everything below reads as in the plain question and the card ends inside the window.',
          action: 'Asked the website question for a hostile-looking long host.',
          pointer: 'keep'
        }))
        await answerQuestion(app, 'Not now')
        check('the long-host question is answered and gone', await waitFor(async () => await questionGone(app)))

        await prepareWindow(app, { width: SMALLEST_WINDOW, height: 800 })
        await askDevQuestion(app, modelQuestion(HOST, true))
        const narrow = await waitQuestion(app)
        await narrow.waitForSelector('.q:not(.arming)')
        const narrowFit = await panelFits(narrow)
        check('in the smallest window the card sits inside its view, uncut and unscrolled', narrowFit.fits, narrowFit.detail)
        checkState(check, await captureState(app, `website-model-question-smallest-window-${scheme}`, {
          expected: 'A window 500 px wide, the smallest the shell keeps: the tab strip and the address bar are cut to what fits. The question panel is as wide as the window leaves it, its right edge inside the window; the paragraphs wrap on the same lines as in the wide window, the switch card and its box stay whole, and the three buttons stay on screen.',
          action: 'Asked the website question in the smallest window the shell keeps, 500 px wide.',
          audit: { pages: [narrow], verticalScroll: 'forbid' },
          pointer: 'keep'
        }))
        await answerQuestion(app, 'Not now')
        check('the narrow question is answered and gone', await waitFor(async () => await questionGone(app)))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the question a registered Web3site is asked for the AI model is the one it always was: no warning style, no website words, a single press (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the question a Web3site is asked for the AI model', async (check) => {
        await askDevQuestion(app, modelQuestion(HOST, false))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the card is in the ordinary style and has none of the website words', !said.warning && !said.message.includes('ordinary website') && !said.detail.includes('ordinary website') && said.doubleNote === '', JSON.stringify({ warning: said.warning, detail: said.detail, note: said.doubleNote }))
        check('the three answers are offered', said.buttons.join('|') === 'Not now|Only this time|Allow on this site', said.buttons.join('|'))
        checkState(check, await captureState(app, `web3site-model-question-${scheme}`, {
          expected: 'A question panel under the address pill in the ordinary colours. Its head is the bold origin "https://shop.example", the heading reads "https://shop.example wants to use your AI model" and under it, in the ordinary dark text, "Switch off anything you do not want it to use." One grey switch card as in the website question, with its Medium chip and the box "Up to 200,000 tokens a day". There are no paragraphs about websites and no line about pressing twice. The buttons read Not now, Only this time (filled) and Allow on this site.',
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
}
