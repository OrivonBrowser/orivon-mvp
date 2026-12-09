// Visual QA of the wallet popover under the toolbar's Wallet button: with the Account's three addresses and what the Ethereum
// and Bitcoin fixtures say they hold, when the profile has no account because nothing could seal one, and in a private window. Light and dark, audited,
// compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report
// lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { PHRASE } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { startEsploraNames } from '../../../../test/support/esplora-fixture.js'
import type { EsploraNames } from '../../../../test/support/esplora-fixture.js'
import { startEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, popupSized, prepareWindow, type Check, type StateSpec } from '../../../../test/support/qa-visual.js'
import { popoverShown, waitFor } from '../../../../test/support/smoke-helpers.mjs'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const PART = '/wallet-popover/'

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

async function openWallet (app: ElectronApplication, chrome: Page): Promise<Page> {
  await chrome.click('#identity')
  expect(await waitFor(async () => await popoverShown(app, PART))).toBe(true)
  expect(await popupSized(app, PART)).toBe(true)
  return app.windows().find((w) => w.url().includes('/renderer/wallet-popover/index.html') && !w.isClosed()) as Page
}

interface Fixtures { readonly rpc: RunningEthRpcFixture, readonly esplora: EsploraNames }

async function withFixtures<T> (run: (fixtures: Fixtures) => Promise<T>): Promise<T> {
  const rpc = await startEthRpcFixture()
  const esplora = await startEsploraNames()
  try {
    return await run({ rpc, esplora })
  } finally {
    await esplora.close()
    await rpc.close()
  }
}

for (const scheme of SCHEMES) {
  it(`the wallet popover shows the account, its three addresses and what the Ethereum and Bitcoin fixtures hold (${scheme})`, async () => {
    await withFixtures(async ({ rpc, esplora }) => {
      const { app, chrome } = await launchShell({
        scheme,
        env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: rpc.url, ...esplora.env }
      })
      try {
        await runPhase('visual state of the wallet popover with a ready account', async (check) => {
          const popover = await openWallet(app, chrome)
          await popover.locator('.row[data-chain="ethereum"] .balance[data-state="ready"]').waitFor({ timeout: 30_000 })
          await popover.locator('.row[data-chain="bitcoin"] .balance[data-state="ready"]').waitFor({ timeout: 30_000 })
          expect(await popupSized(app, PART)).toBe(true)
          await state(check, app, `wallet-popover-ready-${scheme}`, {
            expected: 'The wallet popover is open under the Wallet button at the right end of the toolbar, inside the window, about 380px wide. Its header reads "Account from wallet.orivon.eth" with an "Open wallet" link at the right. Under the header an amber box says "Back up your account" with a "Back up" button at its right (the account holds coins and is not backed up). Under it three rows, Ethereum, Bitcoin and Nostr, each with the name at the left, a shortened address in a fixed-width face ("0x9858..da94", "bc1qcr..6fyu", "npub1" followed by letters and digits) and a "Copy" button at the right. The Ethereum row has a second line "20 ETH" (the fixture holds 1 ETH at each of the 20 main addresses) with a small badge at its end naming the node that answered; the badge does not say "verified", because the fixture chain cannot be proven. The Bitcoin row has "0 BTC" and a badge "mempool.space, not rated": the node is rated by the Web3 Score as any installed node is, and nothing has judged it in this run. The Nostr row has no amount. Under the rows the heading "Recent activity" and the grey line "Nothing signed yet." No network selector, and nothing is cut off, overlaps or sits outside the popover.',
            action: 'Opened the wallet popover on a fresh profile holding the published BIP-39 test phrase, with an Ethereum JSON-RPC fixture and a Bitcoin Esplora fixture, and waited until both balances were read.'
          })
        })
      } finally {
        await closeElectron(app)
      }
    })
  }, QA_TEST_TIMEOUT_MS)

  it.skipIf(process.platform !== 'linux')(`the wallet popover says the profile has no account yet and offers to set one up (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, env: { ORIVON_TEST_WALLET_MNEMONIC: '' } })
    try {
      await runPhase('visual state of the wallet popover with no account', async (check) => {
        const popover = await openWallet(app, chrome)
        await popover.locator('[data-key="set-up"]').waitFor()
        expect(await popupSized(app, PART)).toBe(true)
        await state(check, app, `wallet-popover-needs-setup-${scheme}`, {
          expected: 'The wallet popover is open under the Wallet button, inside the window. It holds one sentence, "You do not have an account yet.", and under it one button, "Set up an account". No address, no balance and no activity list; the popover is short, and nothing is cut off or overlaps.',
          action: 'Launched with no OS keyring and no test phrase, so the wallet package made no account at its first start, and opened the wallet popover.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the wallet popover in a private window says only that the wallet is not available, and how to turn it on (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, args: ['--orivon-private'], env: { ORIVON_TEST_PASSWORD_KEYRING: '1', ORIVON_TEST_WALLET_MNEMONIC: PHRASE } })
    try {
      await runPhase('visual state of the wallet popover in a private window', async (check) => {
        const popover = await openWallet(app, chrome)
        await popover.locator('.notice').waitFor()
        expect(await popupSized(app, PART)).toBe(true)
        await state(check, app, `wallet-popover-private-${scheme}`, {
          expected: 'The wallet popover is open under the Wallet button of a private window, inside the window. It holds the sentence "The Orivon wallet is not available in a private window." and under it, in a smaller grey face, one line that says to turn on "Allow in private windows" for the account on the Integrations page, in a normal window. No address, no balance, no button; the popover is short, and nothing is cut off or overlaps.',
          action: 'Launched a private window with a test phrase and a fake keyring, and opened the wallet popover.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
