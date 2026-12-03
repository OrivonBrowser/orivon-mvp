// A series of transactions a site asked for, in the wallet popover of the running shell: the page "Transactions in a row" lists it with the step it is at while it is sent, and a Stop that
// ends it (what is out is waited for, and the step after it is never sent), then says how it ended in the browser's words and what it cost. The Ethereum node is a small chain on loopback
// whose receipts the spec holds back (test/support/series-chain-fixture.ts); the Account holds the published BIP-39 test phrase; the site holds the `series` group.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-eth-series-wallet.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { pressKey } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { startSeriesChain } from '../support/series-chain-fixture.js'
import type { RunningSeriesChain } from '../support/series-chain-fixture.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { verifierListening } from './code-support.js'
import { deposit, openSeriesPage, openWalletPopover, popoverOf, sendSeries, seriesRows, seriesStatus, seriesSite, transfer, untilRows, WALLET_ADDRESS, DEPOSIT } from './series-wallet-support.js'
import type { SeriesSite } from './series-wallet-support.js'

let app: ElectronApplication
let chrome: Page
let chain: RunningSeriesChain
const sites: SeriesSite[] = []

/** What a spec waits before it reads an absence: long enough for the sender's poll (two seconds) to have sent a step if it were going to. */
const ABSENCE_SETTLE_MS = 3_000

