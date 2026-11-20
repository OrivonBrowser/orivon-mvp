// Visual QA of the Payments type page of orivon://settings/integrations: the facilitators in the person's order with a grip, a switch and a
// menu each, then the rules for each payment type, first all off and then with some on (a fee limit typed, a facilitator named by a
// chip), and the card of a type whose rule this version cannot read. Each in light and in dark, audited, compared with a machine-local
// pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The rules are seeded in the profile folder, as the page leaves them.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { builtIn, describeBuiltIns, openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const OTHER = 'Another facilitator'

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** The rules the page leaves in the profile folder: Ethereum never custodial, at most 5 dollars in fees and only the direct transfer; Bitcoin on-chain prefers Lightning; Lightning never custodial. */
function seedRules (dir: string): void {
  mkdirSync(join(dir, 'payments'), { recursive: true })
  writeFileSync(join(dir, 'payments', 'rules.json'), JSON.stringify({
    version: 1,
    rules: {
      ethereum: [{ kind: 'never-custodial' }, { kind: 'max-fee', limit: '5', unit: 'USD' }, { kind: 'only-facilitators', ids: ['builtin:direct-transfer'] }],
      'bitcoin-onchain': [{ kind: 'prefer-lightning' }],
      lightning: [{ kind: 'never-custodial' }]
    }
  }))
}

/** The rules file of a newer version: Ethereum keeps never-custodial, and a fee rule that holds a member this version does not know; Lightning never custodial. */
function seedUnreadRule (dir: string): void {
  mkdirSync(join(dir, 'payments'), { recursive: true })
  writeFileSync(join(dir, 'payments', 'rules.json'), JSON.stringify({
    version: 1,
    rules: {
      ethereum: [{ kind: 'never-custodial' }, { kind: 'max-fee', limit: '5', unit: 'USD', perHour: true }],
      lightning: [{ kind: 'never-custodial' }]
    }
  }))
}

/** The rules file of a version this one does not read: a copy is kept beside it and every route of every type breaks a rule until the person sets it aside. */
function seedForeignRules (dir: string): void {
  mkdirSync(join(dir, 'payments'), { recursive: true })
  writeFileSync(join(dir, 'payments', 'rules.json'), JSON.stringify({ version: 2, rules: { ethereum: [{ kind: 'never-custodial' }] } }))
}

/** The card of the payment type with this title. */
const cardOf = (page: Page, title: string): Locator => page.locator('.rule-card').filter({ has: page.locator('.rule-card-title', { hasText: new RegExp(`^${title}$`) }) })

async function open (app: ElectronApplication, chrome: Page): Promise<Page> {
  await describeBuiltIns(app, [builtIn(OTHER, 'payment', 'payment')])
  const page = await openIntegrations(app, chrome, '/type/payment')
  await page.waitForSelector('.payment-rules .rule-card')
  return page
}

