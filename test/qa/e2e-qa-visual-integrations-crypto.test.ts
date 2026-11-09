// Visual QA of the Crypto page of orivon://settings/integrations when a site has offered a Crypto: the question that asks before it replaces the
// coin's own Crypto (with the line that says the second button needs two presses), and the page after the answer, where the one added
// reads Default and "Verified implementation" and the built-in one reads Idle, each in light and in dark, audited, compared with a
// machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, panelFits, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { NOSTR_ORIGIN, installFrom, launchCryptoRig } from '../integrations/third-party-crypto-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The address text, which a question hangs over: it is not what the state is about. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }

const row = (page: Page, name: string) => page.locator('.irow', { hasText: name })

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`the Crypto page asks before a Crypto a site offers replaces the built-in one, and lists the two with the verified one marked (${scheme})`, async () => {
    const run = await launchCryptoRig({ scheme })
    const { app, chrome } = run
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the question that replaces a coin\'s Crypto, and of the Crypto page after it', async (check) => {
        const installed = await installFrom(app, NOSTR_ORIGIN, ['nostr'])
        check('the Crypto is added', installed.outcome === 'installed', JSON.stringify(installed))
        const page = await openIntegrations(app, chrome, '/type/crypto')
        await page.waitForSelector('.type-title:text-is("Crypto")')
        await page.reload()
        await page.waitForSelector('.irow .row-name')
        const make = row(page, 'Test Nostr').getByRole('button', { name: 'Make Test Nostr the default' })
        await make.click()
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the question names both Cryptos and says the old one stays', said.title === 'Replace your Nostr support from Orivon Nostr (built in) with Test Nostr?' && said.message.includes('stays installed but idle'), JSON.stringify(said))
        check('a line above the buttons says Replace needs two presses', said.doubleNote === 'Press Replace twice: Test Nostr would decide what your account is asked to sign.', said.doubleNote)
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        // The pointer stays in the page where Make default was pressed, which would tint that row and its button.
        await page.mouse.move(1270, 20)
        await state(check, app, `integration-replace-crypto-${scheme}`, {
          expected: 'orivon://settings/integrations is open on Crypto, with Orivon Nostr, Test Nostr and the other coins listed behind a question panel that hangs under the address pill at the left and does not dim the page. The panel is in the warning style: the title reads "Replace your Nostr support from Orivon Nostr (built in) with Test Nostr?", the message "Orivon Nostr stays installed but idle, so you can go back in one click (Integrations > Crypto)." sits in red beside a "High" chip, and a grey line below says Test Nostr would decide what the account is asked to sign for every site that uses Nostr. Above two buttons a line reads "Press Replace twice: Test Nostr would decide what your account is asked to sign." The buttons are "Keep Orivon Nostr", outlined and focused, and "Replace", filled. Behind it, in the Settings sidebar, the one line "Integrations" is highlighted with a small orange dot at its right end and no line is nested under it; every row wears a small grey "Web?" mark before its status, and the rows of Orivon Ethereum and Orivon Bitcoin have a second line naming what each uses: "Uses ETH_NET_0_1_READONLY: nothing answers it" for Orivon Ethereum, with "Uses" in grey and the rest, from the code on, in amber (a dark amber in the light scheme), because this run keeps the light client off, and "Uses BTC_NET_0_1_READONLY when there is one" in grey for Orivon Bitcoin. No row and no button wears a hover tint. Nothing is cut or scrolled.',
          action: 'Installed the fixture Crypto from a site, opened Crypto, pressed Make default on it and moved the pointer to the empty top right corner of the page.',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Replace')
        check('Test Nostr reads Default and the built-in one Idle', await waitFor(async () => await row(page, 'Test Nostr').locator('.default-badge').count() === 1) && await row(page, 'Orivon Nostr').locator('.row-idle').count() === 1)
        check('the verified Crypto is marked, the built-in one is not', await row(page, 'Test Nostr').locator('.row-verified').textContent() === 'Verified implementation' && await row(page, 'Orivon Nostr').locator('.row-verified').count() === 0)
        await page.mouse.move(1270, 20)
        await state(check, app, `integration-crypto-verified-${scheme}`, {
          expected: 'orivon://settings/integrations is open on Crypto, under the group "Nostr · NOSTR_0_1". Two rows: "Orivon Nostr" with the dim word "Built in", the status "Not the one in use", the small grey word "Idle" and a button "Make default"; and "Test Nostr" with the dim host "nostr.eth" and under it, on its own line, the words "Verified implementation" in green, then the status "Working" and the badge "Default". Under the group a link "Back to built-in". No row and no button wears a hover tint. Nothing overlaps, nothing is cut at a side, and the dim text is readable in this colour scheme.',
          action: 'Answered Replace on the question and moved the pointer to the empty top right corner of the page.'
        })
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await run.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
