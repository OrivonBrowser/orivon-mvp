// Visual QA of orivon://wallet: the accounts (the launch's own account with its amber "Not backed up", an imported one, and
// Saved passwords with no phrase to handle) and a recovery phrase on screen after the double press, and of the wallet's
// three types in orivon://integrations (Accounts, Crypto, Address lists), each in light and in dark, audited, compared
// with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { seedAccountRow, seedRivals } from '../support/wallet-types-support.js'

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

for (const scheme of SCHEMES) {
  it(`orivon://integrations lists the Accounts, the Crypto and the Address lists of the wallet (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, env: { ORIVON_TEST_PASSWORD_KEYRING: '1' }, seedProfile: seedRivals })
    try {
      await runPhase('visual states of the wallet types', async (check) => {
        const page = await openIntegrations(app, chrome, '/type/account')
        check('the three Accounts are listed', await waitFor(async () => (await page.locator('.irow').count()) === 3))
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-accounts-${scheme}`, {
          expected: 'orivon://integrations is open on "Accounts": the heading "Integrations" with its grey line, a left column of types with "Accounts" selected and its count 3, and on the right the heading "Accounts" over the grey line "Accounts hold your keys and sign what you confirm.". One framed list of three rows, each with a round coloured letter tile, a bold name over a small grey line, a status with a small coloured dot, and at the right end a switch and a round "more" button. "Main account (this computer)" has the grey line "Recovery phrase on this computer · Built in" and a plain button "Manage in Wallet" before its switch; "Ledger Nano" has "Hardware device · site.example" and no such button; "Saved passwords (this computer)" has "Saved passwords · Built in" and the button. The rows share the same left and right edges, the words are whole and nothing overlaps or is cut.',
          action: 'Started a profile with an installed Account, opened orivon://integrations at its Accounts list and waited for the three rows.'
        })

        await page.locator('.side-item', { hasText: 'Crypto' }).dispatchEvent('click')
        await page.waitForSelector('.type-title:text-is("Crypto")')
        await state(check, app, `integrations-crypto-${scheme}`, {
          expected: 'orivon://integrations is open on "Crypto": "Crypto" selected in the left column, the heading "Crypto" and the grey line "One integration answers each coin\'s rules. The others stay idle.". Under it a group for each coin, headed by small grey words such as "Bitcoin · BTC_0_1", each over a framed list. Under the Bitcoin heading two rows: "Orivon Bitcoin" with the grey line "Built in" and a green "Default" pill at its right, and "Other Bitcoin" with the grey line "site.example", the grey word "Idle" and a plain button "Make default". Every row has a status with a small dot and a round "more" button. Nothing overlaps or is cut.',
          action: 'Opened the Crypto list of the same profile, which holds a Bitcoin rival installed beside the built-in one.'
        })

        await page.locator('.side-item', { hasText: 'Address lists' }).dispatchEvent('click')
        await page.waitForSelector('.type-title:text-is("Address lists")')
        await state(check, app, `integrations-address-lists-${scheme}`, {
          expected: 'orivon://integrations is open on "Address lists": "Address lists" selected in the left column, the heading "Address lists" and the grey line "Which addresses sites see for each coin.". Under it a group for each coin, headed by small grey words such as "Ethereum · ETH_0_1". Under that heading three rows without a grip: "Ethereum (MetaMask path)" over the grey line "m/44\'/60\'/0\'/0/i · Built in" with a green "Default" pill, then "Ledger Live path" over "m/44\'/60\'/i\'/0/0 · Built in" and "Legacy path" over "m/44\'/60\'/0\'/i · Built in", each of those with a plain button "Make default". Every row ends with a switch (on) and a round "more" button. Nothing overlaps or is cut.',
          action: 'Opened the Address lists of the same profile.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}

for (const scheme of SCHEMES) {
  it(`orivon://integrations says in a private window that the built-in Account is not available there (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, args: ['--orivon-private'], env: { ORIVON_TEST_PASSWORD_KEYRING: '1' }, seedProfile: seedAccountRow(false) })
    try {
      await runPhase('visual state of the Accounts list in a private window', async (check) => {
        const page = await openIntegrations(app, chrome, '/type/account')
        check('the list says the Account is not available', await waitFor(async () => (await page.locator('.irow.unavailable').count()) === 1))
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-accounts-private-${scheme}`, {
          expected: 'orivon://integrations is open in a private window on "Accounts": the page keeps its heading and left column of types with "Accounts" selected, and a framed lavender banner at the top of the content that reads "Integrations are added, removed and allowed in a normal window.". Under the heading "Accounts" and its grey line "Accounts hold your keys and sign what you confirm." stands one framed row: a round coloured letter tile "M", the bold name "Main account (this computer)" over the small grey line "Recovery phrase on this computer · Built in", and at the right, with a small grey dot, the words "Not available in a private window" with no switch and no button. Under the frame a grey line says where to turn it on: "To use it here, turn on Allow in private windows for it in a normal window, under Integrations.". The words are whole and nothing overlaps or is cut.',
          action: 'Started a private window on a profile whose built-in Account is not allowed there and opened orivon://integrations at its Accounts list.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
