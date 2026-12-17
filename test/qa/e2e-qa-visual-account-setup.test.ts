// Visual QA of an Account's setup: the Accounts list in orivon://settings/integrations with the Ledger Account's one button (Set up while it lists no
// account), and the setup the button opens, the Account's own page in the centred confirmation sheet with a title in the shell's words, no
// facts and one Close, in light and in dark, audited, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { confirmGone, waitConfirm } from '../support/confirm-support.js'
import { runPhase } from '../support/e2e-helpers.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow } from '../support/qa-visual.js'
import { popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { LEDGER_PANEL_URL, launchLedgerSite } from '../integrations/ledger-account-support.js'
import { waitForPageAt, windowViews } from '../integrations/panel-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const ROW: Record<'light' | 'dark', string> = {
  light: 'orivon://settings/integrations/type/account is open on "Accounts": the Settings sidebar with its one line "Integrations" highlighted and a small orange dot at its right end, no line nested under it, and in the content the small trail "Integrations / Accounts" (the first word an accent-coloured link with a chevron pointing left before it), under it the title "ACCOUNTS" in tall condensed capitals with a round count "3" and a small square tile holding a key glyph, the button "Add from a site..." at the right of the title, and the grey line "Accounts hold your keys and sign what you confirm.". One framed list of three rows, each with a tile at its left, an accent-coloured bold name over a small grey line with a small grey pill "Web?" and a dot after the name, a green dot with the word "Working" in the middle and, at the right end, a button, an indigo switch that is on and a "..." button. The tiles of "Saved passwords (this computer)" and of "Orivon Wallet" are the round Orivon mark; the tile of "Ledger" is a pale rounded square with the letter "L". "Saved passwords (this computer)" has a small grey rounded button "Manage in Wallet" before the switch. "Orivon Wallet" over "Keys on this computer \u00b7 wallet.orivon.eth", the wallet package\'s Account, and "Ledger" over "Hardware device \u00b7 ledgersite.eth" each have a button of the same kind and height in the same place before their switch: "Open" on the wallet package\'s, which lists the account its first run made, and "Set up" on the Ledger\'s, which lists none. No row is tinted, since the pointer rests below the list. The rows share the same left and right edges, the words are whole and nothing overlaps or is cut.',
  dark: 'The same list in the dark scheme: the framed list of three rows on a dark ground with light text, the round Orivon mark as the tile of the first two rows and a dark rounded square with a light "L" as the Ledger\'s, the built-in row "Saved passwords (this computer)" with a small dark-grey rounded "Manage in Wallet" button, and the rows "Orivon Wallet" and "Ledger" with a button of the same kind and height before their switch, reading "Open" on the first and "Set up" on the second. No row is tinted. Nothing overlaps or is cut.'
}

const SHEET: Record<'light' | 'dark', string> = {
  light: 'The Integrations page is dimmed under a translucent wash that stops at the address bar and the tab strip. On it, one tall sheet centred in the tab area, a card with a thin border and a soft shadow. Its header is only a bold title "Ledger setup" (no origin line, no score badge, no "asks you to"). Under it the small capitals line "SHOWN BY LEDGER (HTTPS://LEDGERSITE.ETH)". There is no facts strip, no chip, no "Details" block and no risk pill. Below the line a box a little inside the sheet holds the Account\'s own page on a warm cream ground: the heading "Add a Ledger account", a grey sentence about connecting and unlocking the Nano X, an outlined button "Connect Ledger", a greyed-out button "Add account", then the heading "Added" over an empty list. The footer is the small grey line "Nothing is signed here." and one outlined button "Close" at the right; there is no Reject and no Sign. Nothing overlaps or is cut.',
  dark: 'The same setup sheet in the dark scheme: the dimmed Integrations page, the tall sheet with the bold title "Ledger setup", the line "SHOWN BY LEDGER (HTTPS://LEDGERSITE.ETH)", the box with the Account\'s own page on a dark grey ground with light text ("Add a Ledger account", the sentence, a grey "Connect Ledger" button, a dimmed "Add account" button, "Added" over an empty list), and the footer with "Nothing is signed here." and one outlined "Close". No Reject, no Sign, no facts. Nothing overlaps or is cut.'
}

for (const scheme of SCHEMES) {
  it(`the Accounts list offers Set up on a Ledger Account that lists no account, and the setup it opens is the Account's page with one Close (${scheme})`, async () => {
    const run = await launchLedgerSite({ scheme })
    try {
      const { app, chrome } = run
      await runPhase('visual states of an Account\'s setup', async (check) => {
        const page: Page = await openIntegrations(app, chrome, '/type/account')
        const button = page.getByRole('button', { name: 'Set up: Ledger' })
        await button.waitFor({ timeout: 30_000 })
        // The wallet package's Account lists the account its first run made, so its row offers Open once the browser has read that list; the Ledger lists none.
        await page.getByRole('button', { name: 'Open: Orivon Wallet' }).waitFor({ timeout: 30_000 })
        check('the Ledger row offers Set up, the wallet package\'s row offers Open, and no other row offers either', (await page.getByRole('button', { name: /^(Set up|Open): / }).count()) === 2 && (await button.textContent())?.trim() === 'Set up')
        await page.mouse.move(700, 640)
        await prepareWindow(app)
        checkState(check, await captureState(app, `account-setup-button-${scheme}`, {
          expected: ROW[scheme],
          action: 'Installed the Ledger Account from a site, opened orivon://settings/integrations on Accounts, and waited for the Ledger row to offer Set up.'
        }))

        await button.click()
        const sheet = await waitConfirm(app, false)
        check('the sheet is titled in the shell\'s words and its panel is laid in it', await waitFor(async () => (await windowViews(app, LEDGER_PANEL_URL)).panel?.visible === true, 30_000) && (await sheet.locator('.cs-headline').textContent()) === 'Ledger setup')
        const panel = await waitForPageAt(app, LEDGER_PANEL_URL)
        await panel.waitForLoadState('load')
        await panel.waitForSelector('#setup:not([hidden])')
        check('the sheet carries no facts, asker, Reject or Confirm, and one Close', (await sheet.locator('.cs-facts, .cs-asker, .cs-reject, .cs-confirm').count()) === 0 && (await sheet.locator('.cs-foot button').allTextContents()).join('|') === 'Close')
        check('the wash is on screen', await waitFor(async () => await popoverShown(app, 'overlay=confirm-cover')))
        await prepareWindow(app)
        checkState(check, await captureState(app, `account-setup-sheet-${scheme}`, {
          expected: SHEET[scheme],
          action: 'Pressed Set up on the Ledger row and waited for the Account\'s own page to be laid in the sheet.',
          audit: { pages: [sheet], verticalScroll: 'forbid' }
        }))
        await sheet.getByRole('button', { name: 'Close' }).click()
        check('Close ends the sheet, its panel and its wash', await waitFor(async () => await confirmGone(app), 30_000) && (await windowViews(app, LEDGER_PANEL_URL)).panel === null)
      })
    } finally {
      await run.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
