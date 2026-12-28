// Visual QA of the confirmation sheet of a series: six transactions on one sheet, each step with its own reading, warnings, contract score, the site's
// label as the site's words and its conditions in the shell's words, over the dimmed page, in light and in dark. The steps scroll under the totals and the
// two buttons never move, so the sheet is shown at the top, at the end of the steps that hold the provider's block and the conditions, at its severe step and at its end.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { askConfirm, finishConfirm, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { closeElectron, assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { runPhase } from '../support/e2e-helpers.js'
import { captureState, checkState, prepareWindow, type Rect } from '../support/qa-visual.js'
import { popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { readSeries, seriesReach, seriesSpec } from '../integrations/series-sheet-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

const servers: FixtureServer[] = []
afterAll(async () => {
  for (const server of servers) await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The address text of the fixture page: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }

const PAGE = `<!doctype html><meta charset="utf-8"><title>Bisq exchange</title>
<body style="margin:0;font:16px sans-serif;background:#f4f1ea;color:#222"><h1 style="padding:24px">Bisq exchange</h1><p style="padding:0 24px">Your open offers appear here.</p>
<div style="margin:24px;padding:24px;background:#fff;border:1px solid #ccc;width:420px">Sell 0.50 ETH for 1,310 EUR</div></body>`

const SHELL = 'The page "Bisq exchange" is dimmed under a translucent wash that stops at the address bar and the tab strip. On it one sheet centred in the tab area. Header: a round grey letter mark "B", the bold origin "https://bisq.eth", a green shield badge "L4 · Attila", the line "asks you to send 6 transactions, one after another" and, at the right, "Operation not rated". Under it the framed facts strip with a red stripe on its left edge: the bold headline "Send 6 transactions in a row" with a red pill "Severe" carrying a small circled mark, one amber chip "Your balance may not cover every step", and the plain rows Network, From, Steps, Amount, Fee, Most it can cost and Nonces, all shown whole. Under the strip a box that scrolls on its own, with a thin scrollbar thumb at its right edge, holds the steps.'
const FOOT = 'The footer is unchanged: "Only Reject and Send all here answer" and two buttons at the right, an outlined "Reject" and an accent-coloured "Send all (press twice)", neither pushed out of the sheet. Nothing overlaps and nothing is cut except by the steps\' own box.'

/** Where the steps are scrolled to, and what a correct picture shows there. A step too tall for its box is shown by its start or by its end, whichever holds what the state is about. */
interface Place { readonly name: string, readonly at: 'top' | 'end' | { readonly step: number, readonly align: 'start' | 'end' }, readonly said: string, readonly expected: Record<'light' | 'dark', string> }

const PLACES: readonly Place[] = [
  {
    name: 'top',
    at: 'top',
    said: '',
    expected: {
      light: `${SHELL} The box is at its start: a dashed box captioned "THE SITE CALLS THIS SERIES" holding, in monospace, "List my offer on the exchange"; then step 1, a card with a stripe on its left edge in the medium-risk colour (dark amber in the light scheme, yellow in the dark): a round grey "1", the bold line "Let 0x4a1f...a9e1 spend up to 1,000 USDC", an amber pill "Medium risk", the grey line "Contract L3 (Attila)  Gas limit 62,000", an amber chip "First time you approve this contract", the plain row "Spender  0x4a1f...a9e1", and the start of a dashed box "FROM THE REQUEST" whose first monospace row "Token  USDC" is cut by the bottom edge of the steps' box. ${FOOT}`,
      dark: `${SHELL} The same in the dark scheme, the box at its start: the dashed box "THE SITE CALLS THIS SERIES" with "List my offer on the exchange", then step 1 as a dark card with a yellow stripe: "1", "Let 0x4a1f...a9e1 spend up to 1,000 USDC", the amber pill "Medium risk", "Contract L3 (Attila)  Gas limit 62,000", the amber chip "First time you approve this contract", the row "Spender  0x4a1f...a9e1" and the start of the dashed box "FROM THE REQUEST" with "Token  USDC" cut by the box's bottom edge. Text is legible on the dark ground. ${FOOT}`
    }
  },
  {
    name: 'step-2-end',
    at: { step: 2, align: 'end' },
    said: ' and scrolled its steps so that the end of step 2 shows',
    expected: {
      light: `${SHELL} The box is scrolled so that the bottom of step 2 is at its foot: the lower part of the framed block under the provider's name, "ATTILA EXPLAINS", with the monospace line "deposit(amount)", the sentence "Move 1,000 USDC from your account into the exchange" (the amount on a pale chip) and an amber tag "Moves value"; then a dashed box "FROM THE REQUEST" with "amount  1,000 USDC"; a dashed box "THE SITE CALLS THIS STEP" holding the monospace words with the hidden character spelled out, "Deposit\\u{200b}the funds"; and, under the boxes, one line in the shell's plain type with a thin line at its left, "Sent only if allowance(address,address) on 0xA0b8...eB48 still answers 1,000 USDC". Above the block, the lower edge of the steps' top part is cut by the box. ${FOOT}`,
      dark: `${SHELL} The same in the dark scheme, scrolled so that the bottom of step 2 is at the box's foot: the lower part of the block "ATTILA EXPLAINS" with "deposit(amount)", the sentence "Move 1,000 USDC from your account into the exchange" and the amber tag "Moves value"; the dashed box "FROM THE REQUEST" with "amount  1,000 USDC"; the dashed box "THE SITE CALLS THIS STEP" with "Deposit\\u{200b}the funds"; and the condition line "Sent only if allowance(address,address) on 0xA0b8...eB48 still answers 1,000 USDC". Legible on the dark ground. ${FOOT}`
    }
  },
  {
    name: 'step-3-end',
    at: { step: 3, align: 'end' },
    said: ' and scrolled its steps so that the end of step 3 shows',
    expected: {
      light: `${SHELL} The box is scrolled so that the bottom of step 3 is at its foot: a dashed box "FROM THE REQUEST" with the monospace rows "price  1,310 EUR" and "size  0.50 ETH"; a dashed box "THE SITE CALLS THIS STEP" with "List the offer"; and two condition lines in the shell's plain type, each with a thin line at its left: "Sent only if ownerOf(uint256) on 0x4a1f...a9e1 still answers your address, 0x12ab...90ef" (wrapped on two lines) and "Sent only if balanceOf(address) on 0xA0b8...eB48 still answers 1,000 USDC". The step's own stripe is pale (low risk). ${FOOT}`,
      dark: `${SHELL} The same in the dark scheme, scrolled so that the bottom of step 3 is at the box's foot: the dashed box "FROM THE REQUEST" with "price  1,310 EUR" and "size  0.50 ETH"; the dashed box "THE SITE CALLS THIS STEP" with "List the offer"; and the two condition lines, "Sent only if ownerOf(uint256) on 0x4a1f...a9e1 still answers your address, 0x12ab...90ef" and "Sent only if balanceOf(address) on 0xA0b8...eB48 still answers 1,000 USDC". ${FOOT}`
    }
  },
  {
    name: 'severe',
    at: { step: 4, align: 'start' },
    said: ' and scrolled its steps to step 4',
    expected: {
      light: `${SHELL} The box is scrolled so that step 4 is at its top: a card with a thick red stripe on its left edge, a round grey "4", the bold line "Send all future payouts to 0x9f4c...a321", a red pill "Severe" with a small circled mark, the grey line "Contract L1  Gas limit 48,000", a red chip "Address never seen before" with a small circled mark, the plain row "To  0x4a1f...a9e1", a dashed box "FROM THE REQUEST" with the monospace row "payee  0x9f4c...a321", and the start of a dashed box "THE SITE CALLS THIS STEP" with "Update payout address". ${FOOT}`,
      dark: `${SHELL} The same in the dark scheme with step 4 at the top of the box: the card with a thick red stripe, "4", "Send all future payouts to 0x9f4c...a321", the red pill "Severe", "Contract L1  Gas limit 48,000", the red chip "Address never seen before", the row "To  0x4a1f...a9e1", the dashed box "FROM THE REQUEST" with "payee  0x9f4c...a321" and the dashed box "THE SITE CALLS THIS STEP" with "Update payout address". Legible, nothing overlaps. ${FOOT}`
    }
  },
  {
    name: 'end',
    at: 'end',
    said: ' and scrolled its steps to their end',
    expected: {
      light: `${SHELL} The box is scrolled to its end: the last line of step 5's conditions, then step 6, a card with a pale stripe: "6", "Call publish() on 0x4a1f...a9e1", a grey pill "Low risk", "Contract L3 (Attila)  Gas limit 44,000", the row "To  0x4a1f...a9e1", a dashed box "THE SITE CALLS THIS STEP" with "Make it visible"; and under the card, in small grey type, "Each step is sent only after the one before is in a block and succeeded. If a step fails or a condition no longer holds, nothing after it is sent." ${FOOT}`,
      dark: `${SHELL} The same in the dark scheme, scrolled to the end: the last line of step 5's conditions, step 6 "Call publish() on 0x4a1f...a9e1" with "Low risk", "Contract L3 (Attila)  Gas limit 44,000", the row "To  0x4a1f...a9e1", the dashed box "THE SITE CALLS THIS STEP" with "Make it visible", and under it the grey line "Each step is sent only after the one before is in a block and succeeded. If a step fails or a condition no longer holds, nothing after it is sent." ${FOOT}`
    }
  }
]

/** Scrolls the steps to `at`, by where the boxes stand in the window, so the same picture comes whatever the steps' heights. */
async function scrollSteps (sheet: Page, at: Place['at']): Promise<void> {
  await sheet.evaluate((where) => {
    const body = document.querySelector<HTMLElement>('.cs-series')
    if (body === null) return
    if (where === 'top') { body.scrollTop = 0; return }
    if (where === 'end') { body.scrollTop = body.scrollHeight; return }
    const step = document.querySelectorAll<HTMLElement>('.cs-sstep')[where.step - 1]
    if (step === undefined) return
    const box = body.getBoundingClientRect()
    const edge = step.getBoundingClientRect()
    body.scrollTop += where.align === 'start' ? edge.top - box.top : edge.bottom - box.bottom
  }, at)
}

for (const scheme of SCHEMES) {
  it(`the confirmation sheet of a series draws every step with its own reading, conditions and the site's words, and the buttons stay in reach (${scheme})`, async () => {
    const server = await startServer((_request, response) => { html(response, PAGE) })
    servers.push(server)
    const { app, chrome } = await launchShell({ scheme })
    try {
      await visit(app, chrome, `${server.origin}/`)
      await runPhase('visual states of the confirmation sheet of a series', async (check) => {
        const n = await askConfirm(app, seriesSpec())
        const sheet = await waitConfirm(app)
        check('the sheet and its wash are on screen', await waitFor(async () => await popoverShown(app, 'overlay=confirm-cover')) && (await readConfirm(sheet)).headline.length > 0)

        const read = await readSeries(sheet)
        check('the totals are the shell\'s own rows, with the caution, the worst step\'s risk and a pair of presses to send', JSON.stringify([read.totals, (await readConfirm(sheet)).confirm]) === JSON.stringify([
          { headline: 'Send 6 transactions in a row', risk: 'Severe', chips: ['Your balance may not cover every step'], rows: ['Network: Ethereum', 'From: Main account (0x12ab...90ef)', 'Steps: 6', 'Amount: 0 ETH', 'Fee: up to 0.0031 ETH (about 9.40 USD) in all', 'Most it can cost: 0.0031 ETH', 'Nonces: 8 to 13'] },
          'Send all (press twice)']), JSON.stringify(read.totals))
        check('six steps are numbered by their place, each with its own risk and contract score', JSON.stringify(read.steps.map((step) => [step.number, step.risk, step.score])) === JSON.stringify([
          ['1', 'Medium risk', 'Contract L3 (Attila)'], ['2', 'Medium risk', 'Contract L3 (Attila)'], ['3', 'Low risk', 'Contract L4 (Attila)'], ['4', 'Severe', 'Contract L1'], ['5', 'Low risk', 'Contract not rated'], ['6', 'Low risk', 'Contract L3 (Attila)']]))
        check('step 1 carries its caution and step 4 its danger, each beside its own step only', JSON.stringify(read.steps.map((step) => step.chips)) === JSON.stringify([['First time you approve this contract'], [], [], ['Address never seen before'], [], []]))
        check('the site\'s title and labels are in the box of the site\'s words, under captions of the shell\'s, and a hidden character in a label is spelled out', JSON.stringify([read.title, read.steps.map((step) => step.site)]) === JSON.stringify([
          { caption: 'The site calls this series', words: 'List my offer on the exchange' },
          [{ caption: 'The site calls this step', words: 'Allow the exchange to take your USDC' }, { caption: 'The site calls this step', words: 'Deposit\\u{200b}the funds' }, { caption: 'The site calls this step', words: 'List the offer' }, { caption: 'The site calls this step', words: 'Update payout address' }, null, { caption: 'The site calls this step', words: 'Make it visible' }]]))
        check('the conditions are lines of the shell\'s, never inside the site\'s box, and one of them names the person\'s address', read.steps.every((step) => !step.checksInSiteBox) && read.steps[2]?.checks[0] === 'Sent only if ownerOf(uint256) on 0x4a1f...a9e1 still answers your address, 0x12ab...90ef' && read.steps.map((step) => step.checks.length).join() === '0,1,2,0,1,0')
        check('the provider\'s sentence is drawn in its own block under its name, apart from the chips', read.steps[1]?.explained === 'Attila explains' && read.steps.filter((step) => step.explained !== null).length === 1)
        check('the gas limit of each step is a line of the shell\'s beside its contract score', read.steps.map((step) => step.gas).join('|') === 'Gas limit 62,000|Gas limit 120,000|Gas limit 95,000|Gas limit 48,000|Gas limit 51,000|Gas limit 44,000')
        check('the line about what happens when a step fails closes the steps', read.closing === 'Each step is sent only after the one before is in a block and succeeded. If a step fails or a condition no longer holds, nothing after it is sent.')

        const reach = await seriesReach(sheet)
        check('the steps scroll in their own box under the totals, which keep their height whole, and both buttons stay in the window', JSON.stringify(reach) === JSON.stringify({ stepsScroll: true, totalsWhole: true, lastReachable: true, buttonsInPage: true }), JSON.stringify(reach))

        await prepareWindow(app)
        for (const place of PLACES) {
          await scrollSteps(sheet, place.at)
          checkState(check, await captureState(app, `series-sheet-${place.name}-${scheme}`, {
            expected: place.expected[scheme],
            action: `Opened a page and put to it the confirmation of a series of six transactions, then waited out the sheet's guard${place.said}.`,
            audit: { pages: [sheet], verticalScroll: 'allow' },
            ignore: [FIXTURE_ADDRESS]
          }))
        }
        await finishConfirm(app, n)
        check('the sheet and its wash are gone', await waitFor(async () => !(await popoverShown(app, 'overlay=confirm-sheet')) && !(await popoverShown(app, 'overlay=confirm-cover'))))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
