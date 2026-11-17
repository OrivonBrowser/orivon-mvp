// Visual QA of the Swarm storage section of the Swarm package page, in light and in dark, audited, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The states: the node's wallet while it is empty; a price asked of a
// funded wallet; the browser's question before anything is paid, over the page; the minute in which the network learns of the new batch (the
// countdown is left out of the comparison); and the batch ready to upload to. The node and the chain are stand-ins of the suite.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, SCHEMES, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { answerQuestion, noNativeDialogs, panelFits, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { launchStorageShell, openStorage, startFixtures } from '../support/swarm-storage-support.js'
import type { StorageFixtures } from '../support/swarm-storage-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TALL = { width: 1280, height: 1000 }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app, TALL)
  checkState(check, await captureState(app, name, spec))
}

/** An element's box in window coordinates: the Settings page is a view of the window, so its own coordinates are moved by the view's. */
async function rectOf (app: ElectronApplication, settings: Page, selector: string): Promise<Rect> {
  const box = await settings.locator(selector).first().boundingBox() as Rect
  const view = await app.evaluate(({ BaseWindow }) => {
    const [win] = BaseWindow.getAllWindows()
    const views = (win?.contentView.children ?? []) as unknown as Array<{ getBounds: () => { x: number, y: number }, webContents?: { getURL: () => string } }>
    return views.find((v) => (v.webContents?.getURL() ?? '').startsWith('orivon://integrations/GUI/'))?.getBounds() ?? { x: 0, y: 0 }
  })
  const x = Math.floor(view.x + box.x)
  const y = Math.floor(view.y + box.y)
  return { x, y, width: Math.ceil(view.x + box.x + box.width) - x, height: Math.ceil(view.y + box.y + box.height) - y }
}

