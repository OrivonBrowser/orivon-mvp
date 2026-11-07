// Visual QA of the Payments type page of orivon://settings/integrations: the facilitators in the person's order with a grip, a switch and a
// menu each, then the rules for each payment type, first all off and then with some on (a fee limit typed, a facilitator named by a
// chip). Each in light and in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/
// for a reader (npm run qa:report lists them). The rules are seeded in the profile folder, as the page leaves them.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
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
          expected: 'orivon://settings/integrations is open on the Payments type; the window, its tab strip and the address stay as they are. In the Settings sidebar, nested under Integrations, the types with "Payments" lit and a count equal to the number of rows listed. The pane shows the heading "Payments" and its one-sentence blurb, then a small heading "Facilitators" over a boxed list with a row for each facilitator: "Direct transfer (built in)" first, "Another facilitator" last, and the facilitators this build ships between them. Each row has a grip and its place number (1, 2, 3 and on) at the left, a letter tile, the name (each with "Built in" under it, and each facilitator this build ships with a third small line beginning "Uses " that names the codes it asks, read in full and wrapped onto two to four lines inside the name column, never cut by an ellipsis; the facilitator the spec describes has no such line), a status, a switch that is on and a small "..." button. This run keeps the light client off, so nothing answers the Ethereum node: the lines of THORChain and Uniswap begin "Uses ETH_NET_0_1_READONLY: nothing answers it, ETH_NET_0_1: nothing answers it, ETH_0_1" with each run of words up to "answers it" in amber, and their status is an orange dot with "Needs setup: no Ethereum node" on two lines, the dot level with the first. Direct transfer pays in either coin and its Bitcoin side is answered, so its line, wholly grey, reads "Uses ETH_NET_0_1_READONLY when there is one, ETH_NET_0_1 when there is one, ETH_0_1, BTC_NET_0_1_READONLY, BTC_NET_0_1, BTC_0_1" and its status is a green dot with "Working"; the line of Boltz, wholly grey, reads "Uses BTC_NET_0_1_READONLY, BTC_NET_0_1, BTC_0_1, BOLTZ_NET_0_1" and its status, like that of the facilitator the spec describes, is a green dot with "Working". No row has a Default chip or a Make default button. Under the list a small heading "Rules" and one sentence in dim text, then the top edge of the first card, "Ethereum payments", of which the window shows only the title, at its foot. The rule lines under that title ("Never use custodial routes", "Spend at most 0.00 USD in fees", "Prefer Lightning", "Only these facilitators"), all of them off, and the other two cards are below the fold and are not part of this picture. Nothing overlaps or is cut at a side, the dim text is readable in this colour scheme, and no row is lit as if the pointer were on it.',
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
}
