// Visual QA of what the wallet package adds to the consent question and to the site info popover: the question that asks a site for a wallet
// code names the address it would be given and offers an address of its own (and, when more than one list is on, the lists the address
// comes from, the one in use selected, each with its address); the Uses page shows the address a connected site was given; the page behind
// its Change link picks the main address or one of its own and the list. Each state is audited in light and in dark, compared with a
// machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { PHRASE } from '../../../wallet/btc/tests/psbt-fixtures.js'
import type { WalletAdditions } from '../../../main/consent/code-grant-words.js'
import { askUseTracked, closeSiteInfo, openSiteInfo, registerBareSite, startAppServer } from '../../../../test/integrations/use-support.js'
import { verifierListening } from '../../../../test/integrations/code-support.js'
import { WALLET_ACCOUNT_NAME } from '../../../../test/integrations/wallet-package-support.js'
import { BTC_ADDRESS_0, ETH_ADDRESS_0, ETH_WALLET, FIXTURE_ADDRESS, FIXTURE_TITLE, LEGACY_ADDRESS, SCHEMES, panelFits, state, walletQuestion } from '../../../../test/support/wallet-consent-visual-support.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

for (const scheme of SCHEMES) {
  it(`the question for a wallet code names the address, offers one of its own and no list when one list is on (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the wallet question with an address and an address of its own', async (check) => {
        const wallet: WalletAdditions = { lines: [`Address: ${BTC_ADDRESS_0} (Main account)`], separateLabel: 'Use a separate address for this site' }
        await askDevQuestion(app, walletQuestion('BTC_0_1', 'Bitcoin account', 'Bitcoin', wallet))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the address the site would be given is one of the lines under the message', said.facts.includes(`Address: ${BTC_ADDRESS_0} (Main account)`), JSON.stringify(said.facts))
        check('the switch for an address of its own is there, off, and no list is offered', (await panel.locator('.q-check span').textContent()) === 'Use a separate address for this site' && !(await panel.locator('.q-check input').isChecked()) && said.options.length === 0)
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `wallet-grant-prompt-address-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its heading reads "shop.example wants to use your Bitcoin account" with the grey sentence "Switch off anything you do not want it to use." Under it, one grey line "Address: bc1qcr8t…306fyu (Main account)". Then two rounded rows with a switch each, both on: "See your Bitcoin address" with a Low chip and "Ask you to sign Bitcoin messages and transactions" with a High chip, each with its code BTC_0_1 and a dim line. Under the rows a checkbox, not ticked, with "Use a separate address for this site". Not now, Only this time and Allow on this site sit at the bottom; the last two ask for a second press because a High row is on. Nothing is cut or scrolled.',
          action: 'Asked the panel the question the wallet code prompt draws for one Bitcoin code, through the test hook.',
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

  it(`the question for an Ethereum code lists the address lists, the one in use selected, each with its address (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the wallet question with the lists the address may come from', async (check) => {
        await askDevQuestion(app, walletQuestion('ETH_0_1', 'Ethereum', 'Ethereum', ETH_WALLET))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('three lists are offered, the first selected', said.options.join('|') === 'Ethereum (MetaMask path) (default)|Ledger Live path|Legacy path' && said.picked === 'Ethereum (MetaMask path) (default)', JSON.stringify(said.options))
        check('each list says the address it gives', (await panel.locator('.q-option .q-option-detail').allTextContents()).join('|') === [ETH_ADDRESS_0, ETH_ADDRESS_0, LEGACY_ADDRESS].join('|'))
        check('the note says the list can be changed later in the site info', said.detail.includes('It can be changed later in the site info.'), said.detail)
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `wallet-grant-prompt-lists-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its heading reads "shop.example wants to use your Ethereum". Under the sentence, one grey line "Address: 0x9858Ef…aEda94 (Main account)". The two switch rows ("See your Ethereum address", "Ask you to sign Ethereum messages and transactions") are on. Below them the small grey heading "Addresses from" and three radio rows: "Ethereum (MetaMask path) (default)" first, filled and outlined with the faint accent wash and the dim line "0x9858Ef…aEda94" under it, then "Ledger Live path" with the same dim address and "Legacy path" with "0xB8Fd42…45FD6A". A dim note under the list reads "The address comes from the list picked above. It can be changed later in the site info." The unticked checkbox "Use a separate address for this site" and the three buttons are at the bottom. Nothing is cut or scrolled.',
          action: 'Asked the panel the question the wallet code prompt draws for one Ethereum code with three lists of addresses on, through the test hook.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Not now')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the Uses page shows the address a connected site was given, and the page behind Change picks an address of its own and a list (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}) } })
    const served = await startAppServer()
    try {
      await stubNativeDialogs(app)
      expect(await verifierListening(app)).toBe(true)
      await runPhase('visual state of the wallet row of the site info and the page that changes it', async (check) => {
        await registerBareSite(app, served.origin, 'visual-wallet-row')
        const view = await visit(app, chrome, `${served.origin}/`)
        const asked = askUseTracked(served, view, ['ETH_0_1'])
        await waitQuestion(app)
        await answerQuestion(app, 'Allow on this site')
        await asked.outcome
        const popup = await openSiteInfo(app, chrome)
        await popup.click('#uses-summary')
        await popup.waitForSelector('#wallet-list .wallet-row')
        await popup.mouse.move(1, 1)
        const row = await popup.locator('#wallet-list .wallet-row').evaluate((el) => ({ title: el.querySelector('.wallet-title')?.textContent ?? '', address: el.querySelector('.wallet-address')?.textContent ?? '', meta: el.querySelector('.wallet-meta')?.textContent ?? '', change: el.querySelector('.link-button')?.textContent ?? '' }))
        check(`the row names the code, the address cut to fit, whose Account holds it and the link (${JSON.stringify(row)})`, row.title === 'Ethereum address: ' && row.address === ETH_ADDRESS_0 && row.meta.startsWith(`${WALLET_ACCOUNT_NAME} · Main address`) && row.change === 'Change')
        await state(check, app, `site-info-wallet-row-${scheme}`, {
          expected: 'The site info popup under the key button is open on its Uses page: the back arrow and the bold title "Uses from your browser", the grey sentence, three rounded rows with a switch each, all on ("Ethereum (addresses)", "Ethereum (series)" and "Ethereum (sign)", each over the grey line "ETH_0_1 · Orivon Ethereum (this computer)"), then a rule and the small grey capitals "ADDRESS FOR THIS SITE" over one row: "Ethereum address: " in grey followed by "0x9858Ef…aEda94" in medium weight, a grey line under it "Account from wallet.orivon.eth · Main address · Connected when you allowed it", and the link "Change" at the right end. The row is whole, wraps nothing out of the popup and nothing scrolls sideways.',
          action: 'Visited a registered site, allowed Ethereum addresses on it, opened the key and pressed the Uses row.',
          ignore: [FIXTURE_ADDRESS]
        })
        await popup.click('#wallet-list .wallet-row .link-button')
        await popup.waitForSelector('#address-page:not([hidden]) #address-list')
        await popup.mouse.move(1, 1)
        const radios = await popup.locator('#address-page .radio-row').evaluateAll((rows) => rows.map((el) => `${el.querySelector('.radio-label')?.textContent ?? ''}|${el.getAttribute('aria-checked') ?? ''}`))
        check(`the main address and the first list are the ones picked (${JSON.stringify(radios)})`, radios.join('/') === 'Main|true/Separate for this site|false/Ethereum (MetaMask path)|true/Ledger Live path|false/Legacy path|false')
        await state(check, app, `site-info-wallet-change-${scheme}`, {
          expected: 'The site info popup is on its page "Address for http://127.0.0.1:PORT" (the port changes with every run): the back arrow and the bold title, then the grey sentence "Ethereum address. The address this site sees. An address of its own is given to this site only." Under it a group of two radio rows: "Main" lit (filled dot, outlined, faint wash) with the dim address "0x9858Ef…aEda94" under it, and "Separate for this site" with the dim line "A new address is made when you choose this". A rule, the small grey capitals "ADDRESSES FROM" and three radio rows: "Ethereum (MetaMask path)" lit with its dim address, "Ledger Live path" and "Legacy path" each with a dim address. Nothing is cut and nothing scrolls sideways.',
          action: 'Pressed Change on the wallet row of the Uses page.',
          ignore: [FIXTURE_ADDRESS, FIXTURE_TITLE]
        })
        await closeSiteInfo(app, popup)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
      await served.close()
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}
