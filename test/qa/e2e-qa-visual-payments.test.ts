// Visual QA of the payments in progress: the wallet popover with its "Payments in progress" line and the page behind it (a lock whose
// refund is due and was answered no, with the Ask again button), and the card on orivon://integrations/health for a saved payment the
// browser could not read. Light and dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/
// for a reader (npm run qa:report lists them). The paying site is a loopback origin whose port changes, so the two states that name it
// allow a wider difference than the default.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { waitConfirm } from '../support/confirm-support.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, popupSized, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import type { AppServer } from '../integrations/code-support.js'
import { answer, begin, payingTab, paymentsEnv, problems } from '../integrations/payments-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

const PART = '/wallet-popover/'
/** The paying site's port changes between runs, and so do the digits it draws. */
const NAMES_A_PORT = 0.002
/** The time after "since" on a failing card is the clock's. */
const SINCE_TIME: Rect = { x: 855, y: 290, width: 100, height: 20 }
const servers: AppServer[] = []
let rpc: RunningEthRpcFixture

beforeAll(async () => { rpc = await startEthRpcFixture() }, 60_000)

afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await rpc.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

const popoverOf = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().includes('/renderer/wallet-popover/index.html') && !w.isClosed())

async function openWallet (app: ElectronApplication, chrome: Page): Promise<Page> {
  await chrome.click('#identity')
  expect(await waitFor(async () => await popoverShown(app, PART))).toBe(true)
  expect(await popupSized(app, PART)).toBe(true)
  return popoverOf(app) as Page
}

/** A lock that confirmed, whose refund the person answered no: the payment waits for the refund signature. */
async function refundWaiting (app: ElectronApplication, chrome: Page): Promise<void> {
  const paying = await payingTab(app, chrome, 'visual-locks')
  servers.push(paying.site)
  expect((await begin(app, { origin: paying.origin, sender: paying.sender, legs: 1, lockLast: true })).ok).toBe(true)
  await answer(app, await waitConfirm(app), 'confirm')
  await answer(app, await waitConfirm(app, true, 60_000), 'reject')
  expect(await waitFor(async () => (await problems(app)).some((problem) => problem.reason === 'waiting-refund'), 30_000)).toBe(true)
}

for (const scheme of SCHEMES) {
  it(`the wallet popover lists the payment in progress and its page says what it waits for and what happens if it stops (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, env: paymentsEnv(rpc.url, 300) })
    try {
      await runPhase('visual states of the payments in progress in the wallet popover', async (check) => {
        await refundWaiting(app, chrome)
        const popover = await openWallet(app, chrome)
        await popover.locator('[data-key="payments"]').waitFor({ timeout: 30_000 })
        expect(await popupSized(app, PART)).toBe(true)
        await state(check, app, `payments-popover-line-${scheme}`, {
          expected: 'The wallet popover is open under the Wallet button, inside the window, with the Account\'s three rows (Ethereum, Bitcoin, Nostr). Between the rows and "Recent activity" there is a line-shaped button that reads "Payments in progress (1)" followed by a right-pointing arrow, aligned with the rows, in the same face as the popover\'s other links. The wallet button in the toolbar carries a small dot. Nothing is cut off or overlaps.',
          action: 'Started a payment of one leg that locks its funds on a paying tab, confirmed its signature, answered no to the refund that fell due, and opened the wallet popover.',
          maxDiffRatio: NAMES_A_PORT
        })
        await popover.locator('[data-key="payments"]').click()
        await popover.locator('[data-key="payments-back"]').waitFor({ timeout: 10_000 })
        expect(await popupSized(app, PART)).toBe(true)
        await state(check, app, `payments-popover-page-${scheme}`, {
          expected: 'The wallet popover shows the page "Payments in progress" with a "Back" link at the left of its heading. Under it one framed payment: a title "25.00 USD to 127.0.0.1:" followed by a port number, one step line with a refund mark and the words "Send USDC", the line "Now: your refund is waiting for your signature", the line "If it stops: refund after block 870123" and one button, "Ask again". The marks are small, aligned in a column, and each step line is on one row. The words are whole and nothing overlaps or is cut off.',
          action: 'Pressed the "Payments in progress" line of the wallet popover.',
          maxDiffRatio: NAMES_A_PORT
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://integrations/health has a card for the direct transfer when a saved payment could not be read (${scheme})`, async () => {
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: async (dir: string) => {
        await mkdir(join(dir, 'payments'), { recursive: true })
        await writeFile(join(dir, 'payments', 'in-progress.json'), JSON.stringify({ version: 1, payments: [{ id: 'not-a-payment' }], unreadable: [] }))
      }
    })
    try {
      await runPhase('visual state of the Health view with a payment that could not be read', async (check) => {
        const page = await openIntegrations(app, chrome, '/health')
        check('the direct transfer has a card', await waitFor(async () => (await page.locator('.health-card[data-id="builtin:direct-transfer"]').count()) === 1, 30_000))
        await page.evaluate(() => { window.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `payments-health-unreadable-${scheme}`, {
          expected: 'orivon://integrations/health is open with "Health" selected and an amber dot after its name. A framed card is named "Direct transfer (built in)" with a small grey line "Payment · Built in", and its status line reads "Failing: a payment is stuck: a saved payment could not be read" (the first word may be set apart from the rest) followed by a small grey "since" and a clock time, with the small button "Details". Other built-in integrations may have cards of their own. Cards share the same left and right edges, the words wrap inside the card and nothing overlaps or is cut.',
          action: 'Started a profile whose saved payments file holds one record the browser cannot read, and opened orivon://integrations/health.',
          ignore: [SINCE_TIME]
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