/** The section at the top of the page, nothing focused and the pointer in the empty margin, so no control wears its hover or focus look. */
async function rest (settings: Page): Promise<void> {
  await settings.evaluate(() => { window.scrollTo(0, 0); const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
  await settings.mouse.move(1270, 20)
}

const FUNDED = { xdai: 10n ** 17n, xbzz: 10n ** 16n }

async function fund (fixtures: StorageFixtures, settings: Page): Promise<void> {
  fixtures.wallet.xdai = FUNDED.xdai
  fixtures.wallet.xbzz = FUNDED.xbzz
  await settings.getByRole('button', { name: 'Check the balance' }).click()
  expect(await waitFor(async () => (await settings.locator('.storage-balance').first().textContent()) === '0.1 xDAI for fees, and 1 xBZZ for storage')).toBe(true)
}

for (const scheme of SCHEMES) {
  it(`The Swarm package page's Swarm storage section shows the node's wallet empty, a price for a funded wallet, the question before anything is paid, and a price that does not add up refused (${scheme})`, async () => {
    const fixtures = await startFixtures()
    const { app, chrome } = await launchStorageShell(fixtures, scheme)
    try {
      await stubNativeDialogs(app)
      await runPhase('visual states of the wallet, the price and the question', async (check) => {
        const settings = await openStorage(app, chrome)
        await settings.waitForSelector('.storage-balance')
        await prepareWindow(app, TALL)
        await rest(settings)
        check('the wallet reads empty', await waitFor(async () => (await settings.locator('.storage-balance').first().textContent()) === '0 xDAI for fees, and 0 xBZZ for storage'))
        await state(check, app, `swarm-storage-empty-wallet-${scheme}`, {
          expected: 'orivon://integrations/GUI/orivon.swarm is open, the page of the built-in Swarm package with its header, then the section "Swarm storage" and its intro sentence. Row "The node\'s wallet": its help (send xBZZ and about 0.02 xDAI to this address on Gnosis Chain), the address 0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a in a monospace field with a copy control, the line "0 xDAI for fees, and 0 xBZZ for storage", the line "The Swarm node is running." and a button "Check the balance". Row "Buy storage": a size select reading in full "A site with images, holds about 41.2 MB" (no letter cut off), a duration select reading "30 days", the buttons "Get a price" and "Buy" with Buy greyed. Row "Your storage" reads "No storage bought yet." and the row "How much can be uploaded" follows with its help.',
          action: 'Opened orivon://integrations/GUI/orivon.swarm in a test build whose Swarm node and chain are stand-ins, with nothing in the wallet.'
        })

        await fund(fixtures, settings)
        await settings.click('#storage-quote')
        expect(await waitFor(async () => (await settings.locator('#storage-quote-words').count()) === 1 && await settings.locator('#storage-buy').isEnabled())).toBe(true)
        await rest(settings)
        await state(check, app, `swarm-storage-quote-${scheme}`, {
          expected: 'The same page, the size select still reading in full. The wallet row now reads "0.1 xDAI for fees, and 1 xBZZ for storage". Under the two selects and the buttons a line reads "41.2 MB for 30 days costs 0.2674 xBZZ, and up to 0.015 xDAI in fees." and the button Buy is now enabled in the primary colour. No problem line is drawn.',
          action: 'Put 0.1 xDAI and 1 xBZZ in the stand-in chain\'s wallet, pressed Check the balance, then Get a price.'
        })

        await settings.click('#storage-buy')
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the question names the size, the time, the cost and the wallet', said.facts.length === 4 && said.facts[3]?.startsWith('Paid from: 0x') === true, JSON.stringify(said.facts))
        const fit = await panelFits(panel)
        check('the card sits inside its view', fit.fits, fit.detail)
        await state(check, app, `swarm-storage-confirmation-${scheme}`, {
          expected: 'The Swarm storage page behind, not dimmed, and a question panel under the address pill at the top left. Its heading reads "Buy storage on Swarm?"; under it, in the warning colour, "This pays for storage with the money in the Swarm node\'s wallet. It cannot be refunded or cancelled once it is sent."; four fact lines: Size ("A site with images, holds about 41.2 MB"), Lasts ("30 days"), Cost ("0.2674 xBZZ, and up to 0.015 xDAI in fees") and Paid from (the address). Two buttons, "Cancel" with the focus ring and "Buy storage" in the primary colour. On the page, Get a price and Buy are greyed and the line "Waiting for your answer to the question over this page." is under the price.',
          action: 'Pressed Buy on the priced section.',
          pointer: 'keep'
        })
        await answerQuestion(app, 'Cancel')
        check('Buy is offered again once the question is answered', await waitFor(async () => await settings.locator('#storage-buy').isEnabled(), 30_000))

        // The node now prices a deep batch low: Buy prices again, finds the sum wrong and says so, with no question and nothing bought.
        fixtures.reshapeQuote = (quote) => ({ ...quote, planCostPlur: '1' })
        await settings.click('#storage-buy')
        check('the refusal is drawn in words', await waitFor(async () => ((await settings.locator('#storage-problem').first().textContent().catch(() => '')) ?? '').includes('does not add up'), 30_000))
        await rest(settings)
        await state(check, app, `swarm-storage-quote-refused-${scheme}`, {
          expected: 'The same page as the price state, the size select still reading in full, the line "41.2 MB for 30 days costs 0.2674 xBZZ, and up to 0.015 xDAI in fees." still under the selects. Under it one problem line reads "The node answered with a price that does not add up, so nothing was bought. Try again in a moment." in the danger colour, whole and not cut off. No question panel is over the page, and Get a price and Buy are enabled again.',
          action: 'After Cancel on the question, made the stand-in node quote a price of one PLUR for the same depth and amount per chunk, and pressed Buy again.'
        })
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
      await fixtures.close()
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`The Swarm package page's Swarm storage section counts down the minute after a purchase and then lists the batch as ready (${scheme})`, async () => {
    const fixtures = await startFixtures()
    const { app, chrome } = await launchStorageShell(fixtures, scheme)
    try {
      await stubNativeDialogs(app)
      await runPhase('visual states of the batch waiting and usable', async (check) => {
        const settings = await openStorage(app, chrome)
        await settings.waitForSelector('.storage-balance')
        await prepareWindow(app, TALL)
        await fund(fixtures, settings)
        await settings.click('#storage-quote')
        expect(await waitFor(async () => await settings.locator('#storage-buy').isEnabled())).toBe(true)
        await settings.click('#storage-buy')
        await waitQuestion(app)
        await answerQuestion(app, 'Buy storage')
        check('the countdown is drawn', await waitFor(async () => (await settings.locator('.storage-wait').count()) === 1, 20_000))
        await rest(settings)
        await state(check, app, `swarm-storage-batch-waiting-${scheme}`, {
          expected: 'The Swarm storage page. Under the Buy row\'s buttons and price a line reads "Bought. The network needs a minute to know the batch before an upload can use it:" followed by a time left that counts down, on a second line (its place is left out of the comparison). The row "Your storage" lists one batch whose first line reads "Bought. The network needs a minute to know the batch before an upload can use it." in the accent colour and whose second line says it holds about 41.2 MB, that none of its fullest part is used and that it has 30 days left.',
          action: 'Pressed Buy, then Buy storage in the question; the stand-in node answered the purchase and listed the batch as not yet propagated.',
          ignore: [await rectOf(app, settings, '.storage-wait')]
        })

        fixtures.stamps.splice(0, fixtures.stamps.length, { usable: true, propagating: false, exists: true, depth: 18, utilization: 0, batchTTL: 30 * 86_400 })
        check('the batch is listed as ready to upload to', await waitFor(async () => (await settings.locator('#storage-batches .storage-state').first().textContent()) === 'Ready to upload to.', 30_000))
        await rest(settings)
        await state(check, app, `swarm-storage-batch-usable-${scheme}`, {
          expected: 'The same page with no countdown line. The row "Your storage" lists one batch whose first line reads "Ready to upload to." in the positive colour, and whose second line says it holds about 41.2 MB, that 0% of its fullest part is used and that it has 30 days left.',
          action: 'The stand-in node listed the batch as usable.'
        })
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
      await fixtures.close()
    }
  }, QA_TEST_TIMEOUT_MS)
}
