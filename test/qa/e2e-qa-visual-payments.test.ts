// Visual QA of the payments in progress: the wallet popover with its "Payments in progress" line and the page behind it (a lock whose
// refund is due and was answered no, with the Ask again button; a Bitcoin send that may still arrive, whose Dismiss asks for a second press), and the card on orivon://settings/integrations/health for a saved payment the
// browser could not read, and the payment sheet of orivon.pay: the routes ranked with one dimmed for the person's rule, a route's steps opened, the
// signature of the first step, the state with no route that meets the rule, the sheet that names an earlier Bitcoin payment the network has not shown, and the sheet of a page whose files a plain-HTTP server sent, which
// wears the red Unprotected mark and asks for two presses. Light and dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/
// for a reader (npm run qa:report lists them). The paying site is a loopback origin whose port changes, so the two states that name it
// allow a wider difference than the default.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER, encodeLoadOrder, setMode } from '../../src/protocols/resolution/load-order.js'
import { clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { pressConfirm, pressConfirmOnce, pressReject, waitConfirm } from '../support/confirm-support.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { spareBelowContent } from '../support/popover-fit.js'
import { captureState, checkState, popupSized, prepareWindow, type Check, type Rect, type StateReport, type StateSpec } from '../support/qa-visual.js'
import { findViewShowing, popoverShown, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { windowGeometry } from '../support/qa-evidence.mjs'
import { startRecordServer } from '../web3/record-server-support.js'
import type { AppServer } from '../integrations/code-support.js'
import { BITCOIN_PAYEE, seedEarlierPayment } from '../integrations/earlier-payment-support.js'
import { ETH_TO } from '../integrations/pay-support.js'
import { answer, begin, outcomes, payingTab, paymentsEnv, problems, view } from '../integrations/payments-support.js'
import { askPay, newPaySite, pickRow, rowsOf, settledSheet, textOf } from '../integrations/pay-sheet-support.js'
import { waitForWalletProviders } from '../integrations/wallet-package-support.js'
import { NAMED_HOST_RULES, registerBareSite } from '../integrations/use-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

const PART = '/wallet-popover/'
/** The paying site's port changes between runs, and so do the digits it draws. */
const NAMES_A_PORT = 0.002
/** What a failing card says after its status: the words are fixed, the time after "since" is the clock's and differs every minute. */
const SINCE_WORDS = /^ \u00b7 since \d\d:\d\d$/

/**
 * The clock time on a failing card, as a rectangle in the picture of the window with a margin around it, and the words of the span it
 * stands in. It is the digits alone that are left out of the comparison: the middle dot and "since" before them are compared. The
 * rectangle is read from the card as it is drawn, so a layout change above the card cannot uncover the time.
 */
async function sinceClock (app: ElectronApplication, page: Page): Promise<Array<{ words: string, mask: Rect | null }>> {
  const view = (await windowGeometry(app))[0]?.views.find((candidate) => candidate.visible && candidate.url === page.url())
  if (view === undefined) throw new Error('the Settings page is not in the window')
  const spans = await page.evaluate(() => [...document.querySelectorAll('.health-card[data-id="https://wallet.orivon.eth#transfer"] .card-since')].map((each) => {
    const words = each.textContent ?? ''
    const time = /\d\d:\d\d$/.exec(words)
    const node = each.firstChild
    if (time === null || node === null || node.nodeType !== Node.TEXT_NODE) return { words, box: null }
    const digits = document.createRange()
    digits.setStart(node, time.index)
    digits.setEnd(node, words.length)
    const { x, y, width, height } = digits.getBoundingClientRect()
    return { words, box: { x, y, width, height } }
  }))
  return spans.map((span) => ({
    words: span.words,
    mask: span.box === null ? null : { x: Math.floor(view.bounds.x + span.box.x) - 3, y: Math.floor(view.bounds.y + span.box.y) - 3, width: Math.ceil(span.box.width) + 6, height: Math.ceil(span.box.height) + 6 }
  }))
}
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

/** The popover reaches no more than two pixels below its content and its page's bottom padding, and no less: it is as tall as the page it shows. */
async function expectAsTallAsContent (popover: Page, state: string): Promise<void> {
  expect(Math.abs(await spareBelowContent(popover)), `${state}: the popover is as tall as its content`).toBeLessThanOrEqual(2)
}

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
        await expectAsTallAsContent(popover, 'the page of payments in progress')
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

  it(`the wallet popover asks for a second press to dismiss a Bitcoin send that may still arrive, and says what it risks between the presses (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, env: paymentsEnv(rpc.url, 300) })
    try {
      await runPhase('visual states of Dismiss for a send that was tried and that no node shows', async (check) => {
        const paying = await payingTab(app, chrome, 'visual-stuck')
        servers.push(paying.site)
        const begun = await begin(app, { origin: paying.origin, sender: paying.sender, legs: 1, stuck: true })
        expect(begun.ok).toBe(true)
        await answer(app, await waitConfirm(app), 'confirm')
        expect(await waitFor(async () => (await view(app)).items[0]?.actions.includes('dismiss') === true, 30_000)).toBe(true)
        const popover = await openWallet(app, chrome)
        await popover.locator('[data-key="payments"]').click()
        const dismiss = popover.locator(`[data-key="dismiss-${begun.id ?? ''}"]`)
        await dismiss.waitFor({ timeout: 10_000 })
        expect(await popupSized(app, PART)).toBe(true)
        expect(await dismiss.textContent()).toBe('Dismiss')
        expect(await popover.locator('.payment-risk').isHidden()).toBe(true)
        /** One look at the button: whether it asks for the second press, and whether the popover is as tall as its content: the button is inside it, the page has nothing to scroll to (no header is pushed out of view) and no more than two pixels lie below the content and the page's bottom padding (the popover is not taller than it needs). */
        const look = async (): Promise<{ armed: boolean, fits: boolean, spare: number }> => {
          const spare = await spareBelowContent(popover)
          return await dismiss.evaluate((node, below) => {
            const page = document.querySelector('#page')
            return {
              armed: node.textContent === 'Press again to dismiss',
              fits: node.getBoundingClientRect().bottom <= window.innerHeight && page !== null && page.scrollHeight <= page.clientHeight && Math.abs(below) <= 2,
              spare: below
            }
          }, spare)
        }
        const asked = async (): Promise<boolean> => (await look()).armed
        expect(await look(), 'before the first press, the popover is not as tall as its content').toMatchObject({ armed: false, fits: true })
        await state(check, app, `payments-popover-send-${scheme}`, {
          expected: 'The wallet popover shows the page "Payments in progress" with one framed payment: a title "25.00 USD to 127.0.0.1:" followed by a port number, one step line, the line that says where the payment is now, the line "If it stops:" and one button, "Dismiss". Between the "If it stops" line and the button there is no other text. The words are whole and nothing overlaps or is cut off.',
          action: 'Started a payment whose one step is a Bitcoin send that was tried and that no node shows, confirmed its signature, and opened the "Payments in progress" page of the wallet popover.',
          maxDiffRatio: NAMES_A_PORT
        })
        // Main keeps the first press: a Dismiss that no first press came before is refused, whatever the page sends.
        await popover.evaluate(async (payment) => { await (window as unknown as { orivonWallet: { dismiss: (id: string) => Promise<unknown> } }).orivonWallet.dismiss(payment) }, begun.id ?? '')
        expect((await view(app)).items).toHaveLength(1)
        expect(await dismiss.textContent()).toBe('Dismiss')
        // The first press arms the button for a few seconds and a capture can take longer: a capture of the button as it was at first is thrown away, and the pair is made again.
        const armedSpec: StateSpec = {
          expected: 'The same payment, and above its button a line in the warning colour that reads "If it still arrives, you will have paid twice: dismissing this lets a new payment from this address spend other coins." The button now reads "Press again to dismiss". The warning wraps inside the frame, the popover is as wide as before, as tall as its content and nothing overlaps or is cut off: the header "Back" and "Payments in progress" is in view, with no scroll bar.',
          action: 'Pressed "Dismiss" once.',
          maxDiffRatio: NAMES_A_PORT
        }
        let armedShot: StateReport | undefined
        for (let tries = 0; tries < 3 && armedShot === undefined; tries++) {
          if (!await asked()) {
            await dismiss.click()
            expect(await waitFor(asked, 10_000)).toBe(true)
          }
          const sized = await waitFor(async () => { const now = await look(); return now.armed && now.fits }, 2_000)
          // A popover that is armed and not as tall as its content is the defect; one that is no longer armed is only a press that came too late.
          if (!sized) {
            const late = await look()
            if (late.armed) throw new Error(`armed, and the popover is not as tall as its content: ${JSON.stringify(late)}`)
            continue
          }
          expect(await popupSized(app, PART)).toBe(true)
          expect((await view(app)).items).toHaveLength(1)
          await prepareWindow(app)
          const shot = await captureState(app, `payments-popover-send-armed-${scheme}`, armedSpec)
          if (shot.ariaExcerpt.includes('Press again to dismiss')) armedShot = shot
        }
        expect(armedShot).toBeDefined()
        expect(armedShot?.ariaExcerpt).toMatch(/you will have paid twice/)
        if (armedShot !== undefined) checkState(check, armedShot)
        // The second press counts after a gap since the first and before the arm times out. A screenshot that took longer finds the button as it was at first, and the pair is made again.
        for (let tries = 0; tries < 3 && (await view(app)).items.length > 0; tries++) {
          if (!await asked()) {
            await dismiss.click()
            expect(await waitFor(asked, 10_000)).toBe(true)
          }
          await new Promise((resolve) => setTimeout(resolve, 700))
          await dismiss.click()
          await waitFor(async () => (await view(app)).items.length === 0, 5_000)
        }
        expect(await waitFor(async () => (await view(app)).items.length === 0, 30_000)).toBe(true)
        expect(await waitFor(async () => (await outcomes(app)).some((outcome) => outcome.id === begun.id && outcome.outcome === 'failed'), 30_000)).toBe(true)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://settings/integrations/health has a card for the direct transfer when a saved payment could not be read (${scheme})`, async () => {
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
        check('the direct transfer has a card', await waitFor(async () => (await page.locator('.health-card[data-id="https://wallet.orivon.eth#transfer"]').count()) === 1, 30_000))
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await prepareWindow(app)
        const clock = await sinceClock(app, page)
        check('the failing card ends its status with " \u00b7 since HH:MM", and the time alone is masked', clock.length === 1 && SINCE_WORDS.test(clock[0]?.words ?? '') && clock[0]?.mask !== null, JSON.stringify(clock))
        checkState(check, await captureState(app, `payments-health-unreadable-${scheme}`, {
          expected: 'orivon://settings/integrations/health is open: the Settings sidebar with its one line "Integrations" highlighted and a small orange dot at its right end, and in the content the link "Integrations" with a chevron pointing left over the heading "Health". A framed card is named "Orivon direct transfer" with the mark of Orivon, followed by a small grey "Web?" mark and a small grey line "Payment · wallet.orivon.eth", and its status line reads "Failing: a payment is stuck: a saved payment could not be read" (the first word may be set apart from the rest) followed by a small grey "since" and a clock time, with the small buttons "Details" and "Report this problem". Other built-in integrations may have cards of their own. Cards share the same left and right edges, the words wrap inside the card and nothing overlaps or is cut.',
          action: 'Started a profile whose saved payments file holds one record the browser cannot read, and opened orivon://settings/integrations/health.',
          ignore: clock.flatMap((each) => each.mask === null ? [] : [each.mask])
        }))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the payment sheet lists the routes ranked with one dimmed for the person's rule, opens a route's steps and asks the first signature as its own step (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, env: { ...paymentsEnv(rpc.url), ORIVON_TEST_PAYMENT_RULES: JSON.stringify({ ethereum: [{ kind: 'never-custodial' }] }) } })
    try {
      await runPhase('visual states of the payment sheet with routes', async (check) => {
        const { site, view } = await newPaySite(app, chrome, servers, 'visual-pay-sheet')
        const sheet = await askPay(app, site, view, true)
        const rows = await rowsOf(sheet)
        check('three routes or more are listed, and one of them is dimmed', rows.length >= 3 && rows.some((row) => row.broken !== ''), JSON.stringify(rows))
        await state(check, app, `payment-sheet-routes-${scheme}`, {
          expected: 'The tab is dimmed under a translucent wash that stops at the address bar and the tab strip, with one sheet centred on it. Header: a round letter mark, the bold origin "http://127.0.0.1:" followed by a port, the line "asks you to pay 25.00 USD" and, at the right, the small grey line "Your rule: Ethereum payments never custodial" over the operation grade. Under the header, the facts strip with the amount, then a numbered list of three or more framed rows. Each row has a radio mark, its number, "Account", the path of the coins joined by arrows and ending in a shortened address like "0x5290..9EE7", a grade such as "L4" or "not rated", a fee, a time such as "about 1 min", and a small toggle at the right reading "1 step" or "2 steps". The first row that can be paid is selected. The rows that break the rule are dimmed, show "breaks your rule: never custodial" under their line and have a disabled radio. At the foot: "Details" at the left, "Cancel" and the accent-coloured "Pay with 1" at the right. Nothing overlaps, no row is cut off, the sheet has no scrollbar.',
          action: 'Opened a page, asked to be paid 25.00 USD, allowed the site to ask and waited out the sheet\'s guard, with a rule that no Ethereum payment may be custodial.',
          audit: { pages: [sheet], verticalScroll: 'forbid' },
          maxDiffRatio: NAMES_A_PORT
        })
        const longest = rows.reduce((best, row) => row.steps > best.steps ? row : best, rows[0] ?? { steps: 0, number: '1', text: '', broken: '', selected: false })
        const at = rows.indexOf(longest)
        check('a route that can be paid has more than one step', longest.steps >= 2 && longest.broken === '', JSON.stringify(longest))
        await pickRow(sheet, at)
        await sheet.locator('.cs-route').nth(at).locator('.cs-legs-toggle').click()
        await sheet.waitForSelector('.cs-legs .cs-leg')
        await state(check, app, `payment-sheet-steps-${scheme}`, {
          expected: 'The same sheet, the picked route selected and its toggle reading "Hide steps", its steps opened under its line: one block per step, each headed "Step 1", "Step 2" and so on with what the step does and who carries it (for example "swap via Uniswap") and its grade at the right, then labelled rows "Holds your funds", "Who can stop it" and "If it stops". Where a provider gave a sentence it sits in a dashed box captioned "The provider says". The step blocks are inside the sheet, their words whole and nothing overlaps; the footer buttons are visible and the accent button reads "Pay with" and the number of the picked route.',
          action: 'Picked the route with the most steps and opened its steps.',
          audit: { pages: [sheet], verticalScroll: 'allow' },
          maxDiffRatio: NAMES_A_PORT
        })
        await pressConfirm(sheet)
        const step = await waitConfirm(app, true, 60_000)
        check('the first signature says which step it is', /^Step 1 of \d+: sign the /.test(await textOf(step, '.cs-step')), await textOf(step, '.cs-step'))
        await state(check, app, `payment-sheet-step-${scheme}`, {
          expected: 'The tab is dimmed under the wash and one sheet is centred on it: the header with the origin and "asks you to pay 25.00 USD", an accent-coloured line under it reading "Step 1 of" followed by a count and ": sign the" and a word such as "swap", then the facts of that one signature (what is sent, the network, the fee) in the framed strip, and the footer with "Reject" and an accent-coloured button. There is no list of routes on it. Nothing overlaps or is cut off.',
          action: 'Picked the route with the most steps, pressed Pay and waited for the first signature to be asked.',
          audit: { pages: [step], verticalScroll: 'forbid' },
          maxDiffRatio: NAMES_A_PORT
        })
        await pressReject(step)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the wallet popover offers to set a payments file it does not read aside, and the first press asks for the second (${scheme})`, async () => {
    const { app, chrome } = await launchShell({
      scheme,
      env: paymentsEnv(rpc.url, 300),
      seedProfile: async (dir: string) => {
        await mkdir(join(dir, 'payments'), { recursive: true })
        await writeFile(join(dir, 'payments', 'in-progress.json'), JSON.stringify({ version: 9, payments: [] }))
      }
    })
    try {
      await runPhase('visual states of the set-aside row in the wallet popover', async (check) => {
        const popover = await openWallet(app, chrome)
        await popover.locator('[data-key="payments"]').waitFor({ timeout: 30_000 })
        await popover.locator('[data-key="payments"]').click()
        await popover.locator('[data-key="set-aside-payments-file"]').waitFor({ timeout: 10_000 })
        expect(await popupSized(app, PART)).toBe(true)
        await expectAsTallAsContent(popover, 'the set-aside row')
        await state(check, app, `payments-popover-set-aside-${scheme}`, {
          expected: 'The wallet popover shows the page "Payments in progress" with a "Back" link at the left of its heading. Under it one framed row titled "Saved payments" that says Orivon\'s file of payments in progress is not one this version reads, that it starts no payment and does not follow the payments in it, that the file stays where it is with a copy beside it, then a second paragraph that setting it aside moves the file to a name of its own, that no version reads it there, and that to put the copy back the file there now is renamed first, to a name no file there has yet (the example is in-progress.json.unreadable-mine-2), so both are kept. One button, "Set it aside (press twice)". The words are whole and wrap inside the row, and nothing overlaps or is cut off.',
          action: 'Started a profile whose payments file is valid JSON of a version this build does not read, opened the wallet popover and pressed its "Payments in progress" line.'
        })
        await popover.locator('[data-key="set-aside-payments-file"]').click()
        await popover.getByText('Press again to set it aside').waitFor({ timeout: 10_000 })
        expect(await popupSized(app, PART)).toBe(true)
        await expectAsTallAsContent(popover, 'the set-aside row, armed')
        await state(check, app, `payments-popover-set-aside-armed-${scheme}`, {
          expected: 'The same page after one press: the button now reads "Press again to set it aside" and the rest of the row is as before. Nothing moved, the row is still there, and nothing overlaps or is cut off.',
          action: 'Pressed the "Set it aside (press twice)" button once.'
        })
        // The second press, after the guard, sets the file aside: the file is gone from its name and its copy holds its bytes.
        const dir = join(profileDirOf(app) ?? '', 'payments')
        const copies = (): string[] => readdirSync(dir).filter((name) => name.startsWith('in-progress.json.unreadable-'))
        check('the file is still where it was after the first press', existsSync(join(dir, 'in-progress.json')) && copies().length === 1)
        await popover.waitForTimeout(800)
        await popover.locator('[data-key="set-aside-payments-file"]').click()
        check('the second press moves the file to its copy', await waitFor(() => !existsSync(join(dir, 'in-progress.json')) && copies().length === 1, 15_000))
        check('the copy holds the file\'s bytes', readFileSync(join(dir, copies()[0] ?? ''), 'utf8') === JSON.stringify({ version: 9, payments: [] }))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the payment sheet names the rules it sets aside and keeps the others (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, env: { ...paymentsEnv(rpc.url), ORIVON_TEST_PAYMENT_RULES: JSON.stringify({ ethereum: [{ kind: 'never-custodial' }, { kind: 'unread' }] }) } })
    try {
      await runPhase('visual state of the payment sheet with one rule set aside by name', async (check) => {
        const { site, view } = await newPaySite(app, chrome, servers, 'visual-pay-named-waive')
        const sheet = await askPay(app, site, view, true)
        check('every route is dimmed before the choice', (await rowsOf(sheet)).every((row) => row.broken !== ''))
        await sheet.locator('.cs-waive').click()
        await sheet.waitForSelector('.cs-waived')
        await settledSheet(sheet)
        const rows = await rowsOf(sheet)
        check('a route can be paid and one that is custodial is still dimmed', rows.some((row) => row.broken === '') && rows.some((row) => row.broken.includes('never custodial')), JSON.stringify(rows))
        check('the sheet names the rule it sets aside and not never custodial', /^Set aside for this payment only: a rule this version cannot read\.$/.test(await textOf(sheet, '.cs-waived')), await textOf(sheet, '.cs-waived'))
        await state(check, app, `payment-sheet-set-aside-named-${scheme}`, {
          expected: 'The tab dimmed under the wash with one sheet centred on it, the red high-risk look of a rule set aside: a red stripe and a "High risk" pill. Under the facts the line "Set aside for this payment only: a rule this version cannot read." Under it the numbered routes: those that do not use a custodian are selectable, the first selected, and the rows that use one are dimmed with "breaks your rule: never custodial" under their line. At the foot "Details", "Cancel" and an accent-coloured "Pay with 1 (press twice)". Nothing overlaps or is cut off.',
          action: 'Opened a page, asked to be paid 25.00 USD with a rule that no Ethereum payment may be custodial and one rule this version cannot read, and chose to pay without the rule once.',
          audit: { pages: [sheet], verticalScroll: 'forbid' },
          maxDiffRatio: NAMES_A_PORT
        })
        await pressReject(sheet)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the payment sheet says no route meets the rules and offers to pay without the rule this once (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, env: { ...paymentsEnv(rpc.url), ORIVON_TEST_PAYMENT_RULES: JSON.stringify({ ethereum: [{ kind: 'only-facilitators', ids: ['nobody'] }] }) } })
    try {
      await runPhase('visual state of the payment sheet with no route that meets the rules', async (check) => {
        // The routes are planned from what the wallet holds when the page asks, and the wallet package adds its providers some seconds after the browser starts: a sheet asked before then has no route to rank.
        await waitForWalletProviders(app)
        const { site, view } = await newPaySite(app, chrome, servers, 'visual-pay-none')
        const sheet = await askPay(app, site, view, true)
        check('the sheet lists its routes and says no route meets the rules', (await rowsOf(sheet)).length > 0 && await textOf(sheet, '.cs-notice') === 'No route meets your rules.', await textOf(sheet, '.cs-notice'))
        await state(check, app, `payment-sheet-no-route-${scheme}`, {
          expected: 'The tab dimmed under the wash with one sheet centred on it, the header "asks you to pay 25.00 USD" and, at its right, "Your rule: Ethereum payments only nobody". One or more dimmed rows each carry "breaks your rule: only nobody" and none is selected. Above the rows, under the facts, the plain sentence "No route meets your rules." and an outlined button "Pay without the rule this once". At the foot "Details" at the left, "Cancel" and a greyed, disabled "Pay" at the right. Nothing overlaps or is cut off.',
          action: 'Opened a page, asked to be paid 25.00 USD and allowed the site to ask, with a rule that only a provider named "nobody" may be used.',
          audit: { pages: [sheet], verticalScroll: 'forbid' },
          maxDiffRatio: NAMES_A_PORT
        })
        await pressReject(sheet)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the payment sheet names an earlier Bitcoin payment the network has not shown, wears the red High risk mark and asks for two presses (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, env: paymentsEnv(rpc.url), seedProfile: async (dir: string) => { await seedEarlierPayment(dir) } })
    try {
      await runPhase('visual state of the payment sheet that names an earlier payment', async (check) => {
        const { site, view } = await newPaySite(app, chrome, servers, 'visual-pay-earlier')
        const sheet = await askPay(app, site, view, true, { accepts: [{ code: 'ETH_0_1', asset: 'USDC', to: ETH_TO }, { code: 'BTC_0_1', to: BITCOIN_PAYEE }] })
        check('the sheet names the earlier payment', /^An earlier payment \(25\.00 USD for shop\.example, to bc1qw508d6qe\.\.\.7kv8f3t4\) was sent/.test(await textOf(sheet, '.cs-earlier')), await textOf(sheet, '.cs-earlier'))
        check('Pay asks for two presses', /press twice/.test(await textOf(sheet, '.cs-confirm')), await textOf(sheet, '.cs-confirm'))
        await state(check, app, `payment-sheet-earlier-${scheme}`, {
          expected: 'The tab is dimmed under a translucent wash with one sheet centred on it. Header: a round mark, the bold origin "http://127.0.0.1:" followed by a port, a small shield with a level, the line "asks you to pay 25.00 USD" and, at the right, "Operation not rated". Under it the facts strip with a red stripe at its left edge, the headline "Pay 25.00 USD" and a red "High risk" pill at the right, the Amount row and the "From the request" box. Under the strip, in bold red words with no bullet, one paragraph: "An earlier payment (25.00 USD for shop.example, to bc1qw508d6qe...7kv8f3t4) was sent and the network has not shown it, so it may still arrive. This payment is not built on the same coins, so both could be mined and you would pay twice." Then the numbered routes, the first selected, scrolling inside the sheet. At the foot "Details" at the left, "Cancel" and the accent-coloured button reading "Pay with 1 (press twice)" at the right. The words are whole, the red paragraph has the same left edge as the rows beneath it, and nothing overlaps or is cut off.',
          action: 'Started a profile that holds a Bitcoin payment the network has not shown, opened a page that accepts payment at the Bitcoin address that payment paid, asked to be paid 25.00 USD, allowed the site to ask and waited out the sheet\'s guard.',
          audit: { pages: [sheet], verticalScroll: 'forbid' },
          maxDiffRatio: NAMES_A_PORT
        })
        await pressReject(sheet)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the payment sheet of a page a plain-HTTP server sent wears the red Unprotected mark and asks for two presses (${scheme})`, async () => {
    const record = await startRecordServer({ files: { '/': '<!doctype html><meta charset="utf-8"><title>plain record</title><body>plain record</body>' } })
    const order = encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'http', 'on'))
    const { app, chrome } = await launchShell({
      scheme,
      args: [NAMED_HOST_RULES],
      seedProfile: async (dir: string) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.loadOrder': order } })) },
      env: { ...paymentsEnv(rpc.url), ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'unprotected.eth': { 'content.http': record.url } }), ORIVON_TEST_RECORD_URLS_ON_LOOPBACK: '1' }
    })
    try {
      await runPhase('visual state of the payment sheet of a page a plain-HTTP server sent', async (check) => {
        const origin = 'https://unprotected.eth'
        await registerBareSite(app, origin, 'visual-pay-unprotected')
        await clickAddressBarRetrying(chrome, 'unprotected.eth')
        check('the name loads from its plain-HTTP record', (await waitForTab(chrome, { title: 'plain record' }, 60_000)).ok)
        check('the tab shows the page', await waitFor(() => findViewShowing(app, chrome, `${origin}/`) !== undefined))
        const view = findViewShowing(app, chrome, `${origin}/`) as Page
        await view.waitForLoadState('load')
        const site: AppServer = { origin, setAsPageScript: (js: string) => { record.set('/__as-page-script.js', { body: js, type: 'text/javascript' }) }, close: async () => {} }
        const sheet = await askPay(app, site, view, true)
        check('the facts strip wears the address bar\'s Unprotected mark', (await textOf(sheet, '.cs-facts .web3-mark[data-mark="Unprotected"]')) === 'Unprotected', await textOf(sheet, '.cs-facts'))
        check('Pay asks for two presses', /press twice/.test(await textOf(sheet, '.cs-confirm')), await textOf(sheet, '.cs-confirm'))
        await state(check, app, `payment-sheet-unprotected-${scheme}`, {
          expected: 'The tab is dimmed under a translucent wash with one sheet centred on it, the tab under it being the page "plain record" at unprotected.eth. Header: a round letter mark, the bold origin "https://unprotected.eth", a small shield badge for the page\'s level, the line "asks you to pay 25.00 USD". Under it the facts strip with a red stripe at its left edge, the headline "Pay 25.00 USD" with a red "High risk" pill at the right, and under the headline a solid red plate reading "Unprotected" in white with a small white dot (the same plate the address bar wears at its right end), followed by the line "This page\'s files came over plain HTTP from a server nothing could check, so anyone on the network could have changed what it asks you to pay." in bold. Under it the Amount row and "From the request" box with the reference. Then the numbered routes, the first selected. At the foot "Details" at the left, "Cancel" and the accent-coloured button reading "Pay with 1 (press twice)" at the right. The plate and the line are whole, nothing overlaps or is cut off, and the sheet is no taller than the other payment sheets, the routes scrolling inside it.',
          action: 'Opened a .eth name whose only record is a plain-HTTP server (the HTTP row on), asked to be paid 25.00 USD, allowed the site to ask and waited out the sheet\'s guard.',
          audit: { pages: [sheet], verticalScroll: 'forbid' }
        })
        await pressConfirmOnce(sheet)
        await sheet.waitForSelector('.cs-confirm.pressed')
        check('the first press only asks for the second', /^Press again to pay/i.test(await textOf(sheet, '.cs-confirm')), await textOf(sheet, '.cs-confirm'))
        await pressReject(sheet)
      })
    } finally {
      await closeElectron(app)
      await record.close()
    }
  }, QA_TEST_TIMEOUT_MS)
}
