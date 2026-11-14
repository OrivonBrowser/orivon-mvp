// Visual QA of orivon://wallet/send, the wallet page's Send view: the empty form, a name of an installed name resolver answered with its card, a name of Orivon's own ENS answered with its card,
// a name that has no account, a typed address with a wrong checksum, the notice a private window draws in place of the form, and the payment sheet Continue opens on the same tab. Each in light
// and in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). No state shows an answer that is
// proven: no run of this suite has a block to prove, so the words of a proven card are proven by the unit test of the view's words alone.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { waitConfirm } from '../support/confirm-support.js'
import { runPhase, APP_CLOSE_RACE_MS, closeElectronApp } from '../support/e2e-helpers.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { findChrome } from '../support/smoke-helpers.mjs'
import { WRONG_CHECKSUM, lookUp, openWallet, startSendRig, textOf } from '../support/wallet-send-support.js'
import { seedAccountRow } from '../support/wallet-types-support.js'
import { settledSheet } from '../integrations/pay-sheet-support.js'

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
const FORM = 'the heading "Send" with, under it, the small grey line "From" followed by "Main account" in bold and the account\'s address in full in a monospace face, then three labelled fields one under another with the same left edge: "Asset" (a drop-down), "Amount" (a text box with the unit after it) and "To" (a text box)'

it('orivon://wallet/send draws the empty form, an installed resolver\'s answer, Orivon\'s own answer, a name with no account, a wrong checksum, and the payment sheet Continue opens', async () => {
  const sending = await startSendRig(rpc.url)
  const profile = await sending.install()
  try {
    for (const [at, scheme] of SCHEMES.entries()) {
      const app = await sending.launch(profile, scheme)
      try {
        await runPhase(`visual states of the Send view (${scheme})`, async (check) => {
          const wallet = await openWallet(app, findChrome(app))
          await wallet.waitForSelector('#send-to')
          await wallet.mouse.move(1270, 20)
          await state(check, app, `wallet-send-empty-${scheme}`, {
            expected: `orivon://wallet at /send is open: the heading "Wallet" with a grey line under it, ${SIDEBAR}, and on the right ${FORM}. The "Asset" drop-down reads "ETH · Ethereum", the "Amount" box shows the grey hint "0.0" with "ETH" after it, the "To" box shows the grey hint "Address or name, such as alice.eth". Under the fields the filled indigo button "Continue" is dimmed, and under it a grey sentence "Orivon looks the name up again right before you sign, and stops the send if the answer changed." No card, red sentence or status line is drawn. The words are whole, nothing overlaps or is cut, and the fields and the button share the same left edge.`,
            action: 'Opened orivon://wallet/send in a profile with the test Account and an installed name resolver.'
          })

          await wallet.fill('#send-amount', '0.01')
          await lookUp(wallet, 'shop.fixturens')
          await wallet.mouse.move(1270, 20)
          await state(check, app, `wallet-send-installed-answer-${scheme}`, {
            expected: `orivon://wallet at /send with ${SIDEBAR}. The form shows "0.01" in the "Amount" box and "shop.fixturens" in the "To" box, which has the indigo outline of a focused field. Under "To" stands one framed card: "Name" with "shop.fixturens" in bold, "Account" with the account in full (0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed) in monospace and a small "Copy" button beside it, and "Answered by" with "Fixture names (a name resolver you installed)". Under the rows a sentence in orange-brown (light) or orange (dark), "Not proven. Fixture names, a name resolver you installed, answered, and Orivon cannot check its answer.", and no caution box. The button "Continue" under the card is filled indigo and enabled. The card's labels sit in a grey column, its values share one left edge, the words are whole and nothing overlaps.`,
            action: 'Typed 0.01 as the amount and the name of the installed resolver as the recipient, and pressed Enter.'
          })

          await lookUp(wallet, 'pay.eth')
          await wallet.mouse.move(1270, 20)
          await state(check, app, `wallet-send-eth-answer-${scheme}`, {
            expected: `orivon://wallet at /send with ${SIDEBAR}. The "To" box holds "pay.eth" with the indigo outline of a focused field. The card under it shows "Name" with "pay.eth" in bold, "Account" with 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045 in full in monospace and a small "Copy" button, and "Answered by" with "fixture (Orivon's ENS)". Under the rows a sentence in orange-brown (light) or orange (dark), "Not proven. Orivon's ENS read it from fixture without the light client." The enabled filled button "Continue" is under the card. Nothing overlaps or is cut.`,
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
            expected: 'The wallet page at /send is dimmed under a translucent wash that stops at the address bar and the tab strip, with one payment sheet centred on it, wider than the form. Header: "Your wallet" as the one that asks, with "Operation not rated" at the right, and the line "asks you to send 0.01 ETH". Under it one card with an accent edge: "Send 0.01 ETH" with a "Medium risk" pill at the right, an orange pill "Name answer not proven", and the facts "Amount" 0.01 ETH, "Paid to" pay.eth, "Account" 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045 in full, "Answered by" fixture (Orivon\'s ENS) and "Proof" "Not proven: the answer is the word of whoever answered". Under the card one selected route "1 Main account ETH (Ethereum) -> 0xd8dA..6045 not rated fee 0.0000315 ETH about 1 min" with a "1 step" pill. At the foot "Details", the grey line "Pay does not sign: each step asks for its own signature.", "Cancel" and the accent-coloured "Pay with 1". Under the wash, the page shows the dimmed Continue and the line "Waiting for your answer in the payment sheet.". Nothing overlaps, no row is cut off, the sheet has no scrollbar.',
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

for (const scheme of SCHEMES) {
  it(`orivon://wallet/send draws one notice in a private window (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, args: ['--orivon-private'], env: { ORIVON_TEST_PASSWORD_KEYRING: '1' }, seedProfile: seedAccountRow(true) })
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
