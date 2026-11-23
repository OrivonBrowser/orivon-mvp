// Visual QA of the question a site's spent daily limit of the AI model puts to the person: a Web3site that used its own limit, an ordinary website (the
// warning style, with a second press on Raise the limit), and a figure held through an integration with a name too long to fit, in the smallest window the
// shell keeps. Each state is audited in light and in dark, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a
// reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, panelFits, readAmounts, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import type { SpentBudget } from '../../src/broker/use-contracts.js'
import { siteLimitQuestion } from '../../src/main/standards/site-limit/site-limit-words.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

const SMALLEST_WINDOW = 500
const SITE = 'https://shop.example'
const METERED = { title: 'AI model', words: 'Use your AI model', unit: 'tokens' }
const OWN: SpentBudget = { kind: 'own', site: SITE, code: 'LLM_0_1', group: 'respond', budget: 200_000, used: 204_312 }
const THROUGH: SpentBudget = { kind: 'through', site: SITE, code: 'LLM_0_1', group: 'respond', budget: 100_000, used: 100_020 }
const LONG_NAME = 'Community assistant hosted by an organisation with a very long name'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

for (const scheme of SCHEMES) {
  it(`the question a Web3site is asked at its daily limit says the limit it used and offers to keep it or raise it by a number (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the daily limit question of a Web3site', async (check) => {
        await askDevQuestion(app, siteLimitQuestion({ spent: OWN, metered: METERED, site: SITE, website: false }))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the card is in the ordinary style', !said.warning && said.doubleNote === '', JSON.stringify({ warning: said.warning, doubleNote: said.doubleNote }))
        check('it names the site and the limit it used', said.message === "https://shop.example has used today's limit of 200,000 tokens of your AI model.", said.message)
        check('it offers Keep the limit first and Raise the limit, and a link to Settings', said.buttons.join('|') === 'Keep the limit|Raise the limit' && said.link === 'Open this site in Settings', `${said.buttons.join('|')} / ${said.link}`)
        check('the box starts at twice what the site used', (await readAmounts(panel))[0]?.value === '408,624', JSON.stringify(await readAmounts(panel)))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        checkState(check, await captureState(app, `site-limit-question-${scheme}`, {
          expected: 'A question panel under the address pill. Its head is the bold origin "https://shop.example", then the heading "A site reached its daily limit", then one bold paragraph: "https://shop.example has used today\'s limit of 200,000 tokens of your AI model." Under it the link "Open this site in Settings", and a card with the code icon, "Use your AI model" and a number box "New limit [408,624] tokens a day". Below the card, in the muted colour: "It can do no more of this today unless you raise the limit. The call it just made is waiting for your answer. If you keep the limit, it is refused." Two buttons at the bottom right, "Keep the limit" as a plain text button and "Raise the limit" filled. No warning colour; nothing is cut at an edge.',
          action: 'Asked the panel the question a Web3site gets when its own daily limit of the AI model is spent, through the test hook.',
          pointer: 'keep'
        }))
        await answerQuestion(app, 'Keep the limit')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the same question about an ordinary website is drawn as a warning and needs a second press to raise the limit (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the daily limit question of an ordinary website', async (check) => {
        await askDevQuestion(app, siteLimitQuestion({ spent: OWN, metered: METERED, site: SITE, website: true }))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the card is drawn in the warning style', said.warning)
        check('it says the page is an ordinary website and what its code is', said.message.startsWith('This is an ordinary website, not a Web3site.') && said.detail.includes('whatever its server sends'), `${said.message} / ${said.detail}`)
        check('Raise the limit asks for a second press, and keeping it does not', /twice/.test(said.doubleNote) && said.buttons.join('|') === 'Keep the limit|Raise the limit', `${said.buttons.join('|')} / ${said.doubleNote}`)
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        checkState(check, await captureState(app, `site-limit-question-website-${scheme}`, {
          expected: 'The same panel in the warning style: the bold paragraph is in the warning colour (red in light, orange in dark) and begins "This is an ordinary website, not a Web3site." before the limit sentence. The muted paragraphs under the card add the line that a Web3site\'s code is fixed by its address and this page\'s is whatever its server sends. A bold line in a stronger red above the buttons says to press Raise the limit twice because Orivon cannot check the code of this page. The number box and the buttons are as in the Web3site question.',
          action: 'Asked the same limit question for an ordinary website that holds the grant.',
          pointer: 'keep'
        }))
        await answerQuestion(app, 'Keep the limit')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`a figure held through an integration with a long name still fits the card in the smallest window (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the daily limit question for a figure held through an integration, in the smallest window', async (check) => {
        await prepareWindow(app, { width: SMALLEST_WINDOW, height: 800 })
        await askDevQuestion(app, siteLimitQuestion({ spent: THROUGH, metered: METERED, site: SITE, integration: LONG_NAME, website: false }))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('it names the integration the figure is held through', said.message.includes(' through ') && said.message.includes('100,000 tokens'), said.message)
        const fit = await panelFits(panel)
        check('in the smallest window the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        checkState(check, await captureState(app, `site-limit-question-through-smallest-window-${scheme}`, {
          expected: 'A window 500 px wide, the smallest the shell keeps: the tab strip and the address bar are cut to what fits. The question panel is as wide as the window leaves it. The bold sentence reads "https://shop.example has used today\'s limit of 100,000 tokens of your AI model through Community assistant hosted by an organi..." wrapped onto three lines (the integration\'s name cut with an ellipsis), the number box starts at 200,040, the muted lines wrap, and both buttons are fully visible inside the card.',
          action: 'Asked the limit question for a site whose figure through an integration with a long name is spent, in a 500 px wide window.',
          audit: { pages: [panel], verticalScroll: 'forbid' },
          pointer: 'keep'
        }))
        await answerQuestion(app, 'Keep the limit')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
