// Visual QA of the Standards type page of orivon://settings/integrations: the PATH strip of the first code that is off, "How it decides", a card for
// each group of codes, the filter and the table with a row for each code; then the table narrowed by a word and by a group, and in a narrow
// window, where the table scrolls inside its box. Each in light and in dark, audited, compared with a machine-local pixel baseline and written
// to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { STANDARD_GROUPS, groupOfModule } from '../../src/renderer/pages/integrations/standards-model.js'
import { OFFICIAL_MODULES } from '../../src/standards/official/index.js'
import { nodeCodeGrantStorage } from '../../src/broker/grants/node-code-grant-storage.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { Integration } from '../../src/contracts/index.js'
import { runPhase } from '../support/e2e-helpers.js'
import { CODE as FEED, SITE, installedRow, openIntegrations, pressSwitch, seedGrant, seedInstalled } from '../support/integrations-page-support.js'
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

const OFFICIAL = OFFICIAL_MODULES.length
const NARROW = { width: 700, height: 800 }
const OFF = 'DATA_GATHERING_0_1'
/** The section each official module falls in, by the rule the page draws its group cards with. */
const GROUP_OF_CODE: Readonly<Record<string, string>> = Object.fromEntries(OFFICIAL_MODULES.map((module) => [module.code, groupOfModule(module)]))
/** What each group card says, "Networks 8 of 8 on", read from those sections; the code that is off is in the last group. */
const CARDS = STANDARD_GROUPS.map((name, at) => {
  const size = Object.values(GROUP_OF_CODE).filter((group) => group === name).length
  const joiner = at === 0 ? '' : at === STANDARD_GROUPS.length - 1 ? ' and ' : ', '
  return `${joiner}${name} ${String(name === GROUP_OF_CODE[OFF] ? size - 1 : size)} of ${String(size)} on`
}).join('')
/** The code of the standard the held state turns off, and the installed node that holds a grant of it. */
const HELD = 'CRYPTO_ACCESS_0_1'
const DESK: Integration = { type: 'network-node', id: 'desk', name: 'Support desk', codes: [FEED], uses: [{ code: HELD, optional: true, why: 'Tells which coins it may offer' }] }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec, size?: { width: number, height: number }): Promise<void> {
  await prepareWindow(app, size)
  checkState(check, await captureState(app, name, spec))
}

const rowOf = (page: Page, code: string): Locator => page.locator('.std-row').filter({ has: page.locator('.std-cd', { hasText: new RegExp(`^${code}$`) }) })

/** Opens the Standards type with one code off, as a person leaves it after turning that code's switch off. */
async function open (app: ElectronApplication, chrome: Page, check: Check): Promise<Page> {
  const page = await openIntegrations(app, chrome, '/type/standard')
  check('a row is drawn for each code the browser defines', await waitFor(async () => (await page.locator('.std-row').count()) === OFFICIAL, 20_000))
  // The Package column is filled once the packages are read and the page draws again.
  check('the Package column holds its links', await waitFor(async () => (await page.locator('.std-pk').count()) === OFFICIAL, 20_000))
  await pressSwitch(rowOf(page, OFF).locator('.switch input'))
  check(`${OFF} is off and the page says so`, await waitFor(async () => (await page.locator('.std-hn').textContent()) === `Off: ${OFF}. Everything else can be asked for.`, 20_000))
  return page
}

