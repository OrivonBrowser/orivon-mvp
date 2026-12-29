// A send to a typed address made in the wallet page, through the real shell to the network: the form, the payment sheet, the signature sheet, the key and the raw transaction the Ethereum fixture
// chain receives. The test build's fake executor signs a fixed payee whatever the leg pays, so the send runs the real direct transfer over the chain fixture, and what it proves is read on the
// chain's side: the fixture's record of every raw transaction it took. Both sheets say the address is one the person typed and name the account (an address has no name and nobody answered it),
// the wallet package's Crypto reads the transaction into the sheet's rows, and the chain receives one transaction to the address for the form's amount. A send that reaches the chain ends
// "Sending", never "Sent": the fixture chain's receipts are not proven, so the case starts a shell of its own.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-wallet-send-typed-address.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { pressConfirm, readConfirm } from '../../../../test/support/confirm-support.js'
import type { RunningEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import { APP_CLOSE_RACE_MS, closeElectronApp } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { CHECKSUMMED, LOWER, openSendView, startSendRig, textOf } from '../../../../test/support/wallet-send-support.js'
import type { SendRig } from '../../../../test/support/wallet-send-support.js'
import { PAY_TABLE, paidBy, signingLog, startMiningFixture, toSignature } from '../../../../test/support/wallet-send-pays-support.js'

const TYPED_ROW = 'Paid to: An address you typed'
const CENT = 10n ** 16n
const SEND_TIMEOUT_MS = QA_TEST_TIMEOUT_MS * 4

let mainnet: RunningEthRpcFixture
let sending: SendRig
let app: ElectronApplication
let chrome: Page
let wallet: Page

beforeAll(async () => {
  mainnet = await startMiningFixture()
  sending = await startSendRig(mainnet.url, PAY_TABLE)
}, 120_000)

afterAll(async () => {
  await sending?.close()
  await mainnet?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A shell on a profile that holds the installed resolver, at an empty Send form; it is closed, with its profile, when `run` ends. */
async function inShell (run: () => Promise<void>): Promise<void> {
  app = await sending.launch(await sending.install())
  try {
    chrome = findChrome(app)
    wallet = await openSendView(app, chrome)
    await run()
  } finally {
    await closeElectronApp(app, APP_CLOSE_RACE_MS)
  }
}

const signedLines = async (): Promise<number> => (await signingLog(app)).filter((line) => line.outcome === 'signed').length

it('sends to a typed address: both sheets name the account, and the chain receives one transaction to it for the form\'s amount', async () => {
  const start = mainnet.sends.length
  await inShell(async () => {
    const { payment, signing } = await toSignature(app, wallet, CHECKSUMMED)
    expect(payment.asker).toContain('Your wallet')
    expect(payment.asks).toBe('asks you to send 0.01 ETH')
    // An address has no name and nobody answered it: the sheets say the amount, that the person typed the address, and the account in full.
    expect(payment.shellRows).toEqual(['Amount: 0.01 ETH', TYPED_ROW, `Account: ${CHECKSUMMED}`])
    expect(payment.chips).toEqual([])

    const said = await readConfirm(signing)
    expect(said.asker).toContain('Your wallet')
    expect(said.headline).toBe('Send 0.01 ETH to 0xd8dA...6045')
    expect(said.shellRows).toContain(TYPED_ROW)
    expect(said.shellRows).toContain(`Account: ${CHECKSUMMED}`)
    // The wallet package's Crypto reads the transaction, so the amount is a row of its reading: the sheet draws every row of an installed Crypto as the request's own, never as the browser's.
    expect(said.payloadRows).toContain('Amount: 0.01 ETH')
    expect(said.shellRows.some((row) => row.startsWith('Answered by') || row.startsWith('Proof'))).toBe(false)
    expect(mainnet.sends).toHaveLength(start)

    const signed = await signedLines()
    await pressConfirm(signing)
    expect(await waitFor(() => mainnet.sends.length === start + 1, 30_000)).toBe(true)
    expect(paidBy(mainnet.sends[start] as string)).toMatchObject({ to: LOWER, value: CENT, chainId: 1 })
    expect(await signedLines()).toBe(signed + 1)
    expect(await waitFor(async () => (await textOf(wallet, '.send-status')).startsWith('Sending.'), 15_000)).toBe(true)
  })
}, SEND_TIMEOUT_MS)
