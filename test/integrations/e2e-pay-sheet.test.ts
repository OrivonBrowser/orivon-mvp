// The payment sheet of `orivon.pay` in the real shell, over the test build's fake facilitators: the routes ranked, with the account that pays,
// the path of the assets, the address the row ends at, the fee and the time, a row dimmed for the rule it breaks, a row's steps opened under
// it, and Details; the person's pick of a row, a payment of two steps whose every signature is its own sheet (`Step 1 of 2`), a sheet that is
// not the payment's held back from the tab until the route's last signature has been asked, and the receipt the page reads; no row that meets
// the person's rule, and paying without the rule this once, which leaves the rule as it was; a Bitcoin payment the network has not shown, which
// the sheet names to a page that asks at its address and asks two presses for; and a private window, which pays nothing. The signatures are
// real (the Account holds the published BIP-39 test phrase); nothing is sent.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-pay-sheet.test.ts
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PRIVATE_WORDS } from '../../src/main/payments/pay-request.js'
import type { ConfirmSpec } from '../../src/main/shell/confirm-sheet/confirm-spec.js'
import { askConfirm, confirmGone, confirmResults, pressConfirm, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { prepareWindow } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { armButton, click, DENIED_MESSAGE, ETH_TO, settled, statusOf, waitNotice } from './pay-support.js'
import { BITCOIN_PAYEE, seedEarlierPayment } from './earlier-payment-support.js'
import { answer, hostOf, paymentsEnv } from './payments-support.js'
import { askPay, newPaySite, pickRow, rowsOf, settledSheet, textOf } from './pay-sheet-support.js'
import type { AppServer } from './use-support.js'
import { WALLET_ACCOUNT_LABEL } from './wallet-package-support.js'

let rpc: RunningEthRpcFixture
const servers: AppServer[] = []

beforeAll(async () => { rpc = await startEthRpcFixture() }, 60_000)

afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await rpc.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The person's rules for Ethereum funds, as the test build reads them from the environment. */
const rulesEnv = (ethereum: unknown): Record<string, string> => ({ ...paymentsEnv(rpc.url), ORIVON_TEST_PAYMENT_RULES: JSON.stringify({ ethereum }) })

/** A request some other page made of the wallet, to be asked of the tab while a payment holds it. */
const FOREIGN: ConfirmSpec = {
  asker: { kind: 'site', origin: 'https://other.example', scoreLevel: null },
  verb: 'send 0.50 ETH',
  code: 'ETH_0_1',
  facts: { headline: 'Send 0.50 ETH to 0x12..ab', rows: [{ label: 'Network', value: 'Ethereum' }], chips: [] },
  operationScore: 'not rated',
  risk: 'high',
  body: { kind: 'shell' }
}

/** Whether the element can be scrolled into view with a height, inside the window. */
const reachable = async (sheet: Page, selector: string): Promise<boolean> => await sheet.evaluate((css) => {
  const element = document.querySelector<HTMLElement>(css)
  if (element === null) return false
  element.scrollIntoView({ block: 'center' })
  const box = element.getBoundingClientRect()
  return box.height > 0 && box.top >= 0 && box.bottom <= window.innerHeight + 1
}, selector)

it('[app:pay-shows-ranked-routes] lists the routes ranked with the rule over them, dims the row that breaks it, opens a row\'s steps and Details, and a Cancel ends denied', async () => {
  const { app, chrome } = await launchShell({ env: rulesEnv([{ kind: 'never-custodial' }]) })
  try {
    await stubNativeDialogs(app)
    const { site, view } = await newPaySite(app, chrome, servers, 'pay-sheet-rows')
    const sheet = await askPay(app, site, view, true)

    const said = await readConfirm(sheet)
    expect(said.asker).toContain(hostOf(site.origin))
    expect(said.asks).toBe('asks you to pay 25.00 USD')
    expect(said.shellRows).toContain('Amount: 25.00 USD')
    expect(said.payloadRows).toContain('The page says: order-1042')
    expect(await textOf(sheet, '.cs-rule')).toBe('Your rule: Ethereum payments never custodial')

    const rows = await rowsOf(sheet)
    expect(rows.length).toBeGreaterThanOrEqual(3)
    expect(rows.map((row) => row.number)).toEqual(rows.map((_, at) => String(at + 1)))
    // The first row that can be paid is the one the button pays, it names the Account, the path and where it ends, and the rest follow in the order the planner ranked them.
    const first = rows.find((row) => row.broken === '')
    expect(first?.selected).toBe(true)
    expect(rows.filter((row) => row.selected)).toHaveLength(1)
    expect(first?.text).toMatch(new RegExp(`${WALLET_ACCOUNT_LABEL} from wallet\\.orivon\\.eth [0-9.]+ ETH`))
    expect(first?.text).toContain('ETH (Ethereum) -> ')
    expect(first?.text).toMatch(/0x5290\.\.9EE7/)
    expect(first?.text).toMatch(/fee .+ about 1 min|fee .+ under 1 min/)
    expect(first?.text).not.toContain(ETH_TO)
    const dimmed = rows.filter((row) => row.broken !== '')
    expect(dimmed.length).toBeGreaterThanOrEqual(1)
    expect(dimmed.every((row) => row.broken === 'breaks your rule: never custodial' && !row.selected)).toBe(true)
    expect(rows.some((row) => row.steps === 2 && row.broken === '')).toBe(true)
    expect(said.confirm).toBe(`Pay with ${first?.number ?? ''}`)
    expect(await textOf(sheet, '.cs-waive')).toBe('Pay without the rule this once')

    // A row that breaks the rule cannot be picked, whatever the click.
    const dimmedAt = rows.findIndex((row) => row.broken !== '')
    expect(await sheet.locator('.cs-route').nth(dimmedAt).locator('input[type=radio]').isDisabled()).toBe(true)

    // Steps open under their row, with what the provider says drawn apart as the request's words.
    await sheet.locator('.cs-route').nth(rows.findIndex((row) => row.steps === 2)).locator('.cs-legs-toggle').click()
    const legs = await sheet.evaluate(() => Array.from(document.querySelectorAll('.cs-legs .cs-leg')).map((leg) => (leg.textContent ?? '').replace(/\s+/g, ' ').trim()))
    expect(legs).toHaveLength(2)
    expect(legs[0]).toContain('Step 1')
    expect(legs[0]).toContain('Nobody holds your funds while it runs')
    expect(legs[0]).toContain('The provider says')
    expect(legs[0]).toContain('nothing is lost')
    expect(await sheet.locator('.cs-legs .cs-payload').count()).toBe(2)

    // Details holds the address in full, which the rows show shortened.
    await sheet.locator('.cs-details-toggle').click()
    expect(await textOf(sheet, '.cs-pay .cs-details')).toContain(ETH_TO)

    // A laptop-sized window leaves the routes a readable height.
    try {
      await prepareWindow(app, { width: 900, height: 560 })
      expect(await sheet.evaluate(() => document.querySelector('.cs-pay')?.clientHeight ?? 0)).toBeGreaterThanOrEqual(120)
    } finally {
      await prepareWindow(app)
    }
    const resized = await waitConfirm(app)
    await settledSheet(resized)

    await pressReject(resized)
    const ended = await settled(site, view, 0)
    expect(ended.ended).toEqual({ error: 'denied', message: DENIED_MESSAGE })
    expect(await statusOf(site, view)).toBe('denied')
    expect(await waitFor(async () => await confirmGone(app))).toBe(true)
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectron(app).catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-resolves-with-a-receipt] pays the row the person picked in two signatures, each its own step, holds the tab until the last, and resolves with a receipt', async () => {
  const { app, chrome } = await launchShell({ env: rulesEnv([{ kind: 'never-custodial' }]) })
  try {
    await stubNativeDialogs(app)
    const { site, view } = await newPaySite(app, chrome, servers, 'pay-sheet-receipt')
    const sheet = await askPay(app, site, view, true)
    const rows = await rowsOf(sheet)
    const two = rows.findIndex((row) => row.steps === 2 && row.broken === '')
    expect(two).toBeGreaterThanOrEqual(0)

    await pickRow(sheet, two)
    expect((await rowsOf(sheet))[two]?.selected).toBe(true)
    expect(await textOf(sheet, '.cs-confirm')).toBe(`Pay with ${String(two + 1)}`)
    await pressConfirm(sheet)

    // Pay signs nothing: the first signature is asked in a sheet of its own, with the facts of its bytes and the step it is.
    const first = await waitConfirm(app)
    expect((await readConfirm(first)).asker).toContain(hostOf(site.origin))
    expect(await textOf(first, '.cs-step')).toBe('Step 1 of 2: sign the swap')
    expect(await first.locator('.cs-route').count()).toBe(0)
    expect(await statusOf(site, view)).toBe('paying')

    // Another request of the tab, asked mid-route, waits: it is not shown in place of a step, and nothing answers it.
    await askConfirm(app, FOREIGN)
    expect(await confirmResults(app)).toEqual([])
    await answer(app, first, 'confirm')

    const second = await waitConfirm(app, true, 60_000)
    expect((await readConfirm(second)).asker).toContain(hostOf(site.origin))
    expect(await textOf(second, '.cs-step')).toBe('Step 2 of 2: sign the payment')
    expect(await confirmResults(app)).toEqual([])
    await pressConfirm(second)

    // The route's last signature has been asked: the request that waited is asked now, as itself and not as a step.
    const held = await waitConfirm(app, true, 60_000)
    const heldSaid = await readConfirm(held)
    expect(heldSaid.asker).toContain('other.example')
    expect(heldSaid.headline).toBe('Send 0.50 ETH to 0x12..ab')
    expect(await held.locator('.cs-step').count()).toBe(0)
    await pressReject(held)
    expect(await waitFor(async () => (await confirmResults(app)).length === 1)).toBe(true)
    expect(await confirmResults(app)).toEqual(['reject'])

    const ended = await settled(site, view, 0)
    expect(ended.ended?.error).toBeUndefined()
    expect(ended.ended?.receipt).toMatchObject({ accepted: 0, txid: expect.stringMatching(/^0x[0-9a-f]{64}$/) })
    expect(await statusOf(site, view)).toBe('paid')
    expect(await waitFor(async () => await confirmGone(app))).toBe(true)
  } finally {
    await closeElectron(app).catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-shows-ranked-routes] says no route meets the rules when every row breaks one, pays nothing selected, and pays without the rule once, leaving the rule as it was', async () => {
  const { app, chrome } = await launchShell({ env: rulesEnv([{ kind: 'only-facilitators', ids: ['nobody'] }]) })
  try {
    await stubNativeDialogs(app)
    const { site, view } = await newPaySite(app, chrome, servers, 'pay-sheet-waive')
    let sheet = await askPay(app, site, view, true)

    // The shortest window leaves a payment sheet no height to share: it scrolls as a whole, and the last route, the way to pay anyway and Pay can each be reached.
    try {
      await prepareWindow(app, { width: 500, height: 400 })
      expect(await reachable(sheet, '.cs-route:last-child')).toBe(true)
      expect(await reachable(sheet, '.cs-waive')).toBe(true)
      expect(await reachable(sheet, '.cs-confirm')).toBe(true)
    } finally {
      await prepareWindow(app)
    }
    sheet = await waitConfirm(app)
    await settledSheet(sheet)

    const rows = await rowsOf(sheet)
    expect(rows.length).toBeGreaterThanOrEqual(1)
    expect(rows.every((row) => row.broken === 'breaks your rule: only nobody' && !row.selected)).toBe(true)
    expect(await textOf(sheet, '.cs-notice')).toBe('No route meets your rules.')
    expect(await sheet.locator('.cs-confirm').isDisabled()).toBe(true)
    expect(await textOf(sheet, '.cs-confirm')).toBe('Pay')

    // Setting the rule aside draws the rows again, ready to be paid, and says so; the accepting button wants two presses.
    await sheet.locator('.cs-waive').click()
    await sheet.waitForSelector('.cs-waived')
    await settledSheet(sheet)
    const after = await rowsOf(sheet)
    expect(after.every((row) => row.broken === '')).toBe(true)
    expect(after[0]?.selected).toBe(true)
    expect(await textOf(sheet, '.cs-waived')).toBe('Set aside for this payment only: only nobody.')
    expect(await sheet.locator('.cs-waive').count()).toBe(0)
    expect(await textOf(sheet, '.cs-confirm')).toBe('Pay with 1 (press twice)')

    await pressConfirm(sheet)
    const steps = after[0]?.steps ?? 1
    for (let step = 1; step <= steps; step += 1) {
      const leg = await waitConfirm(app, true, 60_000)
      if (steps > 1) expect(await textOf(leg, '.cs-step')).toBe(`Step ${String(step)} of ${String(steps)}: sign the ${step === steps ? 'payment' : 'swap'}`)
      else expect(await leg.locator('.cs-step').count()).toBe(0)
      await (step === steps ? pressConfirm(leg) : answer(app, leg, 'confirm'))
    }
    const paid = await settled(site, view, 0)
    expect(paid.ended?.receipt).toMatchObject({ accepted: 0 })
    expect(await waitFor(async () => await confirmGone(app))).toBe(true)

    // The next payment starts from the person's rule again.
    const again = await askPay(app, site, view, false)
    expect((await rowsOf(again)).every((row) => row.broken !== '')).toBe(true)
    expect(await textOf(again, '.cs-notice')).toBe('No route meets your rules.')
    await pressReject(again)
    expect((await settled(site, view, 0)).ended).toEqual({ error: 'denied', message: DENIED_MESSAGE })
  } finally {
    await closeElectron(app).catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-shows-ranked-routes] offers the routes that finish before the request\'s deadline and none that would end after it, and says why', async () => {
  const { app, chrome } = await launchShell({ env: paymentsEnv(rpc.url) })
  try {
    await stubNativeDialogs(app)
    const { site, view } = await newPaySite(app, chrome, servers, 'pay-sheet-deadline')
    const deadline = (inMs: number): string => new Date(Date.now() + inMs).toISOString()

    const roomy = deadline(600_000)
    const open = await askPay(app, site, view, true, { deadline: roomy })
    expect((await rowsOf(open)).length).toBeGreaterThanOrEqual(1)
    expect((await readConfirm(open)).payloadRows).toContain(`Pay by: ${roomy}`)
    await pressReject(open)
    expect((await settled(site, view, 0)).ended).toEqual({ error: 'denied', message: DENIED_MESSAGE })

    const tight = await askPay(app, site, view, false, { deadline: deadline(10_000) })
    expect(await rowsOf(tight)).toEqual([])
    expect(await textOf(tight, '.cs-notice')).toBe('No route can finish before the deadline the site set.')
    expect(await tight.locator('.cs-confirm').isDisabled()).toBe(true)
    await pressReject(tight)
    expect((await settled(site, view, 0)).ended).toEqual({ error: 'denied', message: DENIED_MESSAGE })
  } finally {
    await closeElectron(app).catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-shows-ranked-routes] pays nothing in a private window: the person is told so, and the page is answered denied', async () => {
  const { app, chrome } = await launchShell({ args: ['--orivon-private'], env: paymentsEnv(rpc.url) })
  try {
    await stubNativeDialogs(app)
    const { site, view } = await newPaySite(app, chrome, servers, 'pay-sheet-private')
    await armButton(site, view)
    await click(view)
    const panel = await waitQuestion(app)
    await panel.waitForSelector('.q:not(.arming)')
    await answerQuestion(app, 'Allow on this site')
    const { said } = await waitNotice(app)
    expect(said.message).toBe(PRIVATE_WORDS)
    expect(said.buttons).toEqual(['Close'])
    expect(await confirmGone(app)).toBe(true)
    await answerQuestion(app, 'Close')
    expect((await settled(site, view, 0)).ended).toEqual({ error: 'denied', message: DENIED_MESSAGE })
  } finally {
    await closeElectron(app).catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-shows-ranked-routes] names an earlier Bitcoin payment the network has not shown to a page that asks at its address, whichever route pays, asks two presses for it, and pays what the person confirms', async () => {
  const { app, chrome } = await launchShell({ env: paymentsEnv(rpc.url), seedProfile: async (dir: string) => { await seedEarlierPayment(dir) } })
  try {
    await stubNativeDialogs(app)
    const { site, view } = await newPaySite(app, chrome, servers, 'pay-sheet-earlier')

    // A page that asks at no address the earlier payment paid, for another site, hears nothing of it.
    const plain = await askPay(app, site, view, true)
    expect(await plain.locator('.cs-earlier').count()).toBe(0)
    expect(await textOf(plain, '.cs-confirm')).toBe('Pay with 1')
    await pressReject(plain)
    expect((await settled(site, view, 0)).ended).toEqual({ error: 'denied', message: DENIED_MESSAGE })

    // A page that accepts the same Bitcoin address is told, though the route that pays now is an Ethereum one.
    const sheet = await askPay(app, site, view, false, { accepts: [{ code: 'ETH_0_1', asset: 'USDC', to: ETH_TO }, { code: 'BTC_0_1', to: BITCOIN_PAYEE }] })
    const said = await textOf(sheet, '.cs-earlier')
    expect(said).toContain('An earlier payment (25.00 USD for shop.example, to bc1qw508d6qe...7kv8f3t4) was sent and the network has not shown it, so it may still arrive.')
    expect(said).toContain('This payment is not built on the same coins, so both could be mined and you would pay twice.')
    expect(await textOf(sheet, '.cs-facts')).toContain('High risk')
    expect(await textOf(sheet, '.cs-confirm')).toBe('Pay with 1 (press twice)')

    // Nothing is refused: the person who confirms twice pays.
    const steps = (await rowsOf(sheet))[0]?.steps ?? 1
    await pressConfirm(sheet)
    for (let step = 1; step <= steps; step += 1) {
      const leg = await waitConfirm(app, true, 60_000)
      await (step === steps ? pressConfirm(leg) : answer(app, leg, 'confirm'))
    }
    expect((await settled(site, view, 0)).ended?.receipt).toMatchObject({ accepted: 0 })
    expect(await waitFor(async () => await confirmGone(app))).toBe(true)
  } finally {
    await closeElectron(app).catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS)