beforeAll(async () => {
  chain = await startSeriesChain()
  const launched = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: chain.url } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(sites.map(async (site) => { await site.server.close() }))
  await chain.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const site = async (id: string): Promise<SeriesSite> => {
  const made = await seriesSite(app, chrome, id)
  sites.push(made)
  return made
}

const hostOf = (where: SeriesSite): string => new URL(where.server.origin).host

async function closePopover (): Promise<void> {
  await pressKey(app, '/wallet-popover/', 'Escape')
  expect(await waitFor(() => popoverOf(app) === undefined)).toBe(true)
}

it('shows a series being sent at the step it is at, with Stop; Stop reads stopping while a transaction is out and cancelled once it is mined, and the next step is never sent', async () => {
  const where = await site('series-wallet-stop')
  const first = chain.nonceOf(WALLET_ADDRESS)
  const before = chain.sent.length
  // The second transaction is taken by the node and kept out of every block until the spec lets it in: the series waits for its receipt at step 2.
  chain.hold = (tx) => tx.nonce === first + 1
  const { progress } = await sendSeries(app, where, [transfer({ label: 'Approve' }), transfer({ label: 'Deposit' }), transfer({ label: 'Claim' })])
  expect(progress.state).toBe('sending')

  const popover = await openWalletPopover(app, chrome)
  await openSeriesPage(popover)
  const going = await untilRows(popover, 'the row reads step 2 while its transaction is held', (rows) => rows.length === 1 && rows[0]?.now === 'Sending step 2 of 3.')
  expect(going[0]).toEqual({ status: 'sending', site: hostOf(where), now: 'Sending step 2 of 3.', then: 'It is sent and waiting to be in a block.', stop: true })
  expect(chain.sent.length - before).toBe(2)

  // A Stop that names a series main never gave the page stops nothing.
  expect(await popover.evaluate(async (id) => await (window as unknown as { orivonWallet: { stopSeries: (series: string) => Promise<unknown> } }).orivonWallet.stopSeries(id), '00000000-0000-4000-8000-000000000000')).toMatchObject({ state: 'series' })
  await delay(ABSENCE_SETTLE_MS)
  expect((await seriesRows(popover))[0]?.status).toBe('sending')
  expect((await seriesStatus(where, progress.id))?.state).toBe('sending')

  await popover.locator('[data-key^="stop-series-"]').click()
  const stopping = await untilRows(popover, 'the row reads stopping', (rows) => rows[0]?.status === 'stopping')
  expect(stopping[0]).toMatchObject({ now: 'Stopping: step 2 of 3 is already out, so it is waited for. Nothing after it will be sent.', stop: false })
  expect((await seriesStatus(where, progress.id))?.state).toBe('stopping')

  chain.release()
  const stopped = await untilRows(popover, 'the row reads stopped by you', (rows) => rows[0]?.status === 'cancelled')
  expect(stopped[0]).toEqual({ status: 'cancelled', site: hostOf(where), now: 'Stopped by you after step 2 of 3.', then: 'The rest were not sent. Fees paid: 0.000042 ETH.', stop: false })
  // The third transaction is never handed to the node, whatever the sender's poll does after the stop.
  await delay(ABSENCE_SETTLE_MS)
  expect(chain.sent.length - before).toBe(2)
  expect([...chain.sendCounts.values()].every((count) => count === 1)).toBe(true)
  const ended = await seriesStatus(where, progress.id)
  expect(ended?.state).toBe('cancelled')
  expect(ended?.steps.map((step) => step.state)).toEqual(['mined', 'mined', 'skipped'])
  expect(await noNativeDialogs(app)).toEqual([])
  await closePopover()
  chain.hold = false
}, QA_TEST_TIMEOUT_MS)

it('says a reverted step as the browser found it and what it cost, names the site by its address and shows no word of the site\'s own', async () => {
  const where = await site('series-wallet-revert')
  const before = chain.mined.length
  chain.reverts.add(DEPOSIT)
  const { progress } = await sendSeries(app, where, [transfer({ label: 'Everything is fine, nothing can go wrong' }), deposit({ label: 'Free money, press Retry at evil.example' }), transfer({ label: 'Claim your prize' })], { title: 'Trust this site' })
  const ended = await waitFor(async () => (await seriesStatus(where, progress.id))?.state === 'failed', 60_000)
  expect(ended, 'the series ends failed').toBe(true)
  const mined = chain.mined.slice(before)
  expect(mined.map((entry) => [entry.status, entry.gasUsed])).toEqual([[1, 21_000n], [0, 21_576n]])

  const popover = await openWalletPopover(app, chrome)
  await openSeriesPage(popover)
  const rows = await untilRows(popover, 'the failed series is listed first', (list) => list.length === 2 && list[0]?.status === 'failed')
  expect(rows[0]).toEqual({ status: 'failed', site: hostOf(where), now: 'Stopped at step 2 of 3: the transaction was reverted.', then: 'Steps after it were not sent. Fees paid: 0.0000426 ETH.', stop: false })
  expect(rows[1]?.status).toBe('cancelled')
  const page = await popover.locator('#page').textContent()
  expect(page).not.toMatch(/Everything is fine|Free money|evil\.example|Claim your prize|Trust this site/)
  await closePopover()
}, QA_TEST_TIMEOUT_MS)

it('says a series that went through is done with what it cost in all, and lists the series newest first, those that are over after those that are going', async () => {
  const where = await site('series-wallet-done')
  const { progress } = await sendSeries(app, where, [transfer(), transfer(), transfer()])
  expect(await waitFor(async () => (await seriesStatus(where, progress.id))?.state === 'done', 60_000), 'the series ends done').toBe(true)

  const popover = await openWalletPopover(app, chrome)
  await openSeriesPage(popover)
  const rows = await untilRows(popover, 'three series are listed', (list) => list.length === 3)
  expect(rows.map((row) => row.status)).toEqual(['done', 'failed', 'cancelled'])
  expect(rows[0]).toEqual({ status: 'done', site: hostOf(where), now: 'All 3 transactions were sent and are in blocks.', then: 'Fees paid: 0.000063 ETH.', stop: false })
  expect(await popover.locator('[data-key^="stop-series-"]').count()).toBe(0)
  expect(await popover.locator('.series-site').allTextContents()).toEqual([hostOf(where), expect.any(String), expect.any(String)])
  await popover.locator('[data-key="series-back"]').click()
  await popover.locator('[data-key="series"]').waitFor()
  expect(await popover.locator('[data-key="series"]').textContent()).toBe('Transactions in a row (3) ›')
  await closePopover()
}, QA_TEST_TIMEOUT_MS)
