// Visual QA of the series of transactions a site is sending, in the wallet popover: the line that leads to them while one is being sent, and the page "Transactions in a row" with a series that
// went through, one being sent at its second step with Stop, one stopping while its transaction is out, one stopped by the person and one that stopped at a reverted step. Light and dark, audited,
// compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The site is a loopback origin whose port changes, so every
// state that names it allows a wider difference than the default.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { startEsploraNames } from '../../../../test/support/esplora-fixture.js'
import type { EsploraNames } from '../../../../test/support/esplora-fixture.js'
import { verifierListening } from '../../../../test/integrations/code-support.js'
import { deposit, openSeriesPage, openWalletPopover, sendSeries, seriesStatus, seriesSite, transfer, untilRows, WALLET_ADDRESS, DEPOSIT } from '../../../../test/integrations/series-wallet-support.js'
import type { SeriesSite } from '../../../../test/integrations/series-wallet-support.js'
import { pressKey, runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { spareBelowContent } from '../../../../test/support/popover-fit.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, popupSized, prepareWindow, type Check, type StateSpec } from '../../../../test/support/qa-visual.js'
import { startSeriesChain } from '../../../../test/support/series-chain-fixture.js'
import type { RunningSeriesChain } from '../../../../test/support/series-chain-fixture.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

const PART = '/wallet-popover/'
/** The site's port changes between runs, and so do the digits it draws in the address bar and in each row. */
const NAMES_A_PORT = 0.002
const SLOW = 150_000

let chain: RunningSeriesChain
let esplora: EsploraNames
const sites: SeriesSite[] = []

beforeAll(async () => {
  chain = await startSeriesChain()
  esplora = await startEsploraNames()
}, 60_000)

afterAll(async () => {
  await Promise.all(sites.map(async (site) => { await site.server.close() }))
  await esplora.close()
  await chain.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** The popover reaches no more than two pixels below its content and its page's bottom padding, and no less: it is as tall as the page it shows. */
async function expectAsTallAsContent (popover: Page, label: string): Promise<void> {
  expect(Math.abs(await spareBelowContent(popover)), `${label}: the popover is as tall as its content`).toBeLessThanOrEqual(2)
}

async function ended (where: SeriesSite, id: string, wanted: string): Promise<void> {
  expect(await waitFor(async () => (await seriesStatus(where, id))?.state === wanted, 60_000), `the series ends ${wanted}`).toBe(true)
}

async function closePopover (app: ElectronApplication): Promise<void> {
  await pressKey(app, PART, 'Escape')
  expect(await waitFor(async () => !app.windows().some((w) => w.url().includes('/renderer/wallet-popover/index.html') && !w.isClosed()))).toBe(true)
}

for (const scheme of SCHEMES) {
  it(`the wallet popover lists the series sites are sending: going through, being sent, stopping, stopped by the person and stopped at a reverted step (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: chain.url, ...esplora.env } })
    try {
      expect(await verifierListening(app)).toBe(true)
      const where = await seriesSite(app, chrome, `visual-series-${scheme}`)
      sites.push(where)
      await runPhase('visual states of the series in the wallet popover', async (check) => {
        const through = (await sendSeries(app, where, [transfer(), transfer(), transfer()])).progress
        await ended(where, through.id, 'done')
        let popover = await openWalletPopover(app, chrome)
        await openSeriesPage(popover)
        await untilRows(popover, 'the series that went through is listed', (rows) => rows.length === 1 && rows[0]?.status === 'done')
        expect(await popupSized(app, PART)).toBe(true)
        await expectAsTallAsContent(popover, 'the series that went through')
        await state(check, app, `series-popover-done-${scheme}`, {
          expected: 'The wallet popover is open under the Wallet button, inside the window, about 380px wide. Its header row has a "Back" link at the left and the heading "Transactions in a row". Under it one framed row: a green check mark and a site address of the form "127.0.0.1:" followed by a port number in bold, then the line "All 3 transactions were sent and are in blocks." and under it, in a smaller grey face, "Fees paid: 0.000063 ETH.". The row has no button. Nothing is cut off, overlaps or sits outside the popover, and the popover ends just under the row.',
          action: 'Sent a series of three transfers from a site granted the series group, answered its one sheet with Send all, waited until it was done, and opened the series page of the wallet popover.',
          maxDiffRatio: NAMES_A_PORT
        })
        await closePopover(app)

        const first = chain.nonceOf(WALLET_ADDRESS)
        // The second transaction of the next series is taken by the node and kept out of every block until the spec lets it in.
        chain.hold = (tx) => tx.nonce === first + 1
        const held = (await sendSeries(app, where, [transfer({ label: 'Approve' }), transfer({ label: 'Deposit' }), transfer({ label: 'Claim' })])).progress
        popover = await openWalletPopover(app, chrome)
        await popover.locator('[data-key="series"]').waitFor({ timeout: 30_000 })
        expect(await popover.locator('[data-key="payments"]').count()).toBe(0)
        expect(await popover.locator('[data-key="series"]').textContent()).toBe('Sending transactions in a row (1) ›')
        expect(await popupSized(app, PART)).toBe(true)
        await state(check, app, `series-popover-line-${scheme}`, {
          expected: 'The wallet popover is open under the Wallet button, inside the window, with the Account\'s three rows (Ethereum, Bitcoin, Nostr). Between the rows and "Recent activity" there is one line-shaped button that reads "Sending transactions in a row (1)" followed by a right-pointing arrow, aligned with the rows and in the same face as a link. There is no "Payments in progress" line. Nothing is cut off or overlaps.',
          action: 'Sent a series of three transfers whose second transaction the node holds out of every block, and opened the wallet popover.',
          maxDiffRatio: NAMES_A_PORT
        })
        await popover.locator('[data-key="series"]').click()
        await popover.locator('[data-key="series-back"]').waitFor({ timeout: 10_000 })
        await untilRows(popover, 'the series reads step 2 while its transaction is held', (rows) => rows.length === 2 && rows[0]?.now === 'Sending step 2 of 3.')
        expect(await popupSized(app, PART)).toBe(true)
        await expectAsTallAsContent(popover, 'the series being sent')
        await state(check, app, `series-popover-sending-${scheme}`, {
          expected: 'The wallet popover shows the page "Transactions in a row" with a "Back" link at the left of its heading. Two framed rows. The first has an arrow mark in the accent colour and a site address "127.0.0.1:" and a port, then "Sending step 2 of 3.", under it in a smaller grey face "It is sent and waiting to be in a block.", and a "Stop" button in the same face as the other buttons of the popover. The second row is the one that went through: a green check mark, the same site address, "All 3 transactions were sent and are in blocks." and "Fees paid: 0.000063 ETH.", with no button. The rows are the same width and have the same frame, and nothing is cut off or overlaps.',
          action: 'Pressed the line that leads to the series on the wallet popover while the second transaction of a series was held out of every block.',
          maxDiffRatio: NAMES_A_PORT
        })

        await popover.locator('[data-key^="stop-series-"]').click()
        await untilRows(popover, 'the series reads stopping', (rows) => rows[0]?.status === 'stopping')
        expect(await popupSized(app, PART)).toBe(true)
        await state(check, app, `series-popover-stopping-${scheme}`, {
          expected: 'The wallet popover shows the page "Transactions in a row". The first row has an amber frame and an hourglass mark in amber, the site address "127.0.0.1:" and a port, and the sentence "Stopping: step 2 of 3 is already out, so it is waited for. Nothing after it will be sent." wrapped over lines inside the row. It has no Stop button any more. The second row is unchanged, the one that went through. Nothing is cut off or overlaps.',
          action: 'Pressed Stop on the series being sent while its second transaction was still held out of every block.',
          maxDiffRatio: NAMES_A_PORT
        })

        chain.release()
        await untilRows(popover, 'the series reads stopped', (rows) => rows[0]?.status === 'cancelled')
        await ended(where, held.id, 'cancelled')
        expect(await popupSized(app, PART)).toBe(true)
        await state(check, app, `series-popover-stopped-${scheme}`, {
          expected: 'The wallet popover shows the page "Transactions in a row". The first row has the ordinary frame and a square mark in grey, the site address "127.0.0.1:" and a port, the line "Stopped by you after step 2 of 3." and under it in a smaller grey face "The rest were not sent. Fees paid: 0.000042 ETH.". It has no button. The second row is the one that went through, as before. Nothing is cut off or overlaps.',
          action: 'Let the held transaction into a block after the person pressed Stop.',
          maxDiffRatio: NAMES_A_PORT
        })
        await closePopover(app)
        chain.hold = false

        chain.reverts.add(DEPOSIT)
        const reverted = (await sendSeries(app, where, [transfer(), deposit(), transfer()])).progress
        await ended(where, reverted.id, 'failed')
        popover = await openWalletPopover(app, chrome)
        await openSeriesPage(popover)
        await untilRows(popover, 'three series are listed', (rows) => rows.length === 3 && rows[0]?.status === 'failed')
        expect(await popupSized(app, PART)).toBe(true)
        await expectAsTallAsContent(popover, 'the series that stopped at a reverted step')
        await state(check, app, `series-popover-failed-${scheme}`, {
          expected: 'The wallet popover shows the page "Transactions in a row" with three rows, the newest first. The first has a red frame and a red cross mark, the site address "127.0.0.1:" and a port, the line "Stopped at step 2 of 3: the transaction was reverted." and under it in a smaller grey face "Steps after it were not sent. Fees paid: 0.0000426 ETH.", and no button. The second is the series stopped by the person ("Stopped by you after step 2 of 3.") and the third the one that went through ("All 3 transactions were sent and are in blocks."), each in the ordinary frame with its own mark. The popover is as tall as its three rows, and nothing is cut off or overlaps.',
          action: 'Sent a series whose second transaction reverts and opened the series page of the wallet popover.',
          maxDiffRatio: NAMES_A_PORT
        })
      })
    } finally {
      await closeElectron(app)
      chain.hold = false
    }
  }, SLOW + QA_TEST_TIMEOUT_MS)
}