for (const scheme of SCHEMES) {
  it(`the Standards page reads the code that is off in its path and lists every code in a table (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the Standards type page', async (check) => {
        const page = await open(app, chrome, check)
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-standards-top-${scheme}`, {
          expected: `orivon://settings/integrations/type/standard is open on the Standards type. The window, its tab strip and the address stay as they are. In the Settings sidebar the one line "Integrations" is highlighted with a small orange dot. In the pane the way back "Integrations / Standards", then the title STANDARDS in large condensed capitals with a small round count and a glyph in a small square (a badge with a tick), "Add from a site..." at the right of the title and the line "Standards define the codes sites use to ask for things, such as ETH_NET_0_1. Every one that is on can be asked for." There is no row of tabs for other types. Under the line a slim box labelled PATH holds three chips joined by arrows: "A site asks for DATA_GATHERING_0_1" with a globe, "off" with a power glyph, dashed and dim, and "refused" with a cross and an amber edge. Under it a box "HOW IT DECIDES" reads ${String(OFFICIAL - 1)} of ${String(OFFICIAL)} on beside a green bar that is nearly full and the words "Off: DATA_GATHERING_0_1. Everything else can be asked for." Under it six cards in a row: ${CARDS}, each over a bar (the last not full) and a small button "Turn all on". Under them a field "Filter standards" with "Showing ${String(OFFICIAL)} of ${String(OFFICIAL)}" beside it and, at the right end, "Sorted by Group, ascending. A group name filters the table." Then the table: a head row with GROUP (in the accent colour, with an up arrow), STANDARD, MEANING, PACKAGE, ORIGIN, STATUS and SWITCH, and under it the first rows (Networks) each with the group in dim words, a small mark and the code in a fixed-width face, its meaning, "Orivon Components" as a link, "Built in", a green dot with "On" and a switch that is on. Nothing overlaps or is cut and no Web3 mark stands anywhere.`,
          action: 'Opened the Standards type of orivon://settings/integrations on a fresh profile and turned the switch of DATA_GATHERING_0_1 off.'
        })
        await page.locator('.std-tool').evaluate((tool) => { tool.scrollIntoView({ block: 'start' }) })
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-standards-table-${scheme}`, {
          expected: 'The same page scrolled so that the field "Filter standards" is at the top of the pane. Under it the table fills the width of the pane, its rows separated by thin lines that are dashed where a row continues the group above, each row with the group, a mark and the code in a fixed-width face, the meaning, the package link "Orivon Components", "Built in", a status and a switch at the right end. The rows of the group Data and agents show DATA_GATHERING_0_1 dimmed, with a grey dot and "Off" and a switch that is off, and the others with a green dot and "On" and a switch that is on. The table is not wider than the pane and nothing is cut.',
          action: 'Scrolled the Standards page to its filter and table.',
          audit: { verticalScroll: 'allow' }
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the Standards page says under the row of a standard that is off how many integrations still hold a grant of it (${scheme})`, async () => {
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: (dir: string) => {
        seedInstalled(dir, [installedRow(DESK, FEED)], [], [])
        seedGrant(dir, DESK, { grants: [{ id: 'network-node', risk: 5, optional: false, on: true }], uses: [{ code: HELD, groups: ['read'] }] })
        nodeCodeGrantStorage(dir).write(integrationPrincipal(SITE, DESK.id) ?? '', [{ code: HELD, group: 'read', grantedAt: Date.UTC(2026, 9, 3), askedAtInstall: true }])
      }
    })
    try {
      await runPhase('visual state of the Standards type page with a held standard that is off', async (check) => {
        const page = await openIntegrations(app, chrome, '/type/standard')
        check('a row is drawn for each code the browser defines', await waitFor(async () => (await page.locator('.std-row').count()) === OFFICIAL, 20_000))
        check('the Package column holds its links', await waitFor(async () => (await page.locator('.std-pk').count()) === OFFICIAL, 20_000))
        check('nothing is said under a standard that is on, held or not', (await page.locator('.std-c-held').count()) === 0)
        await pressSwitch(rowOf(page, HELD).locator('.switch input'))
        check('the row says who the switch stopped', await waitFor(async () => (await rowOf(page, HELD).locator('.std-c-held').textContent()) === 'Stopped for 1 integration holding a grant of it.', 20_000))
        check('no other row has such a line', (await page.locator('.std-c-held').count()) === 1)
        await rowOf(page, HELD).evaluate((row) => { row.scrollIntoView({ block: 'center' }) })
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-standards-held-${scheme}`, {
          expected: 'The Standards table scrolled so that the row CRYPTO_ACCESS_0_1 is near the middle of the pane. Its row is as every row of the table (Accounts in dim words, its mark and the code in a fixed-width face, "Cryptocurrency support", the package link "Orivon Components", "Built in", a grey dot and "Off", and a switch that is off), with its mark a little faded. Directly under it, inside the same row, stands one dim small line of words, "Stopped for 1 integration holding a grant of it.", starting under the mark and the code (not under the group) and running across the row; it is not a link and has no control. The rows around it have no such line. Nothing overlaps or is cut, the line is readable in this colour scheme, and no row is lit as if the pointer were on it.',
          action: 'Seeded an installed network node that holds a grant of CRYPTO_ACCESS_0_1, opened the Standards type and turned the switch of that code off.',
          audit: { verticalScroll: 'allow' }
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the Standards page narrows its table by a word and by a group, and the path follows the first code shown (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the Standards type page narrowed', async (check) => {
        const page = await open(app, chrome, check)
        await page.locator('.std-gb b', { hasText: /^Names$/ }).click()
        await page.locator('.std-input').fill('names_0_')
        check('the table shows the three codes of the group that match', await waitFor(async () => (await page.locator('.std-row').count()) === 3 && (await page.locator('.std-n').textContent()) === `Showing 3 of ${String(OFFICIAL)}`, 20_000))
        await page.locator('.std-tool').evaluate((tool) => { tool.scrollIntoView({ block: 'start' }) })
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-standards-filtered-${scheme}`, {
          expected: `The Standards page scrolled as far as it goes, so the PATH box, "How it decides", the cards and the filter row are in view and the short table is at the foot. The field, with a focus ring, holds the word typed, "Showing" followed by how many rows the table keeps and "of ${String(OFFICIAL)}", a small button "Clear filters" and the sorted-by words at the right. The card Names is lit with an accent edge and a soft glow, the other cards plain. Only three rows are in the table, NAMES_0_1, NAMES_0_2 and NAMES_0_3, each in the group Names and in code order. Above the filter row the PATH box (scrolled out of view) reads the first of those codes, NAMES_0_1, which is on.`,
          action: 'Opened the Standards type with one code off, pressed the Names card and typed a word in the filter.',
          audit: { verticalScroll: 'allow' }
        })
        await page.locator('.std-input').fill('zzzz')
        check('the table says no standard matches', await waitFor(async () => (await page.locator('.std-empty').count()) === 1, 20_000))
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-standards-empty-${scheme}`, {
          expected: `The Standards page scrolled as far as it goes, with the filter field in focus, "Showing 0 of ${String(OFFICIAL)}" and "Clear filters" beside it, the card Names still lit and the PATH box back on the first code that is off. The table keeps its head row and says "No standard matches the filter." in dim words under it, with no row of codes.`,
          action: 'Typed a word into the filter that no code holds.',
          audit: { verticalScroll: 'allow' }
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the Standards page in a narrow window scrolls its table inside its box and keeps the cards in a grid (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the Standards type page in a narrow window', async (check) => {
        const page = await open(app, chrome, check)
        await prepareWindow(app, NARROW)
        check('the table is a box that scrolls sideways and the page does not', await waitFor(async () => await page.evaluate(() => {
          const box = document.querySelector('.std-tw')
          const frame = document.scrollingElement
          return box !== null && frame !== null && box.scrollWidth > box.clientWidth && frame.scrollWidth <= frame.clientWidth + 1
        }), 20_000))
        await page.mouse.move(690, 420)
        await state(check, app, `integrations-standards-narrow-${scheme}`, {
          expected: 'orivon://settings/integrations/type/standard at 700 by 800: the window, its tab strip and a toolbar whose address reads the Standards address. The Settings sidebar is the narrow one. The pane holds the way back, the title STANDARDS with its count and glyph, the PATH box with its chips wrapped onto lines, "How it decides" with its bar, and the six group cards in a grid of columns that fill the width. Under them the filter and the table, whose head row and rows stand in a box with its own sideways scroll: the columns do not shrink below their words, so the right-hand columns are cut by the box, not by the page. Nothing else overlaps or is cut.',
          action: 'Opened the Standards type with one code off in a 700 pixel window.',
          audit: { verticalScroll: 'allow' }
        }, NARROW)
        await page.locator('.std-tool').evaluate((tool) => { tool.scrollIntoView({ block: 'start' }) })
        await page.mouse.move(690, 420)
        await state(check, app, `integrations-standards-narrow-table-${scheme}`, {
          expected: 'The same narrow window scrolled so that the field "Filter standards" is at the top of the pane. Under it the table stands in its own box with a thin edge: its head row and its rows are as wide as their words need, so the columns after Package are cut by the right edge of the box (its own sideways scroll bar sits at the foot of the table, below the view), while the page itself has no sideways scroll. The group words, the codes, the meanings and the Package links are whole, and no row is lit, because the pointer is outside the box.',
          action: 'Scrolled the narrow Standards page to its filter and table.',
          audit: { verticalScroll: 'allow' }
        }, NARROW)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