for (const scheme of SCHEMES) {
  it(`the Payments page lists the facilitators in order and the rules, all off (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the Payments type page', async (check) => {
        const page = await open(app, chrome)
        check('the built-in facilitators and the one the spec describes are listed', await waitFor(async () => await page.locator('.irow').count() >= 3, 20_000))
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-payments-list-${scheme}`, {
          expected: 'orivon://settings/integrations is open on the Payments type; the window, its tab strip and the address stay as they are. In the Settings sidebar the one line "Integrations" is highlighted with a small orange dot at its right end and no line is nested under it. The pane starts with the way back, a small link "Integrations" with a chevron pointing left before it and "/ Payments" after it, then the title "Payments" in large condensed capitals with a round count and a glyph in a small tile and, at the far right of that line, the button "Add from a site...", then its one-sentence blurb, then a small heading "Facilitators" over a row card for each facilitator: "Direct transfer (built in)" first, "Another facilitator" last, and the facilitators this build ships between them. Each row has a grip and its place number (1, 2, 3 and on) at the left, a letter tile, the name (each with "Built in" under it, and each facilitator this build ships with a third small line beginning "Uses " that names the codes it asks, read in full and wrapped onto two to four lines inside the name column, never cut by an ellipsis; the facilitator the spec describes has no such line), a status, a switch that is on and a small "..." button. This run keeps the light client off, so nothing answers the Ethereum node: the lines of THORChain and Uniswap begin "Uses ETH_NET_0_1_READONLY: nothing answers it, ETH_NET_0_1: nothing answers it, ETH_0_1" with each run of words up to "answers it" in amber (a dark amber in the light scheme), and their status is an orange dot with "Needs setup: no Ethereum node" on two lines, the dot level with the first. Direct transfer pays in either coin and its Bitcoin side is answered, so its line, wholly grey, reads "Uses ETH_NET_0_1_READONLY when there is one, ETH_NET_0_1 when there is one, ETH_0_1, BTC_NET_0_1_READONLY, BTC_NET_0_1, BTC_0_1" and its status is a green dot with "Working"; the line of Boltz, wholly grey, reads "Uses BTC_NET_0_1_READONLY, BTC_NET_0_1, BTC_0_1, BOLTZ_NET_0_1" and its status, like that of the facilitator the spec describes, is a green dot with "Working". No row has a Default chip or a Make default button. The window ends inside the fifth row, "Another facilitator", of which only the top of its name shows at the foot. The rest of the list, the heading "Rules" with its sentence and the cards of the rules (all of their lines off) are below the window and are not part of this picture. Nothing overlaps or is cut at a side, the dim text is readable in this colour scheme, and no row is lit as if the pointer were on it.',
          action: 'Opened the Payments type of orivon://settings/integrations on a profile with the built-in facilitators and one more, and no rule set.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the Payments page shows the rules that are on, with a fee limit and the facilitators named by chips (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: seedRules })
    try {
      await runPhase('visual state of the Payments rules', async (check) => {
        const page = await open(app, chrome)
        check('the rule of Ethereum is drawn on', await waitFor(async () => await page.locator('.rule-card', { hasText: 'Ethereum payments' }).locator('.rule-limit').inputValue() === '5', 20_000))
        // A change of the registry draws the rules section again, which detaches the element a locator is scrolling to: the scroll is made
        // inside the page, in one step, and the pane keeps its place through later redraws.
        await page.evaluate(() => { document.querySelector('.payment-rules .group-head')?.scrollIntoView({ block: 'start' }) })
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-payments-rules-${scheme}`, {
          expected: 'orivon://settings/integrations is open on the Payments type, scrolled so that the heading "Rules" and its sentence are at the top of the pane. Below them the card "Ethereum payments": "Never use custodial routes" with its switch on, "Spend at most [5] USD in fees" with the number 5 in a small field and its switch on, "Prefer Lightning" with its switch off, "Only these facilitators" with its switch on and a chip under it for every facilitator, "Direct transfer (built in)" drawn pressed (tinted, with the accent colour on its words) and the others drawn plain, and "Always shield through" with the dim words "No shielding facilitator installed" and a dim switch. The card "Bitcoin on-chain" follows with only "Prefer Lightning" on, and the card "Lightning" begins at the bottom edge of the window with its title and the top of its first line (the rest of that card is below the fold). A switch that is on is clearly different from one that is off, and the chip of "Direct transfer (built in)" under the switch that is on in the Ethereum card is tinted while the others are plain. In the Bitcoin card the chips are dim, as their switch is off. Nothing overlaps or is cut at a side, and the dim text is readable in this colour scheme.',
          action: 'Opened the Payments type of orivon://settings/integrations on a profile that holds rules for three payment types, and scrolled to the rules.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the Payments page says a rule this version cannot read is not off, and keeps the rules it can read (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: seedUnreadRule })
    try {
      await runPhase('visual state of the Payments rules with a rule that cannot be read', async (check) => {
        const page = await open(app, chrome)
        check('the Ethereum card says one rule cannot be read', await waitFor(async () => (await cardOf(page, 'Ethereum payments').locator('.rule-unread').count()) === 1, 20_000))
        check('the Lightning card says nothing of the kind', (await cardOf(page, 'Lightning').locator('.rule-unread').count()) === 0)
        await page.evaluate(() => { document.querySelector('.payment-rules .group-head')?.scrollIntoView({ block: 'start' }) })
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-payments-rules-unread-${scheme}`, {
          expected: 'orivon://settings/integrations/type/payment is open on the Payments type, scrolled so that the heading "Rules" is at the top of the pane. The card "Ethereum payments" has, under its title and above its rows, a small dimmed note reading "1 rule you set for Ethereum payments cannot be read by this version, so every route of it is treated as breaking a rule. To pay, choose to pay without the rule once. Turning a rule on or off here replaces an unread one of its kind, or the rules of the type when they are kept in a form this version cannot read; Orivon asks you first." and wrapped inside the card without clipping; its row "Never use custodial routes" has its switch on and the other rows are off. The card "Bitcoin on-chain" below it has no note and every row off; the Lightning card lies below the window, and its having no note is checked from the page. Nothing is cut off or overlapping.',
          action: 'Opened the Payments type of orivon://settings/integrations on a profile whose rules file holds a fee rule with a member this version does not know, and scrolled to the rules.',
          audit: { verticalScroll: 'allow' }
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the Payments page says the rules file is one this version does not read and offers to set it aside (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: seedForeignRules })
    try {
      await runPhase('visual state of the Payments rules with a file that is not read', async (check) => {
        const page = await open(app, chrome)
        check('the note about the file has its button', await waitFor(async () => (await page.locator('.rule-file [data-key="rules-set-aside"]').count()) === 1, 20_000))
        check('every card says its routes are treated as breaking a rule', (await page.locator('.rule-card .rule-unread').count()) === 3)
        await page.evaluate(() => { document.querySelector('.payment-rules .group-head')?.scrollIntoView({ block: 'start' }) })
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-payments-rules-file-${scheme}`, {
          expected: 'orivon://settings/integrations/type/payment is open on the Payments type, scrolled so that the heading "Rules" and its sentence are at the top of the pane. Under them a note (text with no frame) reading "The file of your payment rules is not one this version reads (a newer version of Orivon may have written it). It stays where it is, with a copy beside it, and every route is treated as breaking a rule. A newer version can read it; or set it aside here to go on with no rules. Setting it aside moves it onto its copy, or to a name of its own, beside it, and the rules in it stop applying here." and under the note a small button "Set the rules file aside". Below the note the card "Ethereum payments" with its own dim note that its routes are treated as breaking a rule, and the card "Bitcoin on-chain" below it, whose title, note and first rows stand about 180 pixels above the window foot with the same kind of note. Every switch is off. The words wrap inside the note and the cards without clipping, the button is whole, and nothing overlaps.',
          action: 'Opened the Payments type of orivon://settings/integrations on a profile whose rules file is valid JSON of a version this build does not read, and scrolled to the rules.',
          audit: { verticalScroll: 'allow' }
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
