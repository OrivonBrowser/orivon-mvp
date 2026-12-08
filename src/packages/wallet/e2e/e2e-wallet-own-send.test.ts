// A send made in the wallet page, in the real shell: it is the browser's own payment, asked on the wallet page's tab as `Your wallet`, planned over the
// built-in direct transfer alone (the test build's swap facilitators are never offered), with the account in full; Cancel ends it denied and lets the
// account go, so the same send can be made again, and a second send to an account that is held is refused busy. The page's own click in its tab is what
// the browser needs to see (the same record every tab has), and the sheet is closed when the tab leaves the wallet page.
//
// Every ending of a send is counted in the report and told in its log by the send's number, with no name, account or amount in either.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-wallet-own-send.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../../../../test/support/confirm-support.js'
import { startEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { delay, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { ETH_TO } from '../../../../test/integrations/pay-support.js'
import { paymentsEnv } from '../../../../test/integrations/payments-support.js'
import { rowsOf, settledSheet } from '../../../../test/integrations/pay-sheet-support.js'

let rpc: RunningEthRpcFixture

beforeAll(async () => { rpc = await startEthRpcFixture() }, 60_000)

afterAll(async () => {
  await rpc.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The test build counts a receipt as provable though the light client is off, which a direct transfer needs to be offered. */
const ownSendEnv = (): Record<string, string> => ({ ...paymentsEnv(rpc.url), ORIVON_TEST_PAYMENTS_RECEIPTS: 'provable' })

type Orivon = { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }
const ask = async (page: Page, command: Record<string, unknown>): Promise<Record<string, unknown>> =>
  await page.evaluate(async (sent) => await (window as unknown as Orivon).orivonInternal.request('wallet', sent), command) as Record<string, unknown>

async function openWallet (app: ElectronApplication, chrome: Page): Promise<Page> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('wallet', '/') })
  expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://wallet') && !window.isClosed()))).toBe(true)
  const page = app.windows().find((window) => window.url().startsWith('orivon://wallet') && !window.isClosed()) as Page
  await page.waitForLoadState('load')
  await page.waitForSelector('.view h2')
  return page
}

/** Looks the address up as typed, then begins the send from the wallet page after a click in it, which the browser records as the person's. */
async function begin (wallet: Page, id: string, amount = '0.01'): Promise<Record<string, unknown>> {
  await wallet.click('.view h2')
  return await ask(wallet, { type: 'send.begin', id, asset: 'ETH', amount })
}

it('asks a send on the wallet page as the wallet, by direct transfer, and Cancel ends it denied and lets the account go', async () => {
  const { app, chrome } = await launchShell({ env: ownSendEnv() })
  try {
    await stubNativeDialogs(app)
    const wallet = await openWallet(app, chrome)
    const looked = await ask(wallet, { type: 'send.lookup', text: ETH_TO.toLowerCase(), asset: 'ETH' })
    expect(looked).toMatchObject({ kind: 'typed', account: ETH_TO })
    const id = looked['id'] as string

    const began = await begin(wallet, id)
    expect(began).toEqual({ sendId: expect.any(String) })
    const sendId = (began as { sendId: string }).sendId
    const sheet = await waitConfirm(app)
    await settledSheet(sheet)

    const said = await readConfirm(sheet)
    expect(said.asker).toContain('Your wallet')
    expect(said.asks).toBe('asks you to send 0.01 ETH')
    expect(said.headline).toBe('Send 0.01 ETH')
    // The payment sheet is the browser's own and no Crypto has read anything on it: the Crypto that reads the request is named on the signature sheet, which a confirmed send reaches.
    expect(said.readBy).toBe('')
    expect(said.shellRows).toEqual(['Amount: 0.01 ETH', 'Paid to: An address you typed', `Account: ${ETH_TO}`])
    expect(said.payloadRows).toEqual([])
    expect(said.chips).toEqual([])
    // Only the built-in direct transfer is offered: every route is one step of that facilitator's own, none a swap.
    const rows = await rowsOf(sheet)
    expect(rows.length).toBeGreaterThanOrEqual(1)
    expect(rows.every((row) => row.steps === 1)).toBe(true)
    expect(await ask(wallet, { type: 'send.status', sendId })).toEqual({ status: 'asking' })

    // A second send of the same account waits for the first, and a payment on screen is the tab's one.
    expect(await begin(wallet, id)).toEqual({ refused: 'busy' })

    await pressReject(sheet)
    expect(await waitFor(async () => await confirmGone(app), 30_000)).toBe(true)
    expect(await waitFor(async () => (await ask(wallet, { type: 'send.status', sendId }))['status'] === 'denied', 15_000)).toBe(true)

    // The account was let go with the send: the same lookup pays again.
    const again = await begin(wallet, id)
    expect(again).toEqual({ sendId: expect.any(String) })
    const second = await waitConfirm(app)
    await settledSheet(second)
    expect((await readConfirm(second)).asker).toContain('Your wallet')
    await pressReject(second)
    expect(await waitFor(async () => await confirmGone(app), 30_000)).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('takes the sheet down and releases the send when the tab leaves the wallet page', async () => {
  const { app, chrome } = await launchShell({ env: ownSendEnv() })
  try {
    await stubNativeDialogs(app)
    const wallet = await openWallet(app, chrome)
    const id = (await ask(wallet, { type: 'send.lookup', text: ETH_TO, asset: 'ETH' }))['id'] as string
    const { sendId } = await begin(wallet, id) as { sendId: string }
    const sheet = await waitConfirm(app)
    await settledSheet(sheet)
    await wallet.goto('orivon://settings/')
    expect(await waitFor(async () => await confirmGone(app), 30_000)).toBe(true)
    await delay(200)
    const back = await openWallet(app, chrome)
    // The page that began the send is gone, so the send reads as one nobody issued, and the same account can be paid again.
    expect(await ask(back, { type: 'send.status', sendId })).toEqual({ status: 'denied' })
    const fresh = (await ask(back, { type: 'send.lookup', text: ETH_TO, asset: 'ETH' }))['id'] as string
    expect(await begin(back, fresh)).toEqual({ sendId: expect.any(String) })
    await pressReject(await waitConfirm(app))
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('signs only the send the wallet holds: the signature sheet of a confirmed send shows the account in full, and rejecting it ends the send and lets the account go', async () => {
  const { app, chrome } = await launchShell({ env: ownSendEnv() })
  try {
    await stubNativeDialogs(app)
    const wallet = await openWallet(app, chrome)
    const id = (await ask(wallet, { type: 'send.lookup', text: ETH_TO, asset: 'ETH' }))['id'] as string
    const { sendId } = await begin(wallet, id) as { sendId: string }
    const sheet = await waitConfirm(app)
    await settledSheet(sheet)
    await pressConfirm(sheet)
    expect(await waitFor(async () => (await ask(wallet, { type: 'send.status', sendId }))['status'] === 'paying', 15_000)).toBe(true)

    // Pay signs nothing: the signature is asked in a sheet of its own, from the send the wallet holds.
    const signing = await waitConfirm(app, true, 60_000)
    const said = await readConfirm(signing)
    expect(said.asker).toContain('Your wallet')
    expect(said.readBy, 'the wallet package\'s Ethereum Crypto read the request and is named as an installed one').toContain('Read by Orivon Ethereum (as it names itself)')
    expect([...said.shellRows, ...said.payloadRows].join('\n')).toContain(ETH_TO)
    await pressReject(signing)
    expect(await waitFor(async () => await confirmGone(app), 30_000)).toBe(true)
    expect(await waitFor(async () => ['failed', 'denied'].includes((await ask(wallet, { type: 'send.status', sendId }))['status'] as string), 30_000)).toBe(true)

    // The send ended, so the account is let go: the same lookup pays again.
    expect(await begin(wallet, id)).toEqual({ sendId: expect.any(String) })
    await pressReject(await waitConfirm(app))
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 3)

it('tells the report how a send ended: counted, and named in the log by its number with no account or amount', async () => {
  const { app, chrome } = await launchShell({ env: ownSendEnv() })
  try {
    await stubNativeDialogs(app)
    const wallet = await openWallet(app, chrome)
    const id = (await ask(wallet, { type: 'send.lookup', text: ETH_TO, asset: 'ETH' }))['id'] as string
    const { sendId } = await begin(wallet, id) as { sendId: string }
    await pressReject(await waitConfirm(app))
    expect(await waitFor(async () => (await ask(wallet, { type: 'send.status', sendId }))['status'] === 'denied', 15_000)).toBe(true)

    await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
    expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed()))).toBe(true)
    const report = app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
    await report.waitForSelector('#report-what')
    await report.fill('#report-what', 'A problem with a send')
    expect(await waitFor(async () => (await report.locator('#report-preview').textContent() ?? '').includes('A problem with a send'))).toBe(true)
    const text = await report.locator('#report-preview').textContent() ?? ''
    const shown = JSON.parse(text) as { diagnostics: { browser: { walletSends: Record<string, number> } }, log: unknown }
    expect(shown.diagnostics.browser.walletSends).toMatchObject({ typedTaken: 1, begun: 1, sendDeclined: 1, sendPaid: 0, sendFailed: 0, sendBusy: 0 })
    const log = JSON.stringify(shown.log)
    expect(log).toContain('[wallet] send #1: started')
    expect(log).toContain('[wallet] send #1: ended, declined')
    expect(text).not.toMatch(new RegExp(`${ETH_TO.slice(2).toLowerCase()}|0\\.01 ETH`, 'i'))
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)
