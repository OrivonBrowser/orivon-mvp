// Visual QA of orivon://wallet: the accounts (the launch's own account with its amber "Not backed up", an imported one, and
// Saved passwords with no phrase to handle) and a recovery phrase on screen after the double press, each in light and in
// dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader
// (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The day an account was made, at the end of its grey line: it is today's date, so it changes with the day the state is drawn. */
const createdOn = (y: number): Rect => ({ x: 650, y, width: 92, height: 20 })

const SAVINGS_PHRASE = 'legal winner thank year wave sausage worth useful legal winner thank yellow'

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

const ask = async (page: Page, command: object): Promise<unknown> =>
  await page.evaluate(async (sent) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('wallet', sent), command)

async function openWallet (app: ElectronApplication, chrome: Page): Promise<Page> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('wallet') })
  expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://wallet') && !window.isClosed()))).toBe(true)
  const page = app.windows().find((window) => window.url().startsWith('orivon://wallet') && !window.isClosed()) as Page
  await page.waitForLoadState('load')
  await page.waitForSelector('.acard')
  return page
}

for (const scheme of SCHEMES) {
  it(`orivon://wallet lists the accounts, and shows a recovery phrase after the double press (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, env: { ORIVON_TEST_PASSWORD_KEYRING: '1' } })
    try {
      await runPhase('visual states of the wallet page', async (check) => {
        const page = await openWallet(app, chrome)
        await ask(page, { type: 'import', words: SAVINGS_PHRASE, label: 'Savings' })
        check('the imported account has a card', await waitFor(async () => (await page.locator('.acard').count()) === 3))
        await page.evaluate(() => { window.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `wallet-accounts-${scheme}`, {
          expected: 'orivon://wallet is open: the heading "Wallet" with a grey line under it, a left column with one line "Accounts" selected, and on the right the heading "Accounts" with two buttons at its right, a filled "Create account" and a plain "Import recovery phrase". Under it three framed cards one under another with the same width. "Main account" has the grey line "Recovery phrase on this computer", an amber pill "Not backed up" and a grey pill "Lasts until you close Orivon", and the buttons "Back up" (filled), "Rename" and a red-outlined "Remove...". "Savings" has the same grey line and no pill, and the buttons "Show recovery phrase", "Rename" and "Remove...". "Saved passwords (this computer)" has the grey line "Saved passwords", a sentence about where the saved logins are kept, and one button "Open Saved passwords", and no Rename or Remove. The cards share the same left and right edges, the words are whole and nothing overlaps or is cut.',
          action: 'Opened orivon://wallet in a profile with the launch\'s own account in memory, imported a second recovery phrase under the name Savings, and waited for its card.',
          ignore: [createdOn(272), createdOn(430)]
        })

        await page.locator('.acard', { has: page.locator('.acard-name', { hasText: /^Savings$/ }) }).getByRole('button', { name: 'Show recovery phrase' }).click()
        await answerQuestion(app, 'Show phrase (press twice)')
        await page.waitForSelector('.reveal .word-w')
        check('twelve words are on the page', (await page.locator('.reveal .word-w').count()) === 12)
        await page.mouse.move(1270, 20)
        await state(check, app, `wallet-reveal-${scheme}`, {
          expected: 'orivon://wallet scrolled until the whole recovery phrase panel is in the middle of the window. The "Savings" card shows its name, its grey line and its buttons "Show recovery phrase", "Rename" and "Remove...", and under them a framed panel holding one sentence ("Anyone who sees these words can take what this account holds. They hide again by themselves."), a grid of twelve numbered words in three columns and four rows, from "1 legal" to "12 yellow", each in its own small box with the number in grey and the word in bold monospace, and under them two buttons, "Copy" and "Hide". The panel and the card end inside the window with their bottom borders visible, no word is cut or overlaps its box, and the panel stays inside the card.',
          action: 'Pressed "Show recovery phrase" on the Savings card, answered the question about showing the recovery phrase with its double press, and waited for the words.',
          ignore: [createdOn(200)]
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
