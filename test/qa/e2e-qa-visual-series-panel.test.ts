// Visual QA of the confirmation sheet of a series that an installed Account signs in its own page: the totals over a band that scrolls the steps, the Account's
// page in the box under the band and the footer under both, over the dimmed page, in light and in dark, audited, compared with a machine-local pixel baseline and
// written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). A series sheet with no panel is drawn by e2e-qa-visual-series-sheet.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { askConfirm, finishConfirm, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { html, QA_TEST_TIMEOUT_MS, startServer, visit } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { runPhase } from '../support/e2e-helpers.js'
import { captureState, checkState, prepareWindow, type Rect } from '../support/qa-visual.js'
import { popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { PANEL_ORIGIN, PANEL_PATH, PANEL_URL, launchPanelSite, waitForPageAt, windowViews } from '../integrations/panel-support.js'
import { readSeries, seriesSpec, SERIES_STEPS } from '../integrations/series-sheet-support.js'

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

const SHEET_HEAD = 'The page "Bisq exchange" is dimmed under a translucent wash that stops at the address bar and the tab strip. On it one tall sheet centred in the tab area. Header: a round grey letter mark "B", the bold origin "https://bisq.eth", a green shield badge "L4 · Attila", the line "asks you to send 6 transactions, one after another" and, at the right, "Operation not rated".'
const SHEET_FOOT = 'Under the box, the footer: "Only Reject and Send all here answer" and two buttons at the right, an outlined "Reject" and an accent-coloured "Send all (press twice)", neither pushed out of the sheet. Nothing overlaps and nothing is cut except by the band\'s and the box\'s own edges.'

const EXPECTED_TOP: Record<'light' | 'dark', string> = {
  light: `${SHEET_HEAD} Under it, in a band with its own thin scrollbar at the sheet's right edge, the framed totals with a red stripe: the bold headline "Send 6 transactions in a row", a red pill "Severe", an amber chip "Your balance may not cover every step" and the rows Network Ethereum, From Main account (0x12ab...90ef), Steps 6, Amount 0 ETH, Fee up to 0.0031 ETH (about 9.40 USD) in all, Most it can cost 0.0031 ETH, Nonces 8 to 13. Under the totals the whole dashed box "THE SITE CALLS THIS SERIES" ("List my offer on the exchange") and, cut at the band's foot, the first step's card ("1", "Let 0x4a1f...a9e1 spend up to 1,000 USDC", an orange "Medium risk" pill, "Contract L3 (Attila)  Gas limit 62,000" and an amber chip "First time you approve this contract"), so the rest of the steps are one scroll away. Under the band the small capitals line "SHOWN BY FIXTURE LEDGER (HTTPS://PANELSITE.ETH)" and a box, a little inside the sheet on every side and about 130 pixels tall, the least the steps leave a page that is taller than the room, holding the Account's own page on a warm cream ground: the heading "Fixture Ledger" and the numbered list "Connect and unlock your device", "Open the Ethereum app", "Review and approve on the device", cut at the box's foot under the third line, with a scrollbar at the right of the box. ${SHEET_FOOT}`,
  dark: `${SHEET_HEAD} The same in the dark scheme: under the header, in a band with its own thin scrollbar, the dark totals with a red stripe, "Send 6 transactions in a row", a salmon pill "Severe", the amber chip "Your balance may not cover every step" and the seven rows from Network Ethereum to Nonces 8 to 13, the whole dashed box "THE SITE CALLS THIS SERIES" and the band cut at its foot inside the first step's card ("1", "Let 0x4a1f...a9e1 spend up to 1,000 USDC", a dim amber pill "Medium risk"). Then the line "SHOWN BY FIXTURE LEDGER (HTTPS://PANELSITE.ETH)" and the box, about 130 pixels tall, with the Account's page on a dark grey ground with light text: "Fixture Ledger" and the three numbered steps, cut at the box's foot, and a scrollbar at the right of the box. ${SHEET_FOOT}`
}
const EXPECTED_STEPS: Record<'light' | 'dark', string> = {
  light: `${SHEET_HEAD} The band over the panel is scrolled so that step 2 is at its top, and it fills the band from edge to edge with no totals above it: a card with a thick amber stripe on its left edge, a round grey "2", the bold line "Call deposit(amount) on 0x4a1f...a9e1", a yellow pill "Medium risk", the grey line "Contract L3 (Attila)  Gas limit 120,000", the rows "To  0x4a1f...a9e1" and "Amount  0 ETH", a framed block "ATTILA EXPLAINS" with the monospace "deposit(amount)", the sentence "Move 1,000 USDC from your account into the exchange" and a yellow chip "Moves value", a dashed box "FROM THE REQUEST" with "amount  1,000 USDC", a dashed box "THE SITE CALLS THIS STEP" with "Deposit\\u{200b}the funds" the condition "Sent only if allowance(address,address) on 0xA0b8...eB48 still answers 1,000 USDC" under a thin grey bar and, cut at the band's foot, the first lines of step 3's card ("3", "Call placeOffer(price, size) on 0x4a1f...a9e1", a grey pill "Low risk", "Contract L4 (Attila)  Gas limit 95,000" and the row "To  0x4a1f...a9e1"). The band has its scrollbar at the sheet's right edge, partway down. Under the band the line "SHOWN BY FIXTURE LEDGER (HTTPS://PANELSITE.ETH)" and the Account's page in its cream box exactly as in the state before (the heading and the three numbered steps), untouched by the scroll. ${SHEET_FOOT}`,
  dark: `${SHEET_HEAD} The same in the dark scheme, the band scrolled so that step 2 is at its top: a dark card with a yellow stripe, "2", "Call deposit(amount) on 0x4a1f...a9e1", a dim amber pill "Medium risk", "Contract L3 (Attila)  Gas limit 120,000", the rows "To" and "Amount", the framed block "ATTILA EXPLAINS" with "deposit(amount)", the sentence "Move 1,000 USDC from your account into the exchange" and the chip "Moves value", the dashed boxes "FROM THE REQUEST" ("amount  1,000 USDC") and "THE SITE CALLS THIS STEP" ("Deposit\\u{200b}the funds"), the condition "Sent only if allowance(address,address) on 0xA0b8...eB48 still answers 1,000 USDC" and, cut at the band's foot, the first lines of step 3's card ("3", "Call placeOffer(price, size) on 0x4a1f...a9e1", a grey pill "Low risk", "Contract L4 (Attila)  Gas limit 95,000" and "To  0x4a1f...a9e1"). Under the band the line "SHOWN BY FIXTURE LEDGER (HTTPS://PANELSITE.ETH)" and the Account's page on its dark grey ground, as in the state before. ${SHEET_FOOT}`
}

/** Scrolls the band over the panel until step `number` starts at its top, by where the boxes stand, so the same picture comes whatever the steps' heights. */
async function scrollBandToStep (sheet: Page, number: number): Promise<void> {
  await sheet.evaluate((wanted) => {
    const band = document.querySelector<HTMLElement>('.cs-top')
    const step = document.querySelectorAll<HTMLElement>('.cs-sstep')[wanted - 1]
    if (band === null || step === undefined) return
    band.scrollTop += step.getBoundingClientRect().top - band.getBoundingClientRect().top
  }, number)
}

for (const scheme of SCHEMES) {
  it(`the confirmation sheet of a series draws the signing Account's own page under its steps and above its buttons (${scheme})`, async () => {
    const server = await startServer((_request, response) => { html(response, PAGE) })
    servers.push(server)
    const run = await launchPanelSite({ scheme })
    try {
      await visit(run.app, run.chrome, `${server.origin}/`)
      await prepareWindow(run.app)
      await runPhase('visual state of the confirmation sheet of a series with an Account\'s panel', async (check) => {
        const spec = { ...seriesSpec(), body: { kind: 'series' as const, title: 'List my offer on the exchange', steps: SERIES_STEPS, panel: { origin: PANEL_ORIGIN, path: PANEL_PATH } } }
        const n = await askConfirm(run.app, spec)
        const sheet = await waitConfirm(run.app)
        check('the panel is laid over the sheet', await waitFor(async () => (await windowViews(run.app)).panel?.visible === true, 30_000))
        const panel = await waitForPageAt(run.app, PANEL_URL)
        check('the panel has drawn the operation it was told', await waitFor(async () => ((await panel.locator('#operation').textContent()) ?? '').includes('ETH_0_1') && ((await panel.locator('#heard').textContent()) ?? '') !== ''))
        const read = await readSeries(sheet)
        check('the six steps are drawn with the totals over them, and the sheet is the series\' own, with its two presses to send', read.steps.length === 6 && read.totals.headline === 'Send 6 transactions in a row' && (await readConfirm(sheet)).confirm === 'Send all (press twice)')
        await waitConfirm(run.app)
        const action = 'Opened a page, installed the fixture Account, and put to it the confirmation of a series of six transactions whose body names the Account\'s panel, then waited out the sheet\'s guard'
        checkState(check, await captureState(run.app, `series-sheet-integration-panel-${scheme}`, {
          expected: EXPECTED_TOP[scheme],
          action: `${action}.`,
          audit: { pages: [sheet], verticalScroll: 'allow' },
          ignore: [FIXTURE_ADDRESS]
        }))
        await scrollBandToStep(sheet, 2)
        checkState(check, await captureState(run.app, `series-sheet-integration-panel-steps-${scheme}`, {
          expected: EXPECTED_STEPS[scheme],
          action: `${action} and scrolled the band over the panel to step 2.`,
          audit: { pages: [sheet], verticalScroll: 'allow' },
          ignore: [FIXTURE_ADDRESS]
        }))
        await finishConfirm(run.app, n)
        check('the sheet, its panel and its wash are gone', await waitFor(async () => !(await popoverShown(run.app, 'overlay=confirm-sheet')) && !(await popoverShown(run.app, 'overlay=confirm-cover')) && (await windowViews(run.app)).panel === null))
      })
    } finally {
      await run.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
