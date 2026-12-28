// What a person can reach of the facts in the confirmation sheet, in the running shell, however much the head over them and their own lines take. The strip of facts pins its headline,
// its pill and its chips and scrolls its rows; a head as tall as a site can make it, or a long headline with a note and four chips, must never leave the rows no height, or cut the
// chips off the strip: the strip keeps a box of at least `MIN_ROWS_PX` for its rows, and the band over an Account's panel (or the sheet with none) scrolls as a whole past that.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-confirm-sheet-facts-reach.test.ts
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { askConfirm, confirmGone, finishConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { LONG_FACTS, LONG_MESSAGE, PANEL_SPEC, TALLEST_HEAD, launchPanelSite, windowViews } from './panel-support.js'
import type { PanelRun } from './panel-support.js'
import type { ConfirmSpec } from '../../src/main/shell/confirm-sheet/confirm-spec.js'
import { MIN_ROWS_PX } from '../../src/renderer/overlay/confirm-sheet/facts-floor.js'

let run: PanelRun

beforeAll(async () => { run = await launchPanelSite() }, 180_000)

afterAll(async () => {
  await run?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** What a person can reach of the facts: how far the headline row and the chips reach below the strip (hidden by it), the height the rows scroll in, and whether the end of the last row shows once the sheet and the rows are scrolled to their ends (a row taller than the box they scroll in is reached by its end). */
interface Reach { readonly headlineBelowStrip: number, readonly chipsBelowStrip: number, readonly rowsViewport: number, readonly rowsHeight: number, readonly lastRowEndShows: boolean }

/** Puts `spec` to the front tab and reads what of its facts a person can reach, scrolling what scrolls (the band over the panel, else the sheet, and the rows) to its end last. */
async function reachOf (spec: ConfirmSpec): Promise<Reach> {
  const n = await askConfirm(run.app, spec)
  const sheet: Page = await waitConfirm(run.app, false)
  const panel = spec.body.kind === 'integration'
  if (panel) expect(await waitFor(async () => (await windowViews(run.app)).panel?.visible === true, 30_000), 'the Account\'s panel was never laid over the sheet').toBe(true)
  const reach = await sheet.evaluate((inBand) => {
    const find = (selector: string): HTMLElement | null => document.querySelector<HTMLElement>(selector)
    const strip = find('.cs-facts')
    const scroller = find(inBand ? '.cs-top' : '.cs')
    const rows = find('.cs-facts-scroll')
    const last = [...document.querySelectorAll<HTMLElement>('.cs-payload-rows dd')].at(-1)
    if (strip === null || scroller === null || rows === null || last === undefined) return null
    const below = (selector: string): number => Math.max(0, Math.round((find(selector)?.getBoundingClientRect().bottom ?? 0) - strip.getBoundingClientRect().bottom))
    const seen = { headlineBelowStrip: below('.cs-headline-row'), chipsBelowStrip: find('.cs-chips') === null ? 0 : below('.cs-chips'), rowsViewport: rows.clientHeight, rowsHeight: rows.scrollHeight }
    rows.scrollTop = rows.scrollHeight
    scroller.scrollTop = scroller.scrollHeight
    const at = last.getBoundingClientRect()
    const rooms = [strip, scroller, rows].map((box) => box.getBoundingClientRect())
    return { ...seen, lastRowEndShows: rooms.every((room) => at.bottom >= room.top && at.bottom <= room.bottom + 0.5) }
  }, panel)
  await finishConfirm(run.app, n)
  expect(await waitFor(async () => await confirmGone(run.app), 20_000), 'the sheet is gone').toBe(true)
  if (panel) expect(await waitFor(async () => (await windowViews(run.app)).panel === null, 20_000), 'the panel went with the sheet').toBe(true)
  expect(reach, 'the sheet draws the facts with their rows').not.toBeNull()
  return reach as Reach
}

/** Whatever the head and the facts' own lines take, the headline and the chips are inside the strip and the rows have a box of their own that shows at least `MIN_ROWS_PX`, scrolling to the last of them. */
const reachesAll = (reach: Reach): void => {
  const seen = JSON.stringify(reach)
  expect(reach.headlineBelowStrip, `the headline is not cut off by the strip: ${seen}`).toBe(0)
  expect(reach.chipsBelowStrip, `the chips are not cut off by the strip: ${seen}`).toBe(0)
  expect(reach.rowsHeight, `the rows are longer than the least box they scroll in, so scrolling is what reaches them: ${seen}`).toBeGreaterThan(MIN_ROWS_PX)
  expect(reach.rowsViewport, `the rows have a box of their own to scroll in: ${seen}`).toBeGreaterThanOrEqual(MIN_ROWS_PX)
  expect(reach.lastRowEndShows, `the end of the last row shows once the sheet and the rows are scrolled to their ends: ${seen}`).toBe(true)
}

const caution = (text: string): ConfirmSpec['facts']['chips'][number] => ({ kind: 'caution', text })

const FEW_CHIPS = [caution('New address'), caution('Sends to a contract'), caution('Large amount'), caution('First time')]
const TWO_LINE_HEADLINE = 'Sign a message that has a headline long enough to take a second line in the facts strip of the sheet'

const message = (over: Partial<ConfirmSpec>): ConfirmSpec => ({
  ...PANEL_SPEC,
  verb: 'sign a message',
  operationScore: 'not rated',
  risk: 'medium',
  ...over
})
const shortFacts = { headline: TWO_LINE_HEADLINE, rows: [{ label: 'Message', value: LONG_MESSAGE, payload: true }], chips: FEW_CHIPS }

it('keeps the headline, the chips and the rows of the facts within reach in the band over an Account\'s panel when the head, the headline and the chips leave them little room', async () => {
  // A head of one line over the longest headline, the note about a page nothing checked and four chips of the longest words: the facts' own lines take the strip.
  reachesAll(await reachOf(message({ facts: LONG_FACTS, unprotected: true })))
  // The tallest head over the same facts, and over a headline of two lines with four short chips: the strip is cut to the least it keeps, and the band scrolls as a whole.
  reachesAll(await reachOf(message({ ...TALLEST_HEAD, facts: LONG_FACTS, unprotected: true })))
  reachesAll(await reachOf(message({ ...TALLEST_HEAD, facts: shortFacts })))
}, QA_TEST_TIMEOUT_MS * 3)

it('keeps the headline, the chips and the rows of the facts within reach in a sheet with no panel under the tallest head', async () => {
  const shell = { body: { kind: 'shell' as const } }
  reachesAll(await reachOf(message({ ...shell, ...TALLEST_HEAD, facts: LONG_FACTS, unprotected: true })))
  reachesAll(await reachOf(message({ ...shell, ...TALLEST_HEAD, facts: shortFacts })))
}, QA_TEST_TIMEOUT_MS * 2)
