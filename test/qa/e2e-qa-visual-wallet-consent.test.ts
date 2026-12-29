// Visual QA of what the Wallet System adds to the consent question and to the site info popover: the question that asks a site for a wallet
// code while the switch-offs are not known, the card of an Ethereum code's question inside a window that shortens, the question that names
// every Account that could answer, the question a site's own coin puts before it may use an account, and the notice a site is shown when the
// Account it asked to sign with needs setup. The question's address lists and the Uses page's address are
// src/packages/wallet/e2e/e2e-qa-visual-wallet-address-lists.test.ts. Each state is audited in light and in dark, compared with a
// machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { accountSpecificQuestion } from '../../src/main/consent/account-specific-words.js'
import { NEEDS_SETUP_WORDS, noticeSpec } from '../../src/main/wallet/wallet-notice.js'
import type { WalletAdditions } from '../../src/main/consent/code-grant-words.js'
import { BTC_ADDRESS_0, ETH_WALLET, FIXTURE_ADDRESS, SCHEMES, SHORT_WINDOW, VERY_SHORT_WINDOW, lastLineInReach, panelFits, reach, state, walletQuestion } from '../support/wallet-consent-visual-support.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

for (const scheme of SCHEMES) {

  it(`the question for a wallet code while the switch-offs are not known has no Allow on this site and says why (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the wallet question while what the person switched off is not known', async (check) => {
        const wallet: WalletAdditions = { lines: [`Address: ${BTC_ADDRESS_0} (Main account)`], separateLabel: 'Use a separate address for this site' }
        await askDevQuestion(app, walletQuestion('BTC_0_1', 'Bitcoin account', 'Bitcoin', wallet, true))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the note says why, that the connection holds for this time only, that an address picked is kept, and where to look', ['cannot tell which connections you switched off for this site', 'holds for this time only', 'An address you pick here is kept all the same', 'Wallet > Connections'].every((words) => said.detail.includes(words)), said.detail)
        check('only Not now and Only this time are offered', said.buttons.join('|') === 'Not now|Only this time', said.buttons.join('|'))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `wallet-grant-prompt-this-time-only-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its heading reads "shop.example wants to use your Bitcoin account" with the grey sentence "Switch off anything you do not want it to use." Under it, one grey line "Address: bc1qcr8t…306fyu (Main account)". Then two rounded rows with a switch each ("See your Bitcoin address" and "Ask you to sign Bitcoin messages and transactions", each with the code BTC_0_1 in mono and the line "Answered by Orivon Wallet" under its name), both on, a Low chip and a High chip. Under the rows a checkbox, not ticked, "Use a separate address for this site", and a dim note "Orivon cannot tell which connections you switched off for this site, so the connection holds for this time only. An address you pick here is kept all the same. Wallet > Connections says why." A red line "Press Only this time twice: a high-risk row is on." sits above the buttons, and only two buttons sit at the bottom, Not now and Only this time; there is no Allow on this site. Nothing is cut or scrolled.',
          action: 'Asked the panel the question the wallet code prompt draws for one Bitcoin code while the wallet cannot tell which connections the person switched off for the site, through the test hook.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Not now')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the card of the question for an Ethereum code stays inside a view the window shortens, scrolls its words and keeps its buttons where they can be pressed (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the wallet question with the lists in windows too short for it', async (check) => {
        await askDevQuestion(app, walletQuestion('ETH_0_1', 'Ethereum', 'Ethereum', ETH_WALLET))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        // The window the launch gave (a screen too small for the usual size gives a shorter one): what the card is, and does, in it is what it must be again after the window has been shortened and given back.
        const [, openHeight] = await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.getContentSize() ?? [1280, 800]) as [number, number]
        const whole = await reach(panel)
        check('in the window it opened in the card sits inside its view and every button is in reach', whole.unreachable.length === 0 && (await panelFits(panel)).fits, JSON.stringify(whole))

        await prepareWindow(app, SHORT_WINDOW)
        check('in a window as short as a 768 px screen leaves, the card settles inside its view', await waitFor(async () => (await panelFits(panel)).fits), JSON.stringify(await panelFits(panel)))
        const short = await reach(panel)
        check('there every button is in reach', short.unreachable.length === 0, JSON.stringify(short))
        // A resize starts the guard over, and a guarded button looks dimmed until it ends: the picture is taken after it.
        await panel.waitForSelector('.q:not(.arming)')
        checkState(check, await captureState(app, `wallet-grant-prompt-lists-short-window-${scheme}`, {
          expected: 'A window 737 px tall, as a 768 px screen leaves it. The question panel floats under the address pill and ends above the window\'s bottom edge with its own rounded border, whole. Its heading reads "shop.example wants to use your Ethereum", then the grey sentence, the grey address line, the two switch rows, "Addresses from" with its three radio rows, the dim note, the unticked checkbox "Use a separate address for this site", the red line "Press Only this time or Allow on this site twice: a high-risk row is on." and the buttons Not now, Only this time and Allow on this site at the bottom, all in view and all at full strength. The card is a few pixels taller than the room the window leaves it, so a thin scrollbar stands at the right edge of its words, which are everything above the red line; the red line and the buttons are not part of what scrolls.',
          action: 'Asked the panel the question the wallet code prompt draws for one Ethereum code with three lists of addresses on, and made the window 737 px tall.',
          pointer: 'keep'
        }))

        await prepareWindow(app, VERY_SHORT_WINDOW)
        check('in a window 480 px tall the view is shorter than the card was, and the card still sits inside it', await waitFor(async () => { const now = await reach(panel); return now.view < whole.card && now.card <= now.view && (await panelFits(panel)).fits }), JSON.stringify(await reach(panel)))
        const tiny = await reach(panel)
        await panel.waitForSelector('.q:not(.arming)')
        check('the words scroll by what the card is too tall for, and every button is still in reach', tiny.scrolls >= 100 && tiny.unreachable.length === 0, JSON.stringify(tiny))
        checkState(check, await captureState(app, `wallet-grant-prompt-lists-very-short-window-${scheme}`, {
          expected: 'A window 480 px tall. The question panel is as tall as the window leaves it and is whole inside its border: the words start at the top, "shop.example wants to use your Ethereum" and what follows it, and are cut by the bottom of their own box, where a thin scrollbar stands at the right edge. Under that box, never scrolled with it, the red line "Press Only this time or Allow on this site twice: a high-risk row is on." and the buttons Not now, Only this time and Allow on this site are in view, all at full strength.',
          action: 'Made the window 480 px tall while the same question was up.',
          pointer: 'keep'
        }))
        check('scrolling the words to their end shows the last line, the checkbox, and leaves the buttons where they were', await lastLineInReach(panel) && (await reach(panel)).unreachable.length === 0 && (await panelFits(panel)).fits)
        await panel.waitForSelector('.q:not(.arming)')
        checkState(check, await captureState(app, `wallet-grant-prompt-lists-very-short-window-scrolled-${scheme}`, {
          expected: 'The same panel with its words scrolled to the end: the heading has gone up, and the last of them, the unticked checkbox "Use a separate address for this site", stands just above the red line "Press Only this time or Allow on this site twice: a high-risk row is on." and the buttons Not now, Only this time and Allow on this site, which have not moved.',
          action: 'Scrolled the words of the same question to their end.',
          pointer: 'keep'
        }))

        await prepareWindow(app, { width: 1280, height: openHeight })
        check('given back the height it opened in, the card is as tall as it was and its words scroll as far as they did', await waitFor(async () => { const now = await reach(panel); return Math.abs(now.card - whole.card) <= 1 && Math.abs(now.scrolls - whole.scrolls) <= 1 }), JSON.stringify({ now: await reach(panel), whole }))
        await answerQuestion(app, 'Not now')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the question for a Nostr code names every Account that could answer, the default first, each with where it is kept and its address (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the wallet question with an Account to pick', async (check) => {
        const wallet: WalletAdditions = {
          lines: [],
          separateLabel: 'Use a separate address for this site',
          accounts: {
            selected: 'a0',
            offers: [
              { id: 'a0', label: 'Main account', where: 'this computer', address: 'npub1qy3x…8ge6k4' },
              { id: 'a1', label: 'Savings', where: 'keys.example', address: 'npub1w3zt…7ycm0u' },
              { id: 'a2', label: 'Account', where: 'vault.example', address: null }
            ]
          }
        }
        await askDevQuestion(app, walletQuestion('NOSTR_0_1', 'Nostr key', 'Nostr', wallet))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('three Accounts are offered, the default first and picked', said.options.join('|') === 'Main account (default)|Savings|Account' && said.picked === 'Main account (default)', JSON.stringify(said.options))
        check('each row says where the Account is kept, then the address it gives', (await panel.locator('.q-option .q-option-detail').allTextContents()).join('|') === 'this computer · npub1qy3x…8ge6k4|keys.example · npub1w3zt…7ycm0u|vault.example', 'details')
        check('the note says where the address comes from, and promises no change the site info cannot make', said.detail.includes('The address comes from the account picked above') && !said.detail.includes('changed later'), said.detail)
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `wallet-grant-prompt-account-picker-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its heading reads "shop.example wants to use your Nostr key" with the grey sentence "Switch off anything you do not want it to use." The two switch rows ("See your Nostr address" with a low chip and "Ask you to sign Nostr messages and transactions" with a high chip) are both on, each with the code NOSTR_0_1 in mono and the line "Answered by Orivon Wallet" under its name. There is no "Address:" line. Below them the small grey heading "Answered by" and three radio rows, the first filled and outlined with the faint accent wash: "Main account (default)" with the dim line "this computer · npub1qy3x…8ge6k4", "Savings" with "keys.example · npub1w3zt…7ycm0u", and "Account" with "vault.example" alone. A dim note under the list reads "The address comes from the account picked above." Under it the switch "Use a separate address for this site", off, and three buttons: Not now, Only this time and Allow on this site. Nothing is cut or overlaps.',
          action: 'Asked the panel the question the wallet code prompt draws for one Nostr code with three Accounts that could answer, through the test hook.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Not now')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)


  for (const [softening, label] of [[{ level: undefined, badge: undefined }, 'red'], [{ level: 4 as const, badge: { level: 4 as const, by: 'Attila' } }, 'amber']] as const) {
    it(`the question a site's own coin puts before it may use an account is ${label} and says it can derive every address (${scheme})`, async () => {
      const { app } = await launchShell({ scheme })
      try {
        await stubNativeDialogs(app)
        await runPhase(`visual state of the Account (specific) question, ${label}`, async (check) => {
          const accounts = [{ id: 'a0', label: 'Main account', where: 'this computer' }, { id: 'a1', label: 'Spare account', where: 'this computer' }]
          await askDevQuestion(app, accountSpecificQuestion('shop.example', { code: 'TOKEN_0_1@shop.example', accounts }, softening))
          const panel = await waitQuestion(app)
          await panel.waitForSelector('.q:not(.arming)')
          const said = await readQuestion(panel)
          check('the row says what the site would learn, in both colours', (await panel.locator('.q-choice').first().innerText()).includes('it can derive every address of the account you pick, so it can see all your balances and activity.'))
          check(`the accounts are the radios, the first selected (${JSON.stringify(said.options)})`, said.options.join('|') === 'Main account (default)|Spare account' && said.picked === 'Main account (default)')
          check(`the granting buttons take ${label === 'red' ? 'two presses' : 'one press'} (${said.doubleNote})`, (said.doubleNote.length > 0) === (label === 'red'))
          const fit = await panelFits(panel)
          check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
          await state(check, app, `account-specific-prompt-${label}-${scheme}`, {
            expected: `A question panel floats under the address pill. Its heading reads "shop.example wants to use your account for its own coin" with the grey sentence "Every signature it asks for still comes to you first." One rounded row with a switch, on: "Use your account to sign for TOKEN_0_1@shop.example", the tag "Account (specific)" and a ${label === 'red' ? 'High (red)' : 'Medium (amber)'} chip, over the dim line "What it learns: it can derive every address of the account you pick, so it can see all your balances and activity." ${label === 'red' ? '' : 'A grey line says the risk is shown as Medium because Attila rates the site Level 4. '}Under it the small grey heading "Use this account" and two radio rows: "Main account (default)" lit with the dim line "this computer", and "Spare account". Not now, Only this time and Allow on this site sit at the bottom${label === 'red' ? '; the last two ask for a second press' : ''}. Nothing is cut or scrolled.`,
            action: 'Asked the panel the question a site\'s own coin puts before it may use an account, through the test hook.',
            pointer: 'keep',
            ignore: [FIXTURE_ADDRESS]
          })
          await answerQuestion(app, 'Not now')
          expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
          check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
        })
      } finally {
        await closeElectron(app)
      }
    }, QA_TEST_TIMEOUT_MS)
  }

  it(`the notice a site is shown when the Account it asked to sign with needs setup says the request was not carried out and points to the Integrations page (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the notice for an Account that needs setup', async (check) => {
        await askDevQuestion(app, noticeSpec('needs-setup', 'https://shop.example'))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the message says the request was not carried out and the detail points to the Integrations page', said.message === NEEDS_SETUP_WORDS && said.detail.includes('Integrations page'), JSON.stringify(said))
        check('the buttons are Close and Open Integrations, and neither asks for a second press', [...said.buttons].sort().join('|') === 'Close|Open Integrations' && said.doubleNote === '', JSON.stringify(said.buttons))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `wallet-needs-setup-notice-${scheme}`, {
          expected: 'A small question panel floats under the address pill at the left of the window, over the new tab page. Its first line, small and bold, reads "https://shop.example". Under it, in bold, "An Account this site asked to use needs setup, so its request was not carried out." Under that, one grey sentence "Open the Integrations page and read the row of the Account to see why." At the bottom right sit two buttons: a plain Close and, to its right, a filled accent button Open Integrations with a focus ring. Neither asks for a second press, and nothing is cut or scrolled.',
          action: 'Asked the panel the notice a site is shown when the Account it asked to sign with needs setup, through the test hook.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Close')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
