// Visual QA of the Crypto page of orivon://settings/integrations when a site has offered a Crypto: the question that asks before it replaces the
// Crypto in use for the coin (with the line that says the second button needs two presses), and the page after the answer, where the one added
// reads Default and "Verified implementation" and the one that was in use reads Idle, each in light and in dark, audited, compared with a
// machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The Crypto in use is
// whichever one the build starts with for the coin: the page says which, and the checks and the descriptions below spell its name, its host and
// the lines under the other rows from what the page draws.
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

const NOSTR_CODE = 'NOSTR_0_1'
const row = (page: Page, name: string) => page.locator('.irow', { hasText: name })
const escaped = (words: string): string => words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** The rows under the heading of `code`, each by the name it is listed under. */
const groupOf = (page: Page, code: string) => page.locator('section.group').filter({ has: page.locator('.group-head', { hasText: code }) })
const rowNamed = (page: Page, code: string, name: string) => groupOf(page, code).locator('.irow').filter({ has: page.locator('.row-name', { hasText: new RegExp(`^\\s*${escaped(name)}\\s*$`) }) })

interface InUse { readonly name: string, readonly host: string }

/** The Crypto in use for `code`, read from the page: the one row of its group that wears Default. None is an empty name. */
async function inUse (page: Page, code: string): Promise<InUse> {
  const found = groupOf(page, code).locator('.irow').filter({ has: page.locator('.default-badge') })
  if (await found.count() !== 1) return { name: '', host: '' }
  return { name: ((await found.locator('.row-name').first().textContent()) ?? '').trim(), host: ((await found.locator('.row-origin').first().textContent()) ?? '').trim() }
}

/** What the page draws under every row that names what it uses, in words for a reader: the line, and which part of it is amber. */
async function usesLines (page: Page): Promise<string> {
  const lines = await page.locator('.irow').evaluateAll((items) => items.map((item) => ({
    name: (item.querySelector('.row-name')?.textContent ?? '').trim(),
    uses: item.querySelector('.row-uses')?.textContent ?? '',
    warned: [...item.querySelectorAll('.row-uses .uses-warn')].map((part) => part.textContent ?? '').join('')
  })).filter((line) => line.uses !== ''))
  return [...new Set(lines.map((line) => `"${line.uses}" for ${line.name}${line.warned === '' ? ', in grey' : `, with "Uses" in grey and the rest, from the code on, in amber (a dark amber in the light scheme)`}`))].join(', and ')
}

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`the Crypto page asks before a Crypto a site offers replaces the one in use, and lists the two with the verified one marked (${scheme})`, async () => {
    const run = await launchCryptoRig({ scheme })
    const { app, chrome } = run
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the question that replaces the Crypto in use for a coin, and of the Crypto page after it', async (check) => {
        const installed = await installFrom(app, NOSTR_ORIGIN, ['nostr'])
        check('the Crypto is added', installed.outcome === 'installed', JSON.stringify(installed))
        const page = await openIntegrations(app, chrome, '/type/crypto')
        await page.waitForSelector('.type-title:text-is("Crypto")')
        await page.reload()
        await page.waitForSelector('.irow .row-name')
        // The Crypto the build starts with for Nostr: read from the page, which must show exactly one in use before the site's is made the default.
        const own = await inUse(page, NOSTR_CODE)
        check(`one Crypto is in use for Nostr and it is not the one the site offered (${JSON.stringify(own)})`, own.name !== '' && own.host !== '' && own.name !== 'Test Nostr')
        expect(own.name, 'the Crypto page lists one Crypto in use for Nostr').not.toBe('')
        const others = await usesLines(page)
        check(`the rows that use a network say what each uses (${others})`, others !== '')
        const make = row(page, 'Test Nostr').getByRole('button', { name: 'Make Test Nostr the default' })
        await make.click()
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the question names both Cryptos and says the old one stays', said.title.startsWith(`Replace your Nostr support from ${own.name} with Test Nostr from `) && said.message.includes(`${own.name} stays installed but idle`), JSON.stringify(said))
        check('a line above the buttons says Replace needs two presses', said.doubleNote === 'Press Replace twice: Test Nostr would decide what your account is asked to sign.', said.doubleNote)
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        // The pointer stays in the page where Make default was pressed, which would tint that row and its button.
        await page.mouse.move(1270, 20)
        await state(check, app, `integration-replace-crypto-${scheme}`, {
          expected: `orivon://settings/integrations is open on Crypto, with ${own.name}, Test Nostr and the other coins listed behind a question panel that hangs under the address pill at the left and does not dim the page. The panel is in the warning style: the title reads "Replace your Nostr support from ${own.name} with Test Nostr from" followed by the site it was added from, the message "${own.name} stays installed but idle, so you can go back in one click (Integrations > Crypto)." sits in red beside a "High" chip, and a grey line below says Test Nostr would decide what the account is asked to sign for every site that uses Nostr and would write what the signing sheet says, unchecked by Orivon. Above two buttons a line reads "Press Replace twice: Test Nostr would decide what your account is asked to sign." The buttons are "Keep ${own.name}", outlined and focused, and "Replace", filled. Behind it, in the Settings sidebar, the one line "Integrations" is highlighted with a small orange dot at its right end and no line is nested under it; every row wears a small grey "Web?" mark before its status, and the rows that use a network have a second line naming what each uses: ${others}. No row and no button wears a hover tint. Nothing is cut or scrolled.`,
          action: 'Installed the fixture Crypto from a site, opened Crypto, pressed Make default on it and moved the pointer to the empty top right corner of the page.',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Replace')
        check('Test Nostr reads Default and the Crypto that was in use reads Idle', await waitFor(async () => await row(page, 'Test Nostr').locator('.default-badge').count() === 1) && await rowNamed(page, NOSTR_CODE, own.name).locator('.row-idle').count() === 1)
        check('the verified Crypto is marked', await row(page, 'Test Nostr').locator('.row-verified').textContent() === 'Verified implementation')
        await page.mouse.move(1270, 20)
        await state(check, app, `integration-crypto-verified-${scheme}`, {
          expected: `orivon://settings/integrations is open on Crypto, scrolled to its foot, under the group "Nostr · NOSTR_0_1" with its framed PATH strip ("A site asks for NOSTR_0_1", Test Nostr, "it answers"). Two rows, each with a tile at the left, its name with a small grey "Web?" mark and a dim host line, and under the host, on its own line, words about how it was checked: "${own.name}" (the Nostr mark, white on a black tile) with the dim host "${own.host}", the dim grey words "Came with this browser" (it is the wallet package's own, whose tests ran in the build), the status "Not the one in use", the small grey word "Idle" and a button "Make default"; and "Test Nostr" (tile "T") with the dim host "nostr.eth", the green words "Verified implementation" (its tests ran at install), then the status "Working" and the badge "Default". The group has no link back to a built-in one. Under it the group "Ethereum · ETH_0_1_PLAN" holds one row, "Orivon Ethereum" (the purple Ethereum diamond in its tile). No row and no button wears a hover tint. Nothing overlaps, nothing is cut at a side, and the dim text is readable in this colour scheme.`,
          action: 'Answered Replace on the question and moved the pointer to the empty top right corner of the page.'
        })
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await run.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
