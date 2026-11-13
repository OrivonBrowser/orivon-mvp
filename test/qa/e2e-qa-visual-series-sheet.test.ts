// Visual QA of the confirmation sheet of a series: six transactions on one sheet, each step with its own reading, warnings, contract score, the site's
// label as the site's words and its conditions in the shell's words, over the dimmed page, in light and in dark. The steps scroll under the totals and the
// two buttons never move, so the sheet is shown at the top, at its severe step and at its end.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import type { ConfirmSpec } from '../../src/main/shell/confirm-sheet/confirm-spec.js'
import type { SeriesStepView } from '../../src/main/shell/confirm-sheet/series-body.js'
import { askConfirm, finishConfirm, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { closeElectron, assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { runPhase } from '../support/e2e-helpers.js'
import { captureState, checkState, prepareWindow, type Rect } from '../support/qa-visual.js'
import { popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { readSeries, seriesReach } from '../support/series-sheet-support.js'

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

const ATTILA = { level: 3 as const, provider: 'Attila' }
const reading = (headline: string, rows: SeriesStepView['facts']['rows'], chips: SeriesStepView['facts']['chips'] = []): SeriesStepView['facts'] => ({ headline, rows, chips })

/** Six transactions of one flow, as the wallet's own readers would put them: one with a caution, one severe, a label with a hidden character, a check that names the person's address. */
const STEPS: readonly SeriesStepView[] = [
  {
    number: 1,
    facts: reading('Let 0x4a1f...a9e1 spend up to 1,000 USDC', [{ label: 'Spender', value: '0x4a1f...a9e1' }, { label: 'Token', value: 'USDC', payload: true }, { label: 'Allowance', value: '1,000 USDC', payload: true }], [{ kind: 'caution', text: 'First time you approve this contract' }]),
    risk: 'medium',
    score: ATTILA,
    label: 'Allow the exchange to take your USDC',
    checks: [],
    gas: '62,000'
  },
  {
    number: 2,
    facts: reading('Call deposit(amount) on 0x4a1f...a9e1', [{ label: 'To', value: '0x4a1f...a9e1' }, { label: 'Amount', value: '0 ETH' }, { label: 'amount', value: '1,000 USDC', payload: true }]),
    risk: 'medium',
    score: ATTILA,
    explained: { by: 'Attila', signature: 'deposit(amount)', sentence: [{ text: 'Move ' }, { value: '1,000 USDC' }, { text: ' from your account into the exchange' }], params: [], more: 0, movesValue: true, grantsPower: false },
    label: 'Deposit​the funds',
    checks: ['Sent only if allowance(address,address) on 0xA0b8...eB48 still answers 1,000 USDC'],
    gas: '120,000'
  },
  {
    number: 3,
    facts: reading('Call placeOffer(price, size) on 0x4a1f...a9e1', [{ label: 'To', value: '0x4a1f...a9e1' }, { label: 'price', value: '1,310 EUR', payload: true }, { label: 'size', value: '0.50 ETH', payload: true }]),
    risk: 'low',
    score: { level: 4, provider: 'Attila' },
    label: 'List the offer',
    checks: ['Sent only if ownerOf(uint256) on 0x4a1f...a9e1 still answers your address, 0x12ab...90ef', 'Sent only if balanceOf(address) on 0xA0b8...eB48 still answers 1,000 USDC'],
    gas: '95,000'
  },
  {
    number: 4,
    facts: reading('Send all future payouts to 0x9f4c...a321', [{ label: 'To', value: '0x4a1f...a9e1' }, { label: 'payee', value: '0x9f4c...a321', payload: true }], [{ kind: 'danger', text: 'Address never seen before' }]),
    risk: 'severe',
    score: { level: 1 },
    label: 'Update payout address',
    checks: [],
    gas: '48,000'
  },
  {
    number: 5,
    facts: reading('Call confirmListing() on 0x4a1f...a9e1', [{ label: 'To', value: '0x4a1f...a9e1' }]),
    risk: 'low',
    score: 'not rated',
    checks: ['Sent only if listings(address) on 0x4a1f...a9e1 still answers 1'],
    gas: '51,000'
  },
  {
    number: 6,
    facts: reading('Call publish() on 0x4a1f...a9e1', [{ label: 'To', value: '0x4a1f...a9e1' }]),
    risk: 'low',
    score: ATTILA,
    label: 'Make it visible',
    checks: [],
    gas: '44,000'
  }
]

/** What the wallet puts on the sheet over the steps: the totals in the shell's own rows, and the caution that the balance falls short. */
const SERIES: ConfirmSpec = {
  asker: { kind: 'site', origin: 'https://bisq.eth', scoreLevel: 4, provider: 'Attila' },
  verb: 'send 6 transactions, one after another',
  code: 'ETH_0_1',
  facts: {
    headline: 'Send 6 transactions in a row',
    rows: [
      { label: 'Network', value: 'Ethereum' },
      { label: 'From', value: 'Main account (0x12ab...90ef)' },
      { label: 'Steps', value: '6', shell: true },
      { label: 'Amount', value: '0 ETH' },
      { label: 'Fee', value: 'up to 0.0031 ETH (about 9.40 USD) in all' },
      { label: 'Most it can cost', value: '0.0031 ETH', shell: true },
      { label: 'Nonces', value: '8 to 13', shell: true }
    ],
    chips: [{ kind: 'caution', text: 'Your balance may not cover every step' }]
  },
  operationScore: 'not rated',
  risk: 'severe',
  body: { kind: 'series', title: 'List my offer on the exchange', steps: STEPS },
  confirmLabel: 'Send all'
}

const SHELL = 'The page "Bisq exchange" is dimmed under a translucent wash that stops at the address bar and the tab strip. On it one sheet centred in the tab area. Header: a round grey letter mark "B", the bold origin "https://bisq.eth", a green shield badge "L4 · Attila", the line "asks you to send 6 transactions, one after another" and, at the right, "Operation not rated". Under it the framed facts strip with a red stripe on its left edge: the bold headline "Send 6 transactions in a row" with a red pill "Severe" carrying a small circled mark, one amber chip "Your balance may not cover every step", and the plain rows Network, From, Steps, Amount, Fee, Most it can cost and Nonces.'

const EXPECTED: Record<string, Record<'light' | 'dark', string>> = {
  top: {
    light: `${SHELL} Below the strip, scrolled to its start, a dashed box captioned "The site calls this series" holding the monospace words "List my offer on the exchange", then the numbered steps. Step 1 is a card with an amber stripe on its left edge: a round grey "1", the bold line "Let 0x4a1f...a9e1 spend up to 1,000 USDC", an amber pill "Medium risk", the grey line "Contract L3 (Attila)", an amber chip "First time you approve this contract", and the rows. The steps run on below, cut by the bottom edge of their box. The footer shows "Only Reject and Send all here answer" and two buttons, an outlined "Reject" and an accent "Send all (press twice)", not pushed out of the sheet. Nothing overlaps.`,
    dark: `${SHELL} The same sheet in the dark scheme: the dashed box "The site calls this series" with "List my offer on the exchange", then step 1 as a dark card with an amber stripe, "1", "Let 0x4a1f...a9e1 spend up to 1,000 USDC", the amber pill "Medium risk", "Contract L3 (Attila)", the amber chip and its rows, cut by the box's bottom edge, then the footer with "Reject" and "Send all (press twice)". Text is legible on the dark ground and nothing overlaps.`
  },
  severe: {
    light: `${SHELL} The steps are scrolled so that step 4 is at the top of their box: a card with a thick red stripe on its left edge, a round grey "4", the bold line "Send all future payouts to 0x9f4c...a321", a red pill "Severe" with a small circled mark, the grey line "Contract L1", a red chip "Address never seen before" with a small circled mark, plain rows, and a dashed box "From the request" with the monospace row "payee  0x9f4c...a321", a dashed box "The site calls this step" with "Update payout address". The footer is unchanged with "Send all (press twice)".`,
    dark: `${SHELL} The same, in the dark scheme, with step 4 at the top of the steps' box: the card with a thick red stripe, "4", "Send all future payouts to 0x9f4c...a321", the red pill "Severe", "Contract L1", the red chip "Address never seen before", the rows, the dashed box "From the request" with "payee  0x9f4c...a321" and the dashed box "The site calls this step" with "Update payout address". Legible, nothing overlaps.`
  },
  end: {
    light: `${SHELL} The steps are scrolled to their end: step 6 "Call publish() on 0x4a1f...a9e1" with its pill "Low risk", "Contract L3 (Attila)", its rows and the dashed box "The site calls this step" with "Make it visible", and under the last card the small grey line "Each step is sent only after the one before is in a block and succeeded. If a step fails or a condition no longer holds, nothing after it is sent." The footer is unchanged.`,
    dark: `${SHELL} The same, in the dark scheme, scrolled to the end: step 6 "Call publish() on 0x4a1f...a9e1" with "Low risk" and "Contract L3 (Attila)", the dashed box "The site calls this step" with "Make it visible", and under it the grey line "Each step is sent only after the one before is in a block and succeeded. If a step fails or a condition no longer holds, nothing after it is sent." The footer is unchanged.`
  }
}

/** Puts the steps of the sheet at `place` and draws the window again, since a scroll made by the test can leave a pixel of the frame before it. */
async function scrollSteps (sheet: Page, place: 'top' | 'severe' | 'end'): Promise<void> {
  await sheet.evaluate((where) => {
    const body = document.querySelector<HTMLElement>('.cs-series')
    if (body === null) return
    if (where === 'top') body.scrollTop = 0
    else if (where === 'end') body.scrollTop = body.scrollHeight
    else body.scrollTop = (document.querySelectorAll<HTMLElement>('.cs-sstep')[3]?.offsetTop ?? 0) - body.offsetTop
  }, place)
}

for (const scheme of SCHEMES) {
  it(`the confirmation sheet of a series draws every step with its own reading, conditions and the site's words, and the buttons stay in reach (${scheme})`, async () => {
    const server = await startServer((_request, response) => { html(response, PAGE) })
    servers.push(server)
    const { app, chrome } = await launchShell({ scheme })
    try {
      await visit(app, chrome, `${server.origin}/`)
      await runPhase('visual states of the confirmation sheet of a series', async (check) => {
        const n = await askConfirm(app, SERIES)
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
        for (const place of ['top', 'severe', 'end'] as const) {
          await scrollSteps(sheet, place)
          checkState(check, await captureState(app, `series-sheet-${place}-${scheme}`, {
            expected: EXPECTED[place]?.[scheme] ?? '',
            action: `Opened a page and put to it the confirmation of a series of six transactions, then waited out the sheet's guard${place === 'top' ? '' : ` and scrolled its steps to ${place === 'end' ? 'their end' : 'step 4'}`}.`,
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
