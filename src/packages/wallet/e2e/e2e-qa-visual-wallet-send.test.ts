// Visual QA of orivon://wallet/send, the wallet page's Send view: the empty form, a name of an installed name resolver answered with its card, a name of Orivon's own ENS answered with its card,
// a name that has no account, a typed address with a wrong checksum, the notice a private window draws in place of the form, the payment sheet Continue opens on the same tab, the signature sheet of
// a send by name, the sheet that says the name's answer changed before the key was used, and the form once the send went out. Each in light and in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). No state shows an answer that is
// proven: no run of this suite has a block to prove, so the words of a proven card are proven by the unit test of the view's words alone.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../../../../test/support/confirm-support.js'
import { runPhase, APP_CLOSE_RACE_MS, closeElectronApp } from '../../../../test/support/e2e-helpers.js'
import { startEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../../../../test/support/qa-visual.js'
import { findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { WRONG_CHECKSUM, lookUp, openSendView, openWallet, startSendRig, textOf } from '../../../../test/support/wallet-send-support.js'
import { CHANGED_TABLE, PAY_TABLE, resolverSeam, startMiningFixture, toSignature } from '../../../../test/support/wallet-send-pays-support.js'
import { launchPrivateWithWallet } from '../../../../test/support/wallet-types-support.js'
import { settledSheet } from '../../../../test/integrations/pay-sheet-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

let rpc: RunningEthRpcFixture

beforeAll(async () => { rpc = await startEthRpcFixture() }, 60_000)

afterAll(async () => {
  await rpc.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

const SIDEBAR = 'a left column with five lines "Accounts", "Send" (selected), "Addresses", "Connections" and "Activity"'
const FORM = 'the heading "Send" with, under it, the small grey line "From" followed by "Account from wallet.orivon.eth" in bold and the account\'s address in full in a monospace face, then three labelled fields one under another with the same left edge: "Asset" (a drop-down), "Amount" (a text box with the unit after it) and "To" (a text box)'

it('orivon://wallet/send draws the empty form, an installed resolver\'s answer, Orivon\'s own answer, a name with no account, a wrong checksum, and the payment sheet Continue opens', async () => {
  const sending = await startSendRig(rpc.url)
  const profile = await sending.install()
  try {
    for (const [at, scheme] of SCHEMES.entries()) {
      const app = await sending.launch(profile, scheme)
      try {
        await runPhase(`visual states of the Send view (${scheme})`, async (check) => {
          const wallet = await openSendView(app, findChrome(app))
          await wallet.mouse.move(1270, 20)
          await state(check, app, `wallet-send-empty-${scheme}`, {
            expected: `orivon://wallet at /send is open: the heading "Wallet" with a grey line under it, ${SIDEBAR}, and on the right ${FORM}. The "Asset" drop-down reads "ETH · Ethereum", the "Amount" box shows the grey hint "0.0" with "ETH" after it, the "To" box shows the grey hint "Address or name, such as alice.eth". Under the fields the filled indigo button "Continue" is dimmed, and under it a grey sentence "Orivon looks the name up again right before you sign, and stops the send if the answer changed." No card, red sentence or status line is drawn. The words are whole, nothing overlaps or is cut, and the fields and the button share the same left edge.`,
            action: 'Opened orivon://wallet/send in a profile with the test Account and an installed name resolver.'
          })

          await wallet.fill('#send-amount', '0.01')
          await lookUp(wallet, 'shop.fixturens')
          await wallet.mouse.move(1270, 20)
          await state(check, app, `wallet-send-installed-answer-${scheme}`, {
            expected: `orivon://wallet at /send with ${SIDEBAR}. The form shows "0.01" in the "Amount" box and "shop.fixturens" in the "To" box, which has the indigo outline of a focused field. Under "To" stands one framed card: "Name" with "shop.fixturens" in bold, "Account" with the account in full (0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed) in monospace and a small "Copy" button beside it, and "Answered by" with "Fixture names". Under the rows a sentence in orange-brown (light) or orange (dark), "Not proven. Fixture names answered, and Orivon cannot check its answer.", and no caution box. The button "Continue" under the card is filled indigo and enabled. The card's labels sit in a grey column, its values share one left edge, the words are whole and nothing overlaps.`,
            action: 'Typed 0.01 as the amount and the name of the installed resolver as the recipient, and pressed Enter.'
          })

          await lookUp(wallet, 'pay.eth')
          await wallet.mouse.move(1270, 20)
          await state(check, app, `wallet-send-eth-answer-${scheme}`, {
            expected: `orivon://wallet at /send with ${SIDEBAR}. The "To" box holds "pay.eth" with the indigo outline of a focused field. The card under it shows "Name" with "pay.eth" in bold, "Account" with 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045 in full in monospace and a small "Copy" button, and "Answered by" with "fixture". Under the rows a sentence in orange-brown (light) or orange (dark), "Not proven. fixture answered, and Orivon cannot check its answer." The enabled filled button "Continue" is under the card. Nothing overlaps or is cut.`,
            action: 'Looked up pay.eth, a name of Orivon\'s own ENS in the test build, with the amount 0.01 still typed.'
          })

          await lookUp(wallet, 'nobody.eth')
          await wallet.mouse.move(1270, 20)
          await state(check, app, `wallet-send-no-account-${scheme}`, {
            expected: `orivon://wallet at /send with ${SIDEBAR}. The "To" box holds "nobody.eth" with the indigo outline of a focused field, and under it, where the card was, one red sentence "nobody.eth has no Ethereum account, so nothing can be sent to it." No card is drawn. The button "Continue" is dimmed. The red sentence is whole and sits under the "To" box with the same left edge.`,
            action: 'Looked up nobody.eth, a name that holds a Bitcoin account and no Ethereum account.'
          })

          await lookUp(wallet, WRONG_CHECKSUM)
          await wallet.mouse.move(1270, 20)
          await state(check, app, `wallet-send-bad-checksum-${scheme}`, {
            expected: `orivon://wallet at /send with ${SIDEBAR}. The "To" box holds the address 0xD8dA6BF26964aF9D7eEd9e03E53415D37aA96045 with the indigo outline of a focused field, and under it one red sentence "This address has a mistake in its capital letters (its checksum), so it may be mistyped. Check it, or paste it again." No card is drawn and the address is not repeated in the sentence. The button "Continue" is dimmed. The sentence is whole and nothing overlaps.`,
            action: 'Typed an address whose capital letters do not match its checksum.'
          })

          await lookUp(wallet, 'pay.eth')
          await wallet.click('#send-continue')
          const sheet = await waitConfirm(app)
          await settledSheet(sheet)
          check('the sheet names the wallet as the one that asks and the name and account it pays', (await textOf(sheet, '.cs-asker')).includes('Your wallet') && (await textOf(sheet, '.cs')).includes('Paid to'))
          await state(check, app, `wallet-send-payment-sheet-${scheme}`, {
            expected: 'The wallet page at /send is dimmed under a translucent wash that stops at the address bar and the tab strip, with one payment sheet centred on it, wider than the form. Header: "Your wallet" as the one that asks, with "Operation not rated" at the right, and the line "asks you to send 0.01 ETH". Under it one card with an accent edge: "Send 0.01 ETH" with a "Medium risk" pill at the right, an orange pill "Name answer not proven", and the facts "Amount" 0.01 ETH, "Paid to" pay.eth, "Account" 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045 in full, "Answered by" fixture and "Proof" "Not proven: the answer is the word of whoever answered". Under the card one selected route "1 Account 0.01 ETH (Ethereum) -> 0xd8dA..6045 not rated fee 0.0000315 ETH about 1 min" with a "1 step" pill. At the foot "Details", the grey line "Pay does not sign: each step asks for its own signature.", "Cancel" and the accent-coloured "Pay with 1". Under the wash, the page shows the dimmed Continue and the line "Waiting for your answer in the payment sheet.". Nothing overlaps, no row is cut off, the sheet has no scrollbar.',
            action: 'Looked up pay.eth, pressed Continue with 0.01 ETH and waited out the sheet\'s guard.',
            audit: { pages: [sheet], verticalScroll: 'forbid' }
          })
        })
      } finally {
        await closeElectronApp(app, APP_CLOSE_RACE_MS, at < SCHEMES.length - 1 ? { keepProfile: true } : {})
      }
    }
  } finally {
    await sending.close()
  }
}, QA_TEST_TIMEOUT_MS * 8)

it('orivon://wallet/send draws the signature sheet of a send by name, the sheet that says the name\'s answer changed, and the form once the send went out', async () => {
  const chain = await startMiningFixture()
  const sending = await startSendRig(chain.url, PAY_TABLE)
  try {
    for (const scheme of SCHEMES) {
      // A fresh profile for each scheme: a send that reached the chain stays under way in the profile, and would hold the next launch's address.
      const app = await sending.launch(await sending.install(), scheme)
      try {
        await runPhase(`visual states of a send by name (${scheme})`, async (check) => {
          const wallet = await openSendView(app, findChrome(app))

          const first = await toSignature(app, wallet, 'shop.fixturens')
          const labels = (await readConfirm(first.signing)).shellRows.map((row) => row.split(':')[0])
          check('the signature sheet names the wallet as the one that asks and the name, the account, who answered and the proof', (await textOf(first.signing, '.cs-asker')).includes('Your wallet') && ['Paid to', 'Account', 'Answered by', 'Proof'].every((label) => labels.includes(label)))
          await state(check, app, `wallet-send-signature-sheet-${scheme}`, {
            expected: `The wallet page at /send is dimmed under a translucent wash that stops at the address bar and the tab strip, with one signature sheet centred on it. Header: "Your wallet" as the one that asks, with "Operation not rated" at the right, and the line "asks you to sign with your account". Under it one card with a red edge (pink in dark): the italic quoted line "Send 0.01 ETH to 0x5aAe...eAed" with a red "High risk" pill at the right, under it the grey line "Read by Orivon Ethereum (as it names itself), Not rated" with the name in bold, and an amber pill "Name answer not proven". The facts sit in a grey label column: "Paid to" shop.fixturens, "Account" 0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed in full, "Answered by" Fixture names and "Proof" "Not proven: the answer is the word of whoever answered". Under them a dashed box headed "SAID BY ORIVON ETHEREUM (AS IT NAMES ITSELF)" in small capitals holds the request's own rows: "Network" Ethereum (1), "To" the same address in monospace, "Amount" 0.01 ETH, "Fee" up to 0.0000394 ETH and "Nonce" 5. Every row is in view and the card has no scrollbar. Under the card stands the small capital heading "SHOWN BY ORIVON WALLET (HTTPS://WALLET.ORIVON.ETH)" and a framed panel (white in light, near black in dark) as tall as what the wallet's own page draws, with no empty space under it: the bold "Orivon Wallet" and the grey sentence "Your keys are kept by this wallet. It signs only what you confirm in the sheet.". The panel is about as tall as those two lines and the sheet ends a little under the buttons, so the sheet is shorter than the window leaves it. At the foot the grey line "Only Reject and Sign here answer", "Reject" and the accent-coloured "Sign (press twice)". Under the wash only the page's heading, its grey line and the left column show at the left of the sheet. Nothing overlaps, and the sheet itself has no scrollbar.`,
            action: 'Looked up shop.fixturens (an installed name resolver), pressed Continue with 0.01 ETH, pressed Pay, and waited out the signature sheet\'s guard.',
            audit: { pages: [first.signing], verticalScroll: 'forbid' }
          })
          await pressReject(first.signing)
          expect(await waitFor(async () => await confirmGone(app), 30_000)).toBe(true)

          await wallet.goto('orivon://wallet/send')
          await wallet.waitForSelector('#send-to')
          const changed = await toSignature(app, wallet, 'swap.fixturens')
          await resolverSeam(app, 'setFixtureAccounts', CHANGED_TABLE)
          await pressConfirm(changed.signing)
          await changed.signing.waitForSelector('.cs-failure', { timeout: 60_000 })
          const failure = await textOf(changed.signing, '.cs-failure')
          check('the sheet says why nothing was signed, in the browser\'s own sentence with no word about the Account', failure.includes('changed after the person looked it up') && !failure.includes('Your account could not sign'))
          // The page behind the sheet reads the send's status every 500 ms, so the picture waits until it says why the send ended: it never shows the page mid-send, which a first baseline once did.
          expect(await waitFor(async () => (await textOf(wallet, '.send-status')).startsWith('The account swap.fixturens is paid to changed'), 15_000)).toBe(true)
          await state(check, app, `wallet-send-changed-${scheme}`, {
            expected: `The wallet page at /send is dimmed under a translucent wash that stops at the address bar and the tab strip, with one signature sheet centred on it. Header: "Your wallet" as the one that asks, with "Operation not rated" at the right, and the line "asks you to sign with your account". Under it one card with a red edge (pink in dark): the italic quoted line "Send 0.01 ETH to 0x7099...79C8" with the red "High risk" pill, the grey line "Read by Orivon Ethereum (as it names itself), Not rated" and the amber pill "Name answer not proven". The facts are the same rows as the sheet before it: "Paid to" swap.fixturens, "Account" 0x70997970C51812dc3A010C7d01b50e0d17dc79C8 in full (the one the person was shown, not the new answer), "Answered by" Fixture names and "Proof" "Not proven: the answer is the word of whoever answered", then the dashed box "SAID BY ORIVON ETHEREUM (AS IT NAMES ITSELF)" with "Network" Ethereum (1), "To" the same address, "Amount" 0.01 ETH, "Fee" up to 0.0000394 ETH and "Nonce" 5, every row in view and the card with no scrollbar, as before. Under the card the same "SHOWN BY ORIVON WALLET (HTTPS://WALLET.ORIVON.ETH)" heading and framed panel of the wallet's page, as tall as its heading and one sentence. Where "Reject" and "Sign (press twice)" were, one bold red sentence reads "The account a name is paid to changed after the person looked it up, so the send was stopped and nothing was sent." with no word about the Account before it and the accent-coloured "Close" button at its right. Nothing overlaps, and the sheet itself has no scrollbar.`,
            action: 'Looked up swap.fixturens, pressed Continue and Pay, let the name resolver answer another account, and pressed Confirm on the signature sheet.',
            audit: { pages: [changed.signing], verticalScroll: 'forbid' }
          })
          await changed.signing.locator('.cs-close').click()
          expect(await waitFor(async () => await confirmGone(app), 30_000)).toBe(true)

          await wallet.goto('orivon://wallet/send')
          await wallet.waitForSelector('#send-to')
          const sent = await toSignature(app, wallet, 'shop.fixturens')
          const before = chain.sends.length
          await pressConfirm(sent.signing)
          expect(await waitFor(() => chain.sends.length === before + 1, 30_000)).toBe(true)
          expect(await waitFor(async () => (await textOf(wallet, '.send-status')).startsWith('Sending.'), 15_000)).toBe(true)
          expect(await waitFor(async () => await confirmGone(app), 30_000)).toBe(true)
          await wallet.mouse.move(1270, 20)
          await state(check, app, `wallet-send-sent-${scheme}`, {
            expected: 'orivon://wallet at /send with the sidebar line "Send" selected and no sheet over it. The form shows "From" Account from wallet.orivon.eth and its address, the "Asset" drop-down "ETH · Ethereum", "0.01" in the "Amount" box with "ETH" after it, and "shop.fixturens" in the "To" box. Under "To" stands the framed card of the answer: "Name" shop.fixturens in bold, "Account" 0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed in full with a small "Copy" button, "Answered by" Fixture names, and the orange-brown (light) or orange (dark) sentence "Not proven. Fixture names answered, and Orivon cannot check its answer." The "Continue" button under the card is dimmed, and under it the line "Sending. This can take a moment." is drawn in the page\'s text colour, above the grey note "Orivon looks the name up again right before you sign, and stops the send if the answer changed." Nothing overlaps or is cut.',
            action: 'Pressed Confirm on the signature sheet of a send to shop.fixturens and waited for the form to say the send is under way.'
          })
        })
      } finally {
        await closeElectronApp(app, APP_CLOSE_RACE_MS)
      }
    }
  } finally {
    await sending.close()
    await chain.close()
  }
}, QA_TEST_TIMEOUT_MS * 10)

for (const scheme of SCHEMES) {
  it(`orivon://wallet/send draws one notice in a private window (${scheme})`, async () => {
    const { app, chrome } = await launchPrivateWithWallet(true, { scheme, env: { ORIVON_TEST_PASSWORD_KEYRING: '1' } })
    try {
      await runPhase('visual state of the Send view in a private window', async (check) => {
        const page: Page = await openWallet(app, chrome)
        await page.waitForSelector('.private-words')
        check('no field of the form is drawn', (await page.locator('#send-to, #send-amount, #send-asset, #send-continue').count()) === 0)
        await page.mouse.move(1270, 20)
        await state(check, app, `wallet-send-private-${scheme}`, {
          expected: `orivon://wallet at /send in a private window: the heading "Wallet" with a grey line under it, ${SIDEBAR}, and on the right the heading "Send" over one sentence "Sending is not available in a private window. Open the wallet in a normal window to send." There is no field, no button and no card. The sentence is whole and nothing overlaps.`,
          action: 'Started a private window on a profile whose built-in Account is allowed there and opened orivon://wallet/send.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
